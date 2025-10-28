// API Service for YT Video Summarizer Extension
// Handles communication with backend server

// Railway production URL
const API_BASE_URL = 'https://yugpt-production.up.railway.app';

class APIService {
  /**
   * Fetch video transcript
   */
  async getTranscript(videoId) {
    try {
      const response = await fetch(`${API_BASE_URL}/api/transcript/${videoId}`);
      const data = await response.json();

      if (!response.ok) {
        // Create error with full details
        const error = new Error(data.error?.message || 'Failed to fetch transcript');
        error.details = data.error?.details; // Preserve backend error details (includes Tier 3 errors)
        error.type = data.error?.type;
        error.tryDomExtraction = data.error?.tryDomExtraction;
        throw error;
      }

      return data.data;
    } catch (error) {
      console.error('Transcript fetch error:', error);
      throw error;
    }
  }

  /**
   * Get OpenRouter configuration from backend
   */
  async getOpenRouterConfig() {
    try {
      const response = await fetch(`${API_BASE_URL}/api/summary/config`);
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error?.message || 'Failed to fetch config');
      }

      return data.data;
    } catch (error) {
      console.error('Config fetch error:', error);
      throw error;
    }
  }

  /**
   * Process summary with chunking support
   * This is the main entry point that handles the entire workflow
   */
  async *streamSummaryWithChunking(videoId, presetId, transcriptText, preset, detectedLanguage = 'en') {
    try {
      // Get OpenRouter config (includes preset-specific max tokens)
      const config = await this.getOpenRouterConfig();

      // Get max tokens for this preset (from admin configuration)
      const maxTokens = config.presetMaxTokens?.presets[presetId] || config.presetMaxTokens?.default || 4000;
      console.log(`[API] Preset '${presetId}' max tokens: ${maxTokens}`);

      // Disable streaming for non-English content (fixes Gemini + Hindi/Spanish/etc bug)
      // Check if language is NOT English
      const isNonEnglish = detectedLanguage && !detectedLanguage.toLowerCase().startsWith('en');
      const disableStreaming = isNonEnglish;

      console.log(`[API] Language: ${detectedLanguage}, Disable streaming: ${disableStreaming}`);

      // Extract video metadata
      const metadata = window.videoUtils.extractVideoMetadata();

      // Chunk the transcript (4000 chars per chunk)
      const chunks = window.videoUtils.chunkTranscript(transcriptText, 4000);
      const totalChunks = chunks.length;

      // Yield initial metadata
      yield {
        type: 'metadata',
        preset: {
          id: preset.id,
          name: preset.name,
          description: preset.description
        },
        videoId: videoId,
        totalChunks: totalChunks
      };

      // If single chunk, process normally without chunking UI
      if (totalChunks === 1) {
        // Use preset prompt with variables for ALL videos
        const promptWithVars = window.videoUtils.replaceVariables(preset.prompt, {
          TITLE: metadata.title,
          CHANNEL: metadata.channel,
          URL: metadata.url,
          TRANSCRIPT: transcriptText,
          DURATION: metadata.duration,
          CHUNK_NUMBER: '1',
          TOTAL_CHUNKS: '1'
        });

        // Stream the summary (disable streaming for non-English content)
        yield* this.streamToOpenRouter(promptWithVars, disableStreaming, maxTokens);
        return;
      }

      // Multiple chunks - process each chunk
      const chunkSummaries = [];

      for (let i = 0; i < totalChunks; i++) {
        const chunkNumber = i + 1;

        // Yield progress update
        yield {
          type: 'progress',
          current: chunkNumber,
          total: totalChunks,
          message: `Processing chunk ${chunkNumber} of ${totalChunks}...`
        };

        // Keep transcript clean - system prompt handles translation
        let chunkTranscript = chunks[i];

        // Replace variables in prompt for this chunk
        const promptWithVars = window.videoUtils.replaceVariables(preset.prompt, {
          TITLE: metadata.title,
          CHANNEL: metadata.channel,
          URL: metadata.url,
          TRANSCRIPT: chunkTranscript,
          DURATION: metadata.duration,
          CHUNK_NUMBER: String(chunkNumber),
          TOTAL_CHUNKS: String(totalChunks)
        });

        // Process this chunk (disable streaming for non-English, collect full summary without streaming to user)
        let chunkSummary = '';
        for await (const chunk of this.streamToOpenRouter(promptWithVars, disableStreaming, maxTokens)) {
          if (chunk.type === 'content') {
            chunkSummary += chunk.content;
          }
        }

        chunkSummaries.push(chunkSummary);
      }

      // All chunks processed, now combine them

      yield {
        type: 'progress',
        current: totalChunks,
        total: totalChunks,
        message: 'Combining all summaries into final output...'
      };

      // Create combining prompt
      const combinePrompt = window.videoUtils.createCombinePrompt(chunkSummaries, metadata, preset);

      // Stream the final combined summary to user
      yield {
        type: 'combining_start',
        chunkSummaries: chunkSummaries,
        metadata: metadata
      };

      for await (const chunk of this.streamToOpenRouter(combinePrompt, disableStreaming, maxTokens)) {
        yield chunk;
      }

    } catch (error) {
      console.error('[API] Error in streamSummaryWithChunking:', error);
      throw error;
    }
  }

  /**
   * Stream a prompt to OpenRouter API
   * @param {string} promptText - The complete prompt to send
   * @param {boolean} disableStreaming - If true, use non-streaming mode (fixes Gemini + non-English bug)
   * @param {number} maxTokens - Maximum tokens for this request (from admin configuration)
   * @returns {AsyncGenerator} Yields content chunks
   */
  async *streamToOpenRouter(promptText, disableStreaming = false, maxTokens = 4000) {
    let reader = null;

    try {
      // Get OpenRouter config
      const config = await this.getOpenRouterConfig();

      // Build messages array with system prompt
      const messages = [
        {
          role: 'system',
          content: 'You are an AI assistant that summarizes video content. Use the video title and channel for CONTENT understanding only (what the video is about), NOT for language detection. ALWAYS write your entire summary in the exact SAME LANGUAGE as the transcript text.\n\nFormatting:\n- Use ## for section headings with emojis (## 🎯 Overview)\n- Use **bold** for key terms only\n- Place timestamps at end of sentences: [🔗 0:03]\n- Keep it clear and structured'
        }
      ];

      // Add user message
      messages.push({
        role: 'user',
        content: promptText
      });

      // Prepare the OpenRouter request
      // CRITICAL FIX: Disable streaming for non-English content (Gemini + Hindi/Spanish/etc bug)
      const useStreaming = !disableStreaming;

      const openRouterBody = {
        model: config.model,
        messages: messages,
        stream: useStreaming,
        temperature: 0.7,
        max_tokens: maxTokens  // Dynamic max tokens from admin configuration
      };

      const response = await fetch(config.apiUrl, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${config.apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': config.siteUrl,
          'X-Title': config.siteName
        },
        body: JSON.stringify(openRouterBody)
      });

      if (!response.ok) {
        const errorText = await response.text();
        console.error('[API] OpenRouter error:', errorText);
        throw new Error(`OpenRouter API error: ${response.status}`);
      }

      // Handle non-streaming response (for non-English content)
      if (!useStreaming) {
        const data = await response.json();

        if (data.choices && data.choices[0] && data.choices[0].message) {
          const fullResponse = data.choices[0].message.content;

          // Yield the complete response as one chunk
          yield { type: 'content', content: fullResponse };
          yield { type: 'done' };
          return;
        } else {
          console.error('[API] Unexpected response format:', data);
          throw new Error('Invalid response format from OpenRouter');
        }
      }

      // Streaming mode (for regular content with subtitles)
      if (!response.body) {
        throw new Error('Response body is null');
      }

      reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();

        if (done) {
          break;
        }

        const decodedChunk = decoder.decode(value, { stream: true });
        buffer += decodedChunk;

        // Process complete lines (OpenRouter SSE format)
        while (true) {
          const lineEnd = buffer.indexOf('\n');
          if (lineEnd === -1) break;

          const line = buffer.slice(0, lineEnd).trim();
          buffer = buffer.slice(lineEnd + 1);

          // Skip empty lines and comments
          if (!line || line.startsWith(':')) {
            continue;
          }

          if (line.startsWith('data: ')) {
            const data = line.slice(6);

            // Check for stream end
            if (data === '[DONE]') {
              yield { type: 'done' };
              return;
            }

            try {
              const parsed = JSON.parse(data);
              const content = parsed.choices?.[0]?.delta?.content;

              if (content) {
                yield { type: 'content', content: content };
              }
            } catch (e) {
              // Ignore parse errors
            }
          }
        }
      }

      yield { type: 'done' };
    } catch (error) {
      console.error('[API] Stream error:', error.name, error.message);

      if (reader) {
        try {
          await reader.cancel();
        } catch (e) {
          // Ignore cancel errors
        }
      }

      throw error;
    }
  }

  /**
   * Get available presets
   */
  async getPresets() {
    try {
      const response = await fetch(`${API_BASE_URL}/api/summary/presets`);
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error?.message || 'Failed to fetch presets');
      }

      return data.data;
    } catch (error) {
      console.error('Presets fetch error:', error);
      throw error;
    }
  }

  /**
   * Send chat message with video context
   * @param {string} userMessage - The user's question
   * @param {string} summaryContext - The video summary to provide as context
   * @param {Array} chatHistory - Previous chat messages (optional)
   * @returns {AsyncGenerator} Yields AI response chunks
   */
  async *streamChatMessage(userMessage, summaryContext, chatHistory = []) {
    let reader = null;

    try {
      // Get OpenRouter config
      const config = await this.getOpenRouterConfig();

      // Build messages array with context
      const messages = [
        {
          role: 'system',
          content: `You are an AI assistant helping users understand a YouTube video. You have access to the video's summary below.

CRITICAL INSTRUCTIONS:
1. ONLY answer questions related to this specific video and its content
2. If the user asks about topics unrelated to the video, politely decline and redirect them to ask about the video
3. Base your answers on the summary provided
4. Keep responses SHORT and CONCISE (2-4 sentences max, or 3-5 bullet points max)
5. If the summary doesn't contain enough information to answer, say so honestly
6. Use simple, clean formatting - AVOID excessive markdown

FORMATTING RULES:
- Use **bold** only for key terms or important concepts
- Use bullet points (-) for lists, but keep them SHORT (max 5 items)
- NO nested lists or complex formatting
- NO long paragraphs - break into 2-3 sentence chunks
- Keep it conversational and easy to read

VIDEO SUMMARY:
${summaryContext}

GUIDELINES:
- If asked "What is this video about?" - Provide a brief 2-3 sentence overview
- If asked off-topic questions - Respond: "I'm here to help you understand this video. Please ask questions related to the video content."
- Focus on being HELPFUL and BRIEF - don't over-explain`
        }
      ];

      // Add chat history (last 10 messages to keep context manageable)
      const recentHistory = chatHistory.slice(-10);
      messages.push(...recentHistory);

      // Add current user message
      messages.push({
        role: 'user',
        content: userMessage
      });

      // Prepare OpenRouter request
      const openRouterBody = {
        model: config.model,
        messages: messages,
        stream: true,
        temperature: 0.7,
        max_tokens: 500  // Reduced from 1000 to encourage shorter responses
      };

      const response = await fetch(config.apiUrl, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${config.apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': config.siteUrl,
          'X-Title': config.siteName
        },
        body: JSON.stringify(openRouterBody)
      });

      if (!response.ok) {
        const errorText = await response.text();
        console.error('[API] Chat error:', errorText);
        throw new Error(`Chat API error: ${response.status}`);
      }

      if (!response.body) {
        throw new Error('Response body is null');
      }

      reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();

        if (done) {
          break;
        }

        const decodedChunk = decoder.decode(value, { stream: true });
        buffer += decodedChunk;

        // Process complete lines (OpenRouter SSE format)
        while (true) {
          const lineEnd = buffer.indexOf('\n');
          if (lineEnd === -1) break;

          const line = buffer.slice(0, lineEnd).trim();
          buffer = buffer.slice(lineEnd + 1);

          // Skip empty lines and comments
          if (!line || line.startsWith(':')) {
            continue;
          }

          if (line.startsWith('data: ')) {
            const data = line.slice(6);

            // Check for stream end
            if (data === '[DONE]') {
              yield { type: 'done' };
              return;
            }

            try {
              const parsed = JSON.parse(data);
              const content = parsed.choices?.[0]?.delta?.content;

              if (content) {
                yield { type: 'content', content: content };
              }
            } catch (e) {
              // Ignore parse errors
            }
          }
        }
      }

      yield { type: 'done' };
    } catch (error) {
      console.error('[API] Chat stream error:', error.name, error.message);

      if (reader) {
        try {
          await reader.cancel();
        } catch (e) {
          // Ignore cancel errors
        }
      }

      throw error;
    }
  }

  /**
   * Translate summary to target language
   * @param {string} summaryContent - The summary to translate
   * @param {string} targetLanguage - Target language name
   * @returns {Promise<string>} Translated summary
   */
  async translateSummary(summaryContent, targetLanguage) {
    try {
      console.log(`[API] Translating summary to ${targetLanguage}`);

      // Get OpenRouter config
      const config = await this.getOpenRouterConfig();

      // Build translation prompt
      const translationPrompt = `You are a professional translator. Translate the following video summary to ${targetLanguage}.

CRITICAL RULES:
1. Preserve ALL markdown formatting exactly:
   - Keep ## headings with emojis (e.g., ## 🎯 Overview)
   - Keep **bold** text markers
   - Keep bullet points (-, •)
   - Keep line breaks and structure

2. Keep ALL timestamps EXACTLY as they are: [🔗 0:00]
   - DO NOT translate or modify timestamps
   - DO NOT change the emoji or format

3. Translate ONLY the text content, not:
   - Markdown symbols (##, **, -, etc.)
   - Timestamp format
   - Emojis in timestamps (keep 🔗)

4. Maintain the same tone, style, and approximate length
5. Keep technical terms accurate for the target language
6. Preserve all emojis in section headings

SUMMARY TO TRANSLATE:
${summaryContent}

Provide ONLY the translated summary, no explanations or additional text.`;

      const messages = [
        {
          role: 'system',
          content: 'You are a professional translator specializing in technical and educational content. Always preserve formatting and structure.'
        },
        {
          role: 'user',
          content: translationPrompt
        }
      ];

      // Use non-streaming mode for translation
      const openRouterBody = {
        model: config.model,
        messages: messages,
        stream: false,
        temperature: 0.3, // Lower temperature for more consistent translations
        max_tokens: 6000  // Higher limit for translations (they can be longer)
      };

      const response = await fetch(config.apiUrl, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${config.apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': config.siteUrl,
          'X-Title': config.siteName
        },
        body: JSON.stringify(openRouterBody)
      });

      if (!response.ok) {
        const errorText = await response.text();
        console.error('[API] Translation error:', errorText);
        throw new Error(`Translation API error: ${response.status}`);
      }

      const data = await response.json();

      if (data.choices && data.choices[0] && data.choices[0].message) {
        const translatedContent = data.choices[0].message.content;
        console.log('[API] Translation completed successfully');
        return translatedContent;
      } else {
        console.error('[API] Unexpected translation response format:', data);
        throw new Error('Invalid response format from translation API');
      }

    } catch (error) {
      console.error('[API] Translation error:', error);
      throw error;
    }
  }
}

// Export singleton instance
const apiService = new APIService();

// For use in Chrome extension
if (typeof window !== 'undefined') {
  window.apiService = apiService;
}

// For module systems
if (typeof module !== 'undefined' && module.exports) {
  module.exports = apiService;
}
