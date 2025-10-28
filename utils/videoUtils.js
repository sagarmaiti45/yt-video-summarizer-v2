/**
 * Video Utilities for YT Video Summarizer
 * Handles video metadata extraction, transcript chunking, and variable replacement
 */

// Make utilities available globally for Chrome extension
window.videoUtils = window.videoUtils || {};

/**
 * Extract video metadata from YouTube page
 * @returns {Object} Video metadata (title, channel, duration, url)
 */
window.videoUtils.extractVideoMetadata = function() {
  try {
    console.log('[VideoUtils] Extracting video metadata...');

    // Get video title
    const titleElement = document.querySelector('h1.ytd-watch-metadata yt-formatted-string') ||
                         document.querySelector('h1.title yt-formatted-string') ||
                         document.querySelector('h1[class*="title"]');
    const title = titleElement ? titleElement.textContent.trim() : 'Unknown Title';
    console.log('[VideoUtils] Title:', title);

    // Get channel name and URL
    const channelLinkElement = document.querySelector('ytd-channel-name#channel-name yt-formatted-string a') ||
                               document.querySelector('ytd-channel-name a') ||
                               document.querySelector('#channel-name a') ||
                               document.querySelector('.ytd-channel-name a');
    const channelName = channelLinkElement ? channelLinkElement.textContent.trim() : 'Unknown Channel';
    const channelUrl = channelLinkElement ? channelLinkElement.href : '';
    console.log('[VideoUtils] Channel:', channelName, '|', channelUrl);

    // Get video URL
    const url = window.location.href.split('&')[0]; // Clean URL without extra params

    // Get video ID
    const urlParams = new URLSearchParams(window.location.search);
    const videoId = urlParams.get('v');

    // Get duration from video element or time display
    let duration = '';
    const videoElement = document.querySelector('video');
    if (videoElement && videoElement.duration) {
      duration = formatDuration(videoElement.duration);
    } else {
      // Try to get from duration display
      const durationElement = document.querySelector('.ytp-time-duration');
      if (durationElement) {
        duration = durationElement.textContent.trim();
      }
    }
    console.log('[VideoUtils] Duration:', duration);

    // Get view count
    let viewCount = '';
    const viewCountElement = document.querySelector('#info-container #count .view-count') ||
                             document.querySelector('ytd-video-view-count-renderer .view-count') ||
                             document.querySelector('.view-count');
    if (viewCountElement) {
      viewCount = viewCountElement.textContent.trim();
    } else {
      // Try alternative selector for views
      const viewsSpan = document.querySelector('ytd-video-view-count-renderer span');
      if (viewsSpan) {
        viewCount = viewsSpan.textContent.trim();
      }
    }
    console.log('[VideoUtils] View Count:', viewCount);

    // Get subscriber count
    let subscriberCount = '';
    const subscriberElement = document.querySelector('#owner-sub-count') ||
                              document.querySelector('ytd-subscribe-button-renderer #subscriber-count') ||
                              document.querySelector('#subscriber-count');
    if (subscriberElement) {
      subscriberCount = subscriberElement.textContent.trim();
    }
    console.log('[VideoUtils] Subscriber Count:', subscriberCount);

    // Get upload date
    let uploadDate = '';
    const uploadDateElement = document.querySelector('#info-strings yt-formatted-string') ||
                              document.querySelector('ytd-video-primary-info-renderer #date yt-formatted-string');
    if (uploadDateElement) {
      uploadDate = uploadDateElement.textContent.trim();
    }
    console.log('[VideoUtils] Upload Date:', uploadDate);

    // Get thumbnail - try multiple methods
    let thumbnail = '';
    // Method 1: From video element poster
    if (videoElement && videoElement.poster) {
      thumbnail = videoElement.poster;
    }
    // Method 2: From og:image meta tag
    if (!thumbnail) {
      const ogImage = document.querySelector('meta[property="og:image"]');
      if (ogImage) {
        thumbnail = ogImage.content;
      }
    }
    // Method 3: Construct from video ID (maxresdefault quality)
    if (!thumbnail && videoId) {
      thumbnail = `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`;
    }
    console.log('[VideoUtils] Thumbnail:', thumbnail);

    const metadata = {
      title,
      channelName,
      channelUrl,
      url,
      videoId,
      duration,
      viewCount,
      subscriberCount,
      uploadDate,
      thumbnail
    };

    console.log('[VideoUtils] ✅ Metadata extracted:', metadata);
    return metadata;
  } catch (error) {
    console.error('[VideoUtils] Error extracting metadata:', error);
    return {
      title: 'Unknown Title',
      channelName: 'Unknown Channel',
      channelUrl: '',
      url: window.location.href,
      videoId: new URLSearchParams(window.location.search).get('v'),
      duration: '',
      viewCount: '',
      subscriberCount: '',
      uploadDate: '',
      thumbnail: ''
    };
  }
}

