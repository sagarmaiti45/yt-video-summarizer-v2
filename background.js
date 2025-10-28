// Background service worker for YT Video Summarizer extension

// Check if chrome API is available
if (typeof chrome === 'undefined' || !chrome.runtime) {
  console.error('Chrome runtime API is not available');
} else {
  // Listen for extension installation
  chrome.runtime.onInstalled.addListener((details) => {
    if (details.reason === 'install') {
      console.log('YT Video Summarizer: Extension installed');
      // Open welcome page or setup instructions
      // chrome.tabs.create({ url: 'welcome.html' });
    } else if (details.reason === 'update') {
      console.log('YT Video Summarizer: Extension updated');
    }
  });

  // Listen for messages from content scripts or popup
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'fetchTranscript') {
      // TODO: Implement transcript fetching logic
      fetchTranscript(request.videoId)
        .then(transcript => sendResponse({ success: true, transcript }))
        .catch(error => sendResponse({ success: false, error: error.message }));
      return true; // Keep channel open for async response
    }

    if (request.action === 'summarizeText') {
      // TODO: Implement AI summarization logic
      summarizeWithAI(request.text)
        .then(summary => sendResponse({ success: true, summary }))
        .catch(error => sendResponse({ success: false, error: error.message }));
      return true;
    }

    // Notion API proxy - bypass CORS by making requests from background
    if (request.action === 'notionApiRequest') {
      makeNotionApiRequest(request.endpoint, request.method, request.body, request.apiKey)
        .then(data => sendResponse({ success: true, data }))
        .catch(error => sendResponse({ success: false, error: error.message }));
      return true; // Keep channel open for async response
    }
  });

  // Keep service worker alive
  chrome.runtime.onConnect.addListener((port) => {
    console.log('YT Video Summarizer: Connection established');
  });
}

// Placeholder for transcript fetching
async function fetchTranscript(videoId) {
  // TODO: Implement actual YouTube transcript API call
  console.log('Fetching transcript for video:', videoId);
  throw new Error('Transcript fetching not yet implemented');
}

// Placeholder for AI summarization
async function summarizeWithAI(text) {
  // TODO: Implement OpenRouter API call
  console.log('Summarizing text with AI');
  throw new Error('AI summarization not yet implemented');
}

// Notion API request proxy (bypasses CORS)
async function makeNotionApiRequest(endpoint, method = 'GET', body = null, apiKey) {
  const NOTION_API_VERSION = '2025-09-03';
  const NOTION_API_BASE = 'https://api.notion.com/v1';

  const url = `${NOTION_API_BASE}${endpoint}`;
  const options = {
    method,
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'Notion-Version': NOTION_API_VERSION
    }
  };

  if (body) {
    options.body = JSON.stringify(body);
  }

  console.log('[Background] Making Notion API request:', method, endpoint);

  const response = await fetch(url, options);
  const data = await response.json();

  if (!response.ok) {
    console.error('[Background] Notion API error:', data);
    throw new Error(data.message || `Notion API error: ${response.status}`);
  }

  return data;
}
