/**
 * Notion Integration Service
 * API Version: 2025-09-03
 */

class NotionService {
  constructor() {
    this.NOTION_API_VERSION = '2025-09-03';
    this.NOTION_API_BASE = 'https://api.notion.com/v1';
    this.apiKey = null;
    this.databaseId = null;
    this.dataSourceId = null;
  }

  /**
   * Initialize the service with stored credentials
   */
  async initialize() {
    try {
      const result = await chrome.storage.local.get([
        'notion_api_key',
        'notion_database_id',
        'notion_data_source_id',
        'notion_auto_save'
      ]);

      this.apiKey = result.notion_api_key || null;
      this.databaseId = result.notion_database_id || null;
      this.dataSourceId = result.notion_data_source_id || null;
      this.autoSave = result.notion_auto_save !== false; // Default true

      return {
        isConfigured: !!(this.apiKey && this.databaseId && this.dataSourceId),
        autoSave: this.autoSave
      };
    } catch (error) {
      console.error('[Notion] Failed to initialize:', error);
      return { isConfigured: false, autoSave: false };
    }
  }

  /**
   * Make API request to Notion via background service worker
   */
  async makeRequest(endpoint, method = 'GET', body = null) {
    if (!this.apiKey) {
      throw new Error('Notion API key not configured');
    }

    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(
        {
          action: 'notionApiRequest',
          endpoint: endpoint,
          method: method,
          body: body,
          apiKey: this.apiKey
        },
        (response) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
          } else if (response && response.success) {
            resolve(response.data);
          } else {
            reject(new Error(response?.error || 'Unknown error occurred'));
          }
        }
      );
    });
  }

  /**
   * Test connection with Notion API via background service worker
   */
  async testConnection(apiKey = null) {
    const tempKey = apiKey || this.apiKey;
    if (!tempKey) {
      throw new Error('API key is required');
    }

    try {
      return new Promise((resolve, reject) => {
        chrome.runtime.sendMessage(
          {
            action: 'notionApiRequest',
            endpoint: '/users/me',
            method: 'GET',
            body: null,
            apiKey: tempKey
          },
          (response) => {
            if (chrome.runtime.lastError) {
              reject(new Error(`Connection failed: ${chrome.runtime.lastError.message}`));
            } else if (response && response.success) {
              const data = response.data;
              resolve({
                success: true,
                workspace: data.bot?.workspace_name || data.name || 'Connected'
              });
            } else {
              reject(new Error(`Connection failed: ${response?.error || 'Invalid API key'}`));
            }
          }
        );
      });
    } catch (error) {
      throw new Error(`Connection failed: ${error.message}`);
    }
  }

  /**
   * Search for databases in the workspace
   */
  async searchDatabases() {
    try {
      const response = await this.makeRequest('/search', 'POST', {
        filter: {
          value: 'data_source',
          property: 'object'
        },
        sort: {
          direction: 'descending',
          timestamp: 'last_edited_time'
        }
      });

      return response.results || [];
    } catch (error) {
      console.error('[Notion] Failed to search databases:', error);
      throw error;
    }
  }

  /**
   * Get data source schema
   */
  async getDataSourceSchema(dataSourceId) {
    try {
      return await this.makeRequest(`/data_sources/${dataSourceId}`);
    } catch (error) {
      console.error('[Notion] Failed to get data source schema:', error);
      throw error;
    }
  }

  /**
   * Create a new database for YT Video Summarizer
   */
  async createDatabase(parentPageId = null, databaseName = 'YT Video Summaries') {
    try {
      let parent;

      if (parentPageId) {
        parent = { type: 'page_id', page_id: parentPageId };
        console.log('[Notion] Using provided parent page ID:', parentPageId);
      } else {
        // Search for accessible pages to use as parent
        console.log('[Notion] Searching for accessible pages...');

        const searchResponse = await this.makeRequest('/search', 'POST', {
          filter: {
            value: 'page',
            property: 'object'
          },
          page_size: 10  // Get multiple pages to find the best one
        });

        if (!searchResponse.results || searchResponse.results.length === 0) {
          // No accessible pages found - integration not connected to any page
          throw new Error('INTEGRATION_NOT_CONNECTED');
        }

        console.log('[Notion] Found', searchResponse.results.length, 'accessible pages');

        // Use the first accessible page as parent
        const parentPage = searchResponse.results[0];
        parent = { type: 'page_id', page_id: parentPage.id };

        console.log('[Notion] Using page as parent:', parentPage.id);
        if (parentPage.properties && parentPage.properties.title) {
          const pageTitle = parentPage.properties.title.title?.[0]?.plain_text || 'Unknown';
          console.log('[Notion] Parent page title:', pageTitle);
        }
      }

      console.log('[Notion] Creating database "' + databaseName + '"...');

      const databaseSchema = {
        parent,
        title: [
          {
            type: 'text',
            text: { content: databaseName }
          }
        ],
        initial_data_source: {
          properties: this.getDatabaseSchema()
        },
        icon: {
          type: 'emoji',
          emoji: '🎥'
        }
      };

      const database = await this.makeRequest('/databases', 'POST', databaseSchema);

      console.log('[Notion] ✅ Database created successfully:', database.id);

      // Get the data source ID from the first data source
      const dataSourceId = database.data_sources && database.data_sources.length > 0
        ? database.data_sources[0].id
        : database.id; // Fallback to database.id

      console.log('[Notion] Data source ID:', dataSourceId);

      return {
        databaseId: database.id,
        dataSourceId: dataSourceId,
        title: databaseName
      };
    } catch (error) {
      console.error('[Notion] Failed to create database:', error);

      // Provide helpful error message for integration access
      if (error.message === 'INTEGRATION_NOT_CONNECTED') {
        throw new Error('⚠️ Integration Setup Required\n\nYour integration needs access to at least one page:\n\n1️⃣ Open Notion and create a new page (any page)\n2️⃣ Click the "•••" menu at the top-right of the page\n3️⃣ Select "Connections"\n4️⃣ Find and add your integration\n5️⃣ Come back here and click "Create New Database" again');
      }

      // Provide more detailed error info
      throw new Error('Failed to create database: ' + error.message);
    }
  }

  /**
   * Get database schema definition
   */
  getDatabaseSchema() {
    return {
      'Name': {
        title: {}
      },
      'Video URL': {
        url: {}
      },
      'Channel URL': {
        url: {}
      },
      'Video Title': {
        rich_text: {}
      },
      'Duration': {
        rich_text: {}
      },
      'Processing Mode': {
        select: {
          options: [
            { name: 'General Summary', color: 'blue' },
            { name: 'How-To Steps', color: 'green' },
            { name: 'Action Items', color: 'orange' },
            { name: 'Arguments & Positions', color: 'purple' },
            { name: 'Code & Commands', color: 'gray' },
            { name: 'Short Form Content', color: 'pink' },
            { name: 'Video Script', color: 'yellow' },
            { name: 'Tutorial Breakdown', color: 'red' },
            { name: 'Q&A Format', color: 'brown' },
            { name: 'Research Notes', color: 'default' },
            { name: 'Custom', color: 'blue' }
          ]
        }
      },
      'AI Model': {
        select: {
          options: [
            { name: 'GPT-4', color: 'green' },
            { name: 'GPT-3.5', color: 'blue' },
            { name: 'Claude', color: 'purple' },
            { name: 'Gemini', color: 'orange' }
          ]
        }
      },
      'View Count': {
        number: {}
      },
      'Thumbnail': {
        files: {}
      },
      'Subscriber Count': {
        rich_text: {}
      },
      'Upload Date': {
        rich_text: {}
      },
      'Created': {
        date: {}
      },
      'Status': {
        select: {
          options: [
            { name: 'Draft', color: 'gray' },
            { name: 'Published', color: 'green' },
            { name: 'Archived', color: 'red' }
          ]
        }
      }
    };
  }

  /**
   * Ensure all required properties exist in the database
   */
  async ensureProperties() {
    if (!this.dataSourceId) {
      throw new Error('Data source ID not configured');
    }

    try {
      const schema = await this.getDataSourceSchema(this.dataSourceId);
      const existingProps = Object.keys(schema.properties || {});
      const requiredProps = Object.keys(this.getDatabaseSchema());

      const missingProps = requiredProps.filter(prop => !existingProps.includes(prop));

      if (missingProps.length > 0) {
        console.log('[Notion] Adding missing properties:', missingProps);

        const propsToAdd = {};
        const fullSchema = this.getDatabaseSchema();
        missingProps.forEach(prop => {
          propsToAdd[prop] = fullSchema[prop];
        });

        await this.makeRequest(`/data_sources/${this.dataSourceId}`, 'PATCH', {
          properties: propsToAdd
        });
      }

      return true;
    } catch (error) {
      console.error('[Notion] Failed to ensure properties:', error);
      throw error;
    }
  }

  /**
   * Convert markdown content to Notion blocks
   */
  convertMarkdownToBlocks(markdown, videoUrl, videoTitle, channelName) {
    const blocks = [];

    // Add YouTube video embed
    if (videoUrl) {
      blocks.push({
        object: 'block',
        type: 'embed',
        embed: {
          url: videoUrl
        }
      });

      blocks.push({
        object: 'block',
        type: 'divider',
        divider: {}
      });
    }

    // Add video description in toggle
    if (videoTitle && channelName) {
      blocks.push({
        object: 'block',
        type: 'toggle',
        toggle: {
          rich_text: [{ type: 'text', text: { content: '📹 Video Information' } }],
          children: [
            {
              object: 'block',
              type: 'paragraph',
              paragraph: {
                rich_text: [
                  { type: 'text', text: { content: `Title: ${videoTitle}` } }
                ]
              }
            },
            {
              object: 'block',
              type: 'paragraph',
              paragraph: {
                rich_text: [
                  { type: 'text', text: { content: `Channel: ${channelName}` } }
                ]
              }
            }
          ]
        }
      });

      blocks.push({
        object: 'block',
        type: 'divider',
        divider: {}
      });
    }

    // Parse markdown content
    const lines = markdown.split('\n');
    let currentList = null;
    let listType = null;

    for (let line of lines) {
      line = line.trim();
      if (!line) continue;

      // Headers
      if (line.startsWith('### ')) {
        currentList = null;
        blocks.push({
          object: 'block',
          type: 'heading_3',
          heading_3: {
            rich_text: this.parseRichText(line.substring(4))
          }
        });
      } else if (line.startsWith('## ')) {
        currentList = null;
        blocks.push({
          object: 'block',
          type: 'heading_2',
          heading_2: {
            rich_text: this.parseRichText(line.substring(3))
          }
        });
      } else if (line.startsWith('# ')) {
        currentList = null;
        blocks.push({
          object: 'block',
          type: 'heading_1',
          heading_1: {
            rich_text: this.parseRichText(line.substring(2))
          }
        });
      }
      // Bullet points
      else if (line.startsWith('- ') || line.startsWith('* ')) {
        blocks.push({
          object: 'block',
          type: 'bulleted_list_item',
          bulleted_list_item: {
            rich_text: this.parseRichText(line.substring(2))
          }
        });
      }
      // Numbered lists
      else if (/^\d+\.\s/.test(line)) {
        const content = line.replace(/^\d+\.\s/, '');
        blocks.push({
          object: 'block',
          type: 'numbered_list_item',
          numbered_list_item: {
            rich_text: this.parseRichText(content)
          }
        });
      }
      // Quotes
      else if (line.startsWith('> ')) {
        currentList = null;
        blocks.push({
          object: 'block',
          type: 'quote',
          quote: {
            rich_text: this.parseRichText(line.substring(2))
          }
        });
      }
      // Regular paragraphs
      else {
        currentList = null;
        blocks.push({
          object: 'block',
          type: 'paragraph',
          paragraph: {
            rich_text: this.parseRichText(line)
          }
        });
      }

      // Notion's limit: 100 blocks per request
      if (blocks.length >= 100) {
        break;
      }
    }

    return blocks;
  }

  /**
   * Parse rich text with formatting (bold, links, timestamps)
   */
  parseRichText(text) {
    const richText = [];

    // Handle timestamps like [00:00], (00:00), [🔗 00:00], etc.
    const timestampRegex = /[\[\(](?:🔗\s*)?(\d{1,2}:\d{2}(?::\d{2})?)[\]\)]/g;
    let lastIndex = 0;
    let match;

    while ((match = timestampRegex.exec(text)) !== null) {
      // Add text before timestamp
      if (match.index > lastIndex) {
        const beforeText = text.substring(lastIndex, match.index);
        richText.push(...this.parseFormattedText(beforeText));
      }

      // Add timestamp (just the time, without emoji) as styled text
      richText.push({
        type: 'text',
        text: { content: match[1] },  // Just the timestamp part (group 1)
        annotations: { bold: true, color: 'blue' }
      });

      lastIndex = match.index + match[0].length;
    }

    // Add remaining text
    if (lastIndex < text.length) {
      const remainingText = text.substring(lastIndex);
      richText.push(...this.parseFormattedText(remainingText));
    }

    // Ensure we don't return empty array
    if (richText.length === 0) {
      richText.push({ type: 'text', text: { content: text } });
    }

    // Split long text into chunks (Notion limit: 2000 chars per rich_text)
    return this.splitRichTextChunks(richText);
  }

  /**
   * Parse formatted text (bold, links)
   */
  parseFormattedText(text) {
    const richText = [];

    // Handle **bold** text
    const boldRegex = /\*\*(.*?)\*\*/g;
    let lastIndex = 0;
    let match;

    while ((match = boldRegex.exec(text)) !== null) {
      // Add text before bold
      if (match.index > lastIndex) {
        richText.push({
          type: 'text',
          text: { content: text.substring(lastIndex, match.index) }
        });
      }

      // Add bold text
      richText.push({
        type: 'text',
        text: { content: match[1] },
        annotations: { bold: true }
      });

      lastIndex = match.index + match[0].length;
    }

    // Add remaining text
    if (lastIndex < text.length) {
      richText.push({
        type: 'text',
        text: { content: text.substring(lastIndex) }
      });
    }

    if (richText.length === 0) {
      richText.push({ type: 'text', text: { content: text } });
    }

    return richText;
  }

  /**
   * Split rich text into chunks if too long
   */
  splitRichTextChunks(richText) {
    const result = [];
    let currentLength = 0;

    for (const item of richText) {
      const textLength = item.text.content.length;

      if (currentLength + textLength > 2000) {
        // Split this text item
        const remaining = 2000 - currentLength;
        if (remaining > 0) {
          result.push({
            ...item,
            text: { content: item.text.content.substring(0, remaining) }
          });
        }
        break; // Stop at 2000 chars
      }

      result.push(item);
      currentLength += textLength;
    }

    return result;
  }

  /**
   * Create a new page in Notion
   */
  async createPage(videoData, summaryContent, presetName) {
    try {
      // Ensure properties exist
      await this.ensureProperties();

      // Prepare properties
      const properties = this.preparePageProperties(videoData, presetName);

      // Convert content to blocks
      const blocks = this.convertMarkdownToBlocks(
        summaryContent,
        videoData.videoUrl,
        videoData.title,
        videoData.channelName
      );

      // Take first 100 blocks for initial creation
      const initialBlocks = blocks.slice(0, 100);

      // Create page
      const page = await this.makeRequest('/pages', 'POST', {
        parent: {
          type: 'data_source_id',
          data_source_id: this.dataSourceId
        },
        properties,
        children: initialBlocks
      });

      // If there are more blocks, append them
      if (blocks.length > 100) {
        const remainingBlocks = blocks.slice(100);
        await this.appendBlocks(page.id, remainingBlocks);
      }

      return {
        success: true,
        pageId: page.id,
        pageUrl: page.url
      };
    } catch (error) {
      console.error('[Notion] Failed to create page:', error);
      throw error;
    }
  }

  /**
   * Update an existing page in Notion
   */
  async updatePage(pageId, videoData, summaryContent, presetName) {
    try {
      // Update properties
      const properties = this.preparePageProperties(videoData, presetName);

      const page = await this.makeRequest(`/pages/${pageId}`, 'PATCH', { properties });

      // Get existing blocks and delete them
      const existingBlocks = await this.makeRequest(`/blocks/${pageId}/children`);

      for (const block of existingBlocks.results) {
        await this.makeRequest(`/blocks/${block.id}`, 'DELETE');
        await this.delay(100); // Rate limiting
      }

      // Add new content
      const blocks = this.convertMarkdownToBlocks(
        summaryContent,
        videoData.videoUrl,
        videoData.title,
        videoData.channelName
      );

      await this.appendBlocks(pageId, blocks);

      return {
        success: true,
        pageId: pageId,
        pageUrl: page.url
      };
    } catch (error) {
      console.error('[Notion] Failed to update page:', error);
      throw error;
    }
  }

  /**
   * Append blocks to a page in chunks of 100
   */
  async appendBlocks(pageId, blocks) {
    const chunks = [];
    for (let i = 0; i < blocks.length; i += 100) {
      chunks.push(blocks.slice(i, i + 100));
    }

    for (const chunk of chunks) {
      await this.makeRequest(`/blocks/${pageId}/children`, 'PATCH', {
        children: chunk
      });

      // Delay between requests for rate limiting
      if (chunks.length > 1) {
        await this.delay(200);
      }
    }
  }

  /**
   * Validate if a string is a valid URL
   */
  isValidUrl(urlString) {
    if (!urlString || typeof urlString !== 'string') {
      return false;
    }

    try {
      const url = new URL(urlString);
      return url.protocol === 'http:' || url.protocol === 'https:';
    } catch {
      return false;
    }
  }

  /**
   * Prepare page properties from video data
   */
  preparePageProperties(videoData, presetName) {
    console.log('[Notion] Preparing page properties for:', videoData.title);

    const properties = {
      'Name': {
        title: [
          {
            text: { content: videoData.title || 'Untitled Video' }
          }
        ]
      },
      'Video Title': {
        rich_text: [
          {
            text: { content: videoData.title || '' }
          }
        ]
      },
      'Duration': {
        rich_text: [
          {
            text: { content: videoData.duration || '' }
          }
        ]
      },
      'Processing Mode': {
        select: { name: presetName || 'General Summary' }
      },
      'Created': {
        date: { start: new Date().toISOString() }
      },
      'Status': {
        select: { name: 'Published' }
      }
    };

    // Add AI Model if provided
    if (videoData.aiModel) {
      properties['AI Model'] = {
        select: { name: videoData.aiModel }
      };
      console.log('[Notion] ✅ Added AI Model:', videoData.aiModel);
    }

    // Validate and add Video URL (REQUIRED)
    if (this.isValidUrl(videoData.videoUrl)) {
      properties['Video URL'] = { url: videoData.videoUrl };
      console.log('[Notion] ✅ Added Video URL:', videoData.videoUrl);
    } else {
      console.error('[Notion] ❌ Invalid Video URL:', videoData.videoUrl);
      throw new Error('Video URL is required and must be a valid URL');
    }

    // Validate and add Channel URL (OPTIONAL)
    if (videoData.channelUrl && this.isValidUrl(videoData.channelUrl)) {
      properties['Channel URL'] = { url: videoData.channelUrl };
      console.log('[Notion] ✅ Added Channel URL');
    } else if (videoData.channelUrl) {
      console.log('[Notion] ⚠️ Skipping invalid Channel URL');
    }

    // Add optional properties
    if (videoData.viewCount) {
      const viewCount = parseInt(String(videoData.viewCount).replace(/,/g, ''));
      if (!isNaN(viewCount)) {
        properties['View Count'] = { number: viewCount };
        console.log('[Notion] ✅ Added View Count:', viewCount);
      }
    }

    if (videoData.subscriberCount) {
      properties['Subscriber Count'] = {
        rich_text: [{ text: { content: videoData.subscriberCount } }]
      };
      console.log('[Notion] ✅ Added Subscriber Count');
    }

    if (videoData.uploadDate) {
      properties['Upload Date'] = {
        rich_text: [{ text: { content: videoData.uploadDate } }]
      };
      console.log('[Notion] ✅ Added Upload Date');
    }

    // Validate and add Thumbnail (OPTIONAL)
    if (videoData.thumbnail && this.isValidUrl(videoData.thumbnail)) {
      properties['Thumbnail'] = {
        files: [
          {
            type: 'external',
            name: 'Thumbnail',
            external: { url: videoData.thumbnail }
          }
        ]
      };
      console.log('[Notion] ✅ Added Thumbnail');
    } else if (videoData.thumbnail) {
      console.log('[Notion] ⚠️ Skipping invalid Thumbnail URL');
    }

    console.log('[Notion] Page properties prepared successfully');
    return properties;
  }

  /**
   * Save configuration
   */
  async saveConfig(apiKey, databaseId, dataSourceId, autoSave = true) {
    try {
      await chrome.storage.local.set({
        notion_api_key: apiKey,
        notion_database_id: databaseId,
        notion_data_source_id: dataSourceId,
        notion_auto_save: autoSave
      });

      this.apiKey = apiKey;
      this.databaseId = databaseId;
      this.dataSourceId = dataSourceId;
      this.autoSave = autoSave;

      return true;
    } catch (error) {
      console.error('[Notion] Failed to save config:', error);
      throw error;
    }
  }

  /**
   * Get saved page ID for a video
   */
  async getSavedPageId(videoId) {
    try {
      const key = `notion_page_${videoId}`;
      const result = await chrome.storage.local.get(key);
      return result[key] || null;
    } catch (error) {
      console.error('[Notion] Failed to get saved page ID:', error);
      return null;
    }
  }

  /**
   * Save page ID for a video
   */
  async savePageId(videoId, pageId) {
    try {
      const key = `notion_page_${videoId}`;
      await chrome.storage.local.set({ [key]: pageId });
    } catch (error) {
      console.error('[Notion] Failed to save page ID:', error);
    }
  }

  /**
   * Utility: Delay helper
   */
  delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

// Export for use in content script
if (typeof window !== 'undefined') {
  window.notionService = new NotionService();
}