/**
 * Format seconds to HH:MM:SS or MM:SS
 * @param {number} seconds - Duration in seconds
 * @returns {string} Formatted duration
 */
function formatDuration(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  } else {
    return `${minutes}:${String(secs).padStart(2, '0')}`;
  }
}

/**
 * Replace variables in prompt template
 * @param {string} template - Prompt template with {{VARIABLES}}
 * @param {Object} variables - Variable values
 * @returns {string} Prompt with variables replaced
 */
window.videoUtils.replaceVariables = function(template, variables) {
  let result = template;

  // Replace each variable
  Object.keys(variables).forEach(key => {
    const placeholder = `{{${key}}}`;
    const value = variables[key] || '';
    result = result.replace(new RegExp(placeholder, 'g'), value);
  });

  return result;
}

/**
 * Chunk transcript into smaller pieces
 * @param {string} transcript - Full transcript text
 * @param {number} chunkSize - Maximum characters per chunk (default 4000)
 * @returns {Array<string>} Array of transcript chunks
 */
window.videoUtils.chunkTranscript = function(transcript, chunkSize = 4000) {
  // If transcript is small enough, return as single chunk
  if (transcript.length <= chunkSize) {
    return [transcript];
  }

  const chunks = [];
  const lines = transcript.split('\n');
  let currentChunk = '';

  for (const line of lines) {
    // If adding this line would exceed chunk size, save current chunk and start new one
    if (currentChunk.length + line.length + 1 > chunkSize && currentChunk.length > 0) {
      chunks.push(currentChunk.trim());
      currentChunk = '';
    }

    // Add line to current chunk
    currentChunk += line + '\n';
  }

  // Add remaining chunk
  if (currentChunk.trim().length > 0) {
    chunks.push(currentChunk.trim());
  }

  return chunks;
}

/**
 * Create chunk summary combining prompt
 * @param {Array<string>} chunkSummaries - Array of individual chunk summaries
 * @param {Object} metadata - Video metadata
 * @param {Object} preset - Summary preset
 * @returns {string} Prompt for combining chunks
 */
window.videoUtils.createCombinePrompt = function(chunkSummaries, metadata, preset) {
  const combinedSummaries = chunkSummaries
    .map((summary, index) => `## Chunk ${index + 1} Summary:\n${summary}`)
    .join('\n\n---\n\n');

  return `You previously analyzed a long video in ${chunkSummaries.length} parts. Now combine these chunk summaries into one coherent, comprehensive final summary.

Video: ${metadata.title}
Channel: ${metadata.channel}
Duration: ${metadata.duration}

Individual Chunk Summaries:
${combinedSummaries}

Instructions:
1. Merge all chunk summaries into one cohesive summary
2. Remove redundancies and consolidate overlapping information
3. Maintain chronological order where applicable
4. Preserve all important details, timestamps, and insights
5. Follow the original format style: ${preset.name}
6. Ensure the final output is well-structured and comprehensive
7. Do NOT add introduction like "Here's the combined summary" - start directly with the content

Create a unified, polished summary that reads as if it was generated from the full transcript at once:`;
}
