// Content script for YouTube pages
let sidebarInjected = false;
let sidebarElement = null;
let currentVideoId = null;
let presets = null;
let lastTranscriptMethod = null; // Store the method used to fetch transcript ('groq-whisper' means no subtitles)
let cachedTranscriptData = null; // Cache transcript to avoid fetching twice
let initAttempts = 0;
const MAX_INIT_ATTEMPTS = 30; // 15 seconds total

// State for regeneration and timestamp toggle
let lastSummaryData = null; // Store {fullText, preset, chunkSummaries, metadata}
let timestampsVisible = true;

// State for AI chat
let chatHistory = []; // Store chat messages for context
let currentSummaryContext = ''; // Store the summary text for chat context

// State for translation
let originalSummary = ''; // Store original summary
let translatedSummary = null; // Store translated version
let currentLanguage = 'original'; // Track current state ('original' or language code)
let isTranslating = false; // Prevent multiple translations
let currentSummaryLanguage = null; // Store detected language of current summary

// Navigation history stack
let navigationHistory = []; // Stack to track screen history for proper back navigation
let listenersAttached = false; // Track if event listeners are already attached to prevent duplicates

// Translate dropdown close handler (needs to be a named function so we can remove/re-add it)
let translateDropdownCloseHandler = null;

// Wait for YouTube to load using MutationObserver (more reliable for SPA navigation)
function waitForElement(selector, callback, timeout = 10000) {
  const startTime = Date.now();

  // Check if element already exists
  const existingElement = document.querySelector(selector);
  if (existingElement) {
    callback(existingElement);
    return;
  }

  // Use MutationObserver to watch for element appearing
  const observer = new MutationObserver((mutations, obs) => {
    const element = document.querySelector(selector);
    if (element) {
      obs.disconnect();
      callback(element);
    } else if (Date.now() - startTime > timeout) {
      obs.disconnect();
    }
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true
  });

  // Also check periodically as a fallback
  const interval = setInterval(() => {
    const element = document.querySelector(selector);
    if (element) {
      clearInterval(interval);
      observer.disconnect();
      callback(element);
    } else if (Date.now() - startTime > timeout) {
      clearInterval(interval);
    }
  }, 100);
}

// Initialize when page loads
function init() {
  initAttempts++;

  // Check if we're on a video page
  const currentUrl = window.location.href;
  if (!currentUrl.includes('/watch')) {
    return;
  }

  // If already injected, don't inject again
  if (sidebarInjected && sidebarElement && document.contains(sidebarElement)) {
    return;
  }

  // Reset flag if element was removed from DOM
  if (sidebarInjected && (!sidebarElement || !document.contains(sidebarElement))) {
    sidebarInjected = false;
    sidebarElement = null;
  }

  // Wait for the secondary section (right side of video)
  waitForElement('ytd-watch-flexy #secondary', function(secondary) {
    if (!sidebarInjected) {
      injectSidebar(secondary);
      sidebarInjected = true;
    }
  });
}

// Global continuous monitoring interval
let globalSidebarMonitor = null;

// Inject sidebar into YouTube page
function injectSidebar(secondaryElement) {
  // Check if sidebar already exists
  if (document.querySelector('ytd-watch-flexy #yugpt-sidebar')) {
    return;
  }

  // Create sidebar container
  sidebarElement = document.createElement('div');
  sidebarElement.id = 'yugpt-sidebar';
  sidebarElement.className = 'yugpt-sidebar';

  // Mark with a unique attribute for easy detection
  sidebarElement.setAttribute('data-yugpt-injected', 'true');

  // Create sidebar content
  sidebarElement.innerHTML = `
    <div class="yugpt-container">
      <!-- Header -->
      <div class="yugpt-header">
        <button class="yugpt-header-back-btn" id="yugpt-header-back" style="display: none;">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M19 12H5M5 12L12 19M5 12L12 5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        </button>
        <div class="yugpt-logo">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M12 2L2 7L12 12L22 7L12 2Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
            <path d="M2 17L12 22L22 17" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
            <path d="M2 12L12 17L22 12" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          <span>YT Video Summarizer</span>
        </div>
        <div class="yugpt-header-actions">
          <button class="yugpt-user-btn" id="yugpt-user-btn" data-tooltip="Settings">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M20 21V19C20 17.9391 19.5786 16.9217 18.8284 16.1716C18.0783 15.4214 17.0609 15 16 15H8C6.93913 15 5.92172 15.4214 5.17157 16.1716C4.42143 16.9217 4 17.9391 4 19V21" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
              <circle cx="12" cy="7" r="4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          </button>
          <button class="yugpt-toggle-btn" id="yugpt-toggle">
          <svg class="yugpt-chevron-down" width="20" height="20" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M6 9L12 15L18 9" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          <svg class="yugpt-chevron-right" width="20" height="20" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" style="display: none;">
            <path d="M9 18L15 12L9 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          </button>
        </div>
      </div>

      <!-- Empty State -->
      <div class="yugpt-content" id="yugpt-content">
        <div class="yugpt-empty-state">
          <div class="yugpt-empty-icon">
            <svg width="48" height="48" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M13 2L3 14H12L11 22L21 10H12L13 2Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          </div>
          <h3 class="yugpt-empty-title">AI-Powered Video Analysis</h3>
          <p class="yugpt-empty-desc">Choose an option below to get started with this video.</p>

          <div class="yugpt-action-buttons">
            <button class="yugpt-generate-btn yugpt-primary" id="yugpt-generate-summary">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M13 2L3 14H12L11 22L21 10H12L13 2Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
              </svg>
              <span>Generate Summary</span>
            </button>

            <button class="yugpt-generate-btn yugpt-secondary" id="yugpt-generate-transcript">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M9 5H7C6.46957 5 5.96086 5.21071 5.58579 5.58579C5.21071 5.96086 5 6.46957 5 7V19C5 19.5304 5.21071 20.0391 5.58579 20.4142C5.96086 20.7893 6.46957 21 7 21H17C17.5304 21 18.0391 20.7893 18.4142 20.4142C18.7893 20.0391 19 19.5304 19 19V7C19 6.46957 18.7893 5.96086 18.4142 5.58579C18.0391 5.21071 17.5304 5 17 5H15M9 5C9 5.53043 9.21071 6.03914 9.58579 6.41421C9.96086 6.78929 10.4696 7 11 7H13C13.5304 7 14.0391 6.78929 14.4142 6.41421C14.7893 6.03914 15 5.53043 15 5M9 5C9 4.46957 9.21071 3.96086 9.58579 3.58579C9.96086 3.21071 10.4696 3 11 3H13C13.5304 3 14.0391 3.21071 14.4142 3.58579C14.7893 3.96086 15 4.46957 15 5M12 12H15M12 16H15M9 12H9.01M9 16H9.01" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
              </svg>
              <span>Generate Transcript</span>
            </button>
          </div>

          <div class="yugpt-footer-links">
            <a href="https://github.com/sagarmaiti45/yugpt/issues/new" target="_blank" class="yugpt-footer-link">Give Feedback</a>
            <span class="yugpt-footer-separator">|</span>
            <a href="https://github.com/sagarmaiti45/yugpt/releases" target="_blank" class="yugpt-footer-link">View Changelogs</a>
          </div>
        </div>
      </div>

      <!-- Loading State (hidden by default) -->
      <div class="yugpt-loading" id="yugpt-loading" style="display: none;">
        <div class="yugpt-loading-spinner"></div>
        <p class="yugpt-loading-text">Analyzing video transcript...</p>
        <p class="yugpt-loading-subtext">This may take a moment</p>
      </div>

      <!-- Summary State (hidden by default) -->
      <div class="yugpt-summary" id="yugpt-summary" style="display: none;">
        <div class="yugpt-summary-header">
          <h3 class="yugpt-summary-title">Video Summary</h3>
          <div class="yugpt-summary-actions" id="yugpt-summary-actions">
            <button class="yugpt-icon-btn" id="yugpt-toggle-timestamp" data-tooltip="Toggle Timestamps">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
                <path d="M12 6V12L16 14" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
              </svg>
            </button>
            <button class="yugpt-icon-btn" id="yugpt-download-summary" data-tooltip="Download as Text">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M21 15V19C21 19.5304 20.7893 20.0391 20.4142 20.4142C20.0391 20.7893 19.5304 21 19 21H5C4.46957 21 3.96086 20.7893 3.58579 20.4142C3.21071 20.0391 3 19.5304 3 19V15" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
                <path d="M7 10L12 15L17 10" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
                <path d="M12 15V3" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
              </svg>
            </button>
            <button class="yugpt-icon-btn" id="yugpt-copy-summary" data-tooltip="Copy Summary">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <rect x="9" y="9" width="13" height="13" rx="2" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
                <path d="M5 15H4C3.46957 15 2.96086 14.7893 2.58579 14.4142C2.21071 14.0391 2 13.5304 2 13V4C2 3.46957 2.21071 2.96086 2.58579 2.58579C2.96086 2.21071 3.46957 2 4 2H13C13.5304 2 14.0391 2.21071 14.4142 2.58579C14.7893 2.96086 15 3.46957 15 4V5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
              </svg>
            </button>
            <button class="yugpt-icon-btn" id="yugpt-regenerate-summary" data-tooltip="Regenerate Summary">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M21.5 2V8M21.5 8H15.5M21.5 8L18.5 5C17.0482 3.54822 15.1347 2.71122 13.1096 2.64092C11.0845 2.57062 9.12031 3.27119 7.58668 4.60634C6.05306 5.9415 5.05852 7.82325 4.79134 9.87439C4.52415 11.9255 5.00247 14.0074 6.14042 15.7083C7.27838 17.4091 9.00098 18.6104 11 19.0833C12.9991 19.5562 15.0977 19.2688 16.8933 18.275C18.6888 17.2813 20.0564 15.6529 20.7403 13.7143C21.4241 11.7757 21.3753 9.66344 20.6032 7.75957" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
              </svg>
            </button>
            <div class="yugpt-translate-container">
              <button class="yugpt-icon-btn yugpt-translate-icon-btn" id="yugpt-translate-btn" data-tooltip="Translate Summary">
                <span class="yugpt-translate-icon-text">A</span>
                <span class="yugpt-translate-icon-char">文</span>
              </button>
              <div class="yugpt-translate-dropdown" id="yugpt-translate-dropdown" style="display: none;">
                <div class="yugpt-translate-header">🌐 Translate to:</div>
                <button class="yugpt-translate-option" data-lang="English">🇬🇧 English</button>
                <button class="yugpt-translate-option" data-lang="Hindi">🇮🇳 Hindi (हिंदी)</button>
                <button class="yugpt-translate-option" data-lang="Spanish">🇪🇸 Spanish (Español)</button>
                <button class="yugpt-translate-option" data-lang="French">🇫🇷 French (Français)</button>
                <button class="yugpt-translate-option" data-lang="German">🇩🇪 German (Deutsch)</button>
                <button class="yugpt-translate-option" data-lang="Portuguese">🇵🇹 Portuguese (Português)</button>
                <button class="yugpt-translate-option" data-lang="Japanese">🇯🇵 Japanese (日本語)</button>
                <button class="yugpt-translate-option" data-lang="Korean">🇰🇷 Korean (한국어)</button>
                <button class="yugpt-translate-option" data-lang="Chinese">🇨🇳 Chinese (简体中文)</button>
                <button class="yugpt-translate-option" data-lang="Arabic">🇸🇦 Arabic (العربية)</button>
                <button class="yugpt-translate-option" data-lang="Russian">🇷🇺 Russian (Русский)</button>
              </div>
            </div>
          </div>
        </div>

        <div class="yugpt-summary-content" id="yugpt-summary-content">
          <!-- Summary content will be inserted here -->
        </div>
      </div>
    </div>
  `;

  // Insert at the beginning of secondary section
  secondaryElement.insertBefore(sidebarElement, secondaryElement.firstChild);

  // Add event listeners
  setupEventListeners();
}

// Setup event listeners for permanent elements (only called once)
function setupPermanentListeners() {
  // Prevent duplicate event listener attachment for permanent elements
  if (listenersAttached) {
    console.log('[Setup] Permanent listeners already attached, skipping...');
    return;
  }

  console.log('[Setup] Attaching permanent listeners...');

  // Toggle button (minimize/expand)
  const toggleBtn = document.getElementById('yugpt-toggle');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', function() {
      toggleSidebarContent();
    });
  }

  // Header back button (permanent element)
  const headerBackBtn = document.getElementById('yugpt-header-back');
  if (headerBackBtn) {
    headerBackBtn.addEventListener('click', function() {
      navigateBack();
    });
  }

  // User settings button (permanent element)
  const userBtn = document.getElementById('yugpt-user-btn');
  if (userBtn) {
    userBtn.addEventListener('click', function() {
      console.log('[User Icon] Clicked! Current history:', JSON.stringify(navigationHistory));
      showSettings();
    });
  }

  // Event delegation for timestamp clicks (handles dynamically added timestamps)
  document.addEventListener('click', function(e) {
    if (e.target && e.target.classList.contains('yugpt-timestamp-btn-inline')) {
      e.preventDefault();
      e.stopPropagation();
      const timestamp = e.target.getAttribute('data-timestamp');
      if (timestamp) {
        console.log('[Timestamp Click] Clicked on timestamp button:', timestamp);
        seekToTimestamp(timestamp);
      }
    }
  });

  // Mark permanent listeners as attached
  listenersAttached = true;
  console.log('[Setup] Permanent listeners attached successfully');
}

// Setup event listeners for dynamic elements (called every time DOM is recreated)
function setupDynamicListeners() {
  console.log('[Setup] Attaching dynamic listeners...');

  // Generate Summary button - Fetch transcript first, then decide preset or auto-generate
  const generateSummaryBtn = document.getElementById('yugpt-generate-summary');
  if (generateSummaryBtn) {
    generateSummaryBtn.addEventListener('click', async function() {
      currentVideoId = getCurrentVideoId();
      if (!currentVideoId) {
        showError('Unable to detect video ID');
        return;
      }

      // Show loading while fetching transcript
      document.getElementById('yugpt-content').style.display = 'none';
      document.getElementById('yugpt-loading').style.display = 'flex';
      document.querySelector('.yugpt-loading-text').textContent = 'Checking transcript...';
      document.querySelector('.yugpt-loading-subtext').textContent = 'Please wait';

      try {
        // Fetch transcript first to determine the method
        const transcriptData = await getTranscriptWithFallback(currentVideoId);

        // Cache it for later use
        cachedTranscriptData = transcriptData;

        // Always show preset selector regardless of transcript method
        showPresetSelector();
      } catch (error) {
        console.error('[FRONTEND] Failed to fetch transcript:', error);
        showError(`Failed to fetch transcript: ${error.message}`);
      }
    });
  }

  // Generate Transcript button
  const generateTranscriptBtn = document.getElementById('yugpt-generate-transcript');
  if (generateTranscriptBtn) {
    generateTranscriptBtn.addEventListener('click', function() {
      showTranscript();
    });
  }

  console.log('[Setup] Dynamic listeners attached successfully');
}

// Legacy function for backward compatibility
function setupEventListeners() {
  setupPermanentListeners();
  setupDynamicListeners();
}

// Get current video ID from YouTube URL
function getCurrentVideoId() {
  const urlParams = new URLSearchParams(window.location.search);
  return urlParams.get('v');
}

// Show preset selector
async function showPresetSelector(isNavigatingBack = false) {
  currentVideoId = getCurrentVideoId();
  if (!currentVideoId) {
    showError('Unable to detect video ID');
    return;
  }

  // Hide all other sections, show loading
  document.getElementById('yugpt-content').style.display = 'none';
  document.getElementById('yugpt-summary').style.display = 'none';
  document.getElementById('yugpt-loading').style.display = 'flex';
  document.querySelector('.yugpt-loading-text').textContent = 'Loading presets...';
  document.querySelector('.yugpt-loading-subtext').textContent = 'Please wait';

  try {
    // Fetch presets from API
    if (!presets) {
      presets = await window.apiService.getPresets();
    }

    // Show preset selection UI
    await displayPresetSelector(presets, isNavigatingBack);
  } catch (error) {
    showError('Failed to load presets: ' + error.message);
  }
}

// Display preset selector UI
async function displayPresetSelector(presetsData, isNavigatingBack = false) {
  console.log('[Display] displayPresetSelector called, isNavigatingBack:', isNavigatingBack);
  document.getElementById('yugpt-loading').style.display = 'none';
  const content = document.getElementById('yugpt-content');
  content.style.display = 'block';
  content.classList.remove('yugpt-chat-active');
  content.classList.remove('yugpt-settings-active');
  content.classList.add('yugpt-preset-active');

  // Push to navigation history only if we're not navigating back and not already there
  if (!isNavigatingBack) {
    const currentScreen = getCurrentScreen();
    if (currentScreen !== 'preset-selector') {
      pushNavigation('preset-selector');
    } else {
      console.log('[Display] Already on preset-selector, not pushing to history');
    }
  } else {
    console.log('[Display] Navigating back, skipping navigation push');
  }

  // Show header back button
  const headerBackBtn = document.getElementById('yugpt-header-back');
  if (headerBackBtn) {
    headerBackBtn.style.display = 'flex';
  }

  const categories = presetsData.categories;
  const allPresets = presetsData.presets;

  let html = '<div class="yugpt-preset-selector">';

  // Title with toggle button
  html += `
    <div class="yugpt-preset-header" style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 16px;">
      <h3 class="yugpt-preset-title" style="margin: 0;">Choose Summary Format</h3>
      <label class="yugpt-custom-toggle">
        <input type="checkbox" id="yugpt-custom-mode-toggle">
        <span class="yugpt-toggle-slider"></span>
        <span class="yugpt-toggle-label">Custom</span>
      </label>
    </div>
  `;

  // Custom mode UI (hidden by default)
  html += `
    <div class="yugpt-custom-mode" id="yugpt-custom-mode" style="display: none;">
      <div class="yugpt-template-name-wrapper">
        <svg class="yugpt-template-name-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M20.59 13.41L13.42 20.58C13.2343 20.766 13.0137 20.9135 12.7709 21.0141C12.5281 21.1148 12.2678 21.1666 12.005 21.1666C11.7422 21.1666 11.4819 21.1148 11.2391 21.0141C10.9963 20.9135 10.7757 20.766 10.59 20.58L2 12V2H12L20.59 10.59C20.9625 10.9647 21.1716 11.4716 21.1716 12C21.1716 12.5284 20.9625 13.0353 20.59 13.41Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M7 7H7.01" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
        <select
          id="yugpt-template-selector"
          class="yugpt-template-name-input"
        >
          <option value="new">Add New Template</option>
        </select>
        <svg class="yugpt-dropdown-arrow" width="12" height="12" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M6 9L12 15L18 9" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </div>
      <div class="yugpt-new-template-name-wrapper" id="yugpt-new-template-name-wrapper" style="display: none;">
        <input
          type="text"
          id="yugpt-new-template-name"
          class="yugpt-template-name-input"
          placeholder="Enter template name..."
          style="padding-left: 12px;"
        />
      </div>
      <textarea
        id="yugpt-custom-prompt"
        class="yugpt-custom-prompt-input"
        placeholder="Enter your custom prompt here..."
        rows="8"
      ></textarea>
      <div class="yugpt-custom-instructions">
        <div class="yugpt-instructions-title">💡 Available Variables:</div>
        <div class="yugpt-instructions-list">
          <span class="yugpt-variable-badge" data-tooltip="Video title">{{TITLE}}</span>
          <span class="yugpt-variable-badge" data-tooltip="Channel name">{{CHANNEL}}</span>
          <span class="yugpt-variable-badge" data-tooltip="Video URL">{{URL}}</span>
          <span class="yugpt-variable-badge" data-tooltip="Full transcript text">{{TRANSCRIPT}}</span>
          <span class="yugpt-variable-badge" data-tooltip="Video duration">{{DURATION}}</span>
          <span class="yugpt-variable-badge" data-tooltip="Current chunk number">{{CHUNK_NUMBER}}</span>
          <span class="yugpt-variable-badge" data-tooltip="Total number of chunks">{{TOTAL_CHUNKS}}</span>
        </div>
      </div>
      <div class="yugpt-custom-buttons">
        <button class="yugpt-generate-btn yugpt-primary" id="yugpt-generate-custom">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M13 2L3 14H12L11 22L21 10H12L13 2Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          <span>Generate</span>
        </button>
        <button class="yugpt-generate-btn yugpt-secondary" id="yugpt-save-template">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M19 21H5C4.46957 21 3.96086 20.7893 3.58579 20.4142C3.21071 20.0391 3 19.5304 3 19V5C3 4.46957 3.21071 3.96086 3.58579 2.58579C3.96086 2.21071 4.46957 2 5 2H16L21 7V19C21 19.5304 20.7893 20.0391 20.4142 20.4142C20.0391 20.7893 19.5304 21 19 21Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
            <path d="M17 21V13H7V21" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
            <path d="M7 3V7H15" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          <span>Save Template</span>
        </button>
      </div>
    </div>
  `;

  // Preset cards container (visible by default)
  html += '<div class="yugpt-preset-container" id="yugpt-preset-container">';

  // Render presets by category
  for (const [catKey, catData] of Object.entries(categories)) {
    html += `<div class="yugpt-preset-category">`;
    html += `<h4 class="yugpt-category-name">${catData.name}</h4>`;

    // Check if this is the general category (single button, full width)
    const isGeneralCategory = catKey === 'general';

    if (isGeneralCategory) {
      // Render general summary button as full width with horizontal layout
      catData.presets.forEach(presetId => {
        const preset = allPresets[presetId];
        if (preset) {
          html += `
            <button class="yugpt-preset-card yugpt-preset-card-full" data-preset-id="${preset.id}">
              <div class="yugpt-preset-icon">${preset.name.split(' ')[0]}</div>
              <div class="yugpt-preset-content">
                <div class="yugpt-preset-name">${preset.name.substring(preset.name.indexOf(' ') + 1)}</div>
                <div class="yugpt-preset-desc">${preset.description}</div>
              </div>
            </button>
          `;
        }
      });
    } else {
      // Render other presets in grid
      html += `<div class="yugpt-preset-grid">`;

      catData.presets.forEach(presetId => {
        const preset = allPresets[presetId];
        if (preset) {
          // Determine badge for specific presets
          let badge = '';
          if (presetId === 'facts-statistics') {
            badge = '<span class="yugpt-preset-badge yugpt-badge-hot">HOT</span>';
          } else if (presetId === 'how-to-steps') {
            badge = '<span class="yugpt-preset-badge yugpt-badge-try">TRY</span>';
          } else if (presetId === 'short-form-content') {
            badge = '<span class="yugpt-preset-badge yugpt-badge-new">NEW</span>';
          }

          html += `
            <button class="yugpt-preset-card" data-preset-id="${preset.id}">
              ${badge}
              <div class="yugpt-preset-info">
                <div class="yugpt-preset-icon">${preset.name.split(' ')[0]}</div>
                <div class="yugpt-preset-name">${preset.name.substring(preset.name.indexOf(' ') + 1)}</div>
              </div>
              <div class="yugpt-preset-desc">${preset.description}</div>
            </button>
          `;
        }
      });

      html += `</div>`;
    }

    html += `</div>`;
  }

  html += '</div>'; // Close yugpt-preset-container
  html += '<div class="yugpt-preset-fade-overlay"></div>'; // Add fade overlay OUTSIDE preset-container
  html += '</div>'; // Close yugpt-preset-selector

  content.innerHTML = html;

  // Add event listeners to preset cards
  document.querySelectorAll('.yugpt-preset-card').forEach(card => {
    card.addEventListener('click', function() {
      const presetId = this.getAttribute('data-preset-id');
      startSummarization(presetId);
    });
  });

  // Add toggle functionality for custom mode
  const customModeToggle = document.getElementById('yugpt-custom-mode-toggle');
  const customModeUI = document.getElementById('yugpt-custom-mode');
  const presetContainer = document.getElementById('yugpt-preset-container');

  if (customModeToggle) {
    customModeToggle.addEventListener('change', function() {
      const presetSelector = document.querySelector('.yugpt-preset-selector');
      if (this.checked) {
        // Show custom mode, hide presets
        customModeUI.style.display = 'block';
        presetContainer.style.display = 'none';
        // Hide fade overlay in custom mode
        if (presetSelector) {
          presetSelector.classList.add('yugpt-custom-mode-active');
        }
      } else {
        // Show presets, hide custom mode
        customModeUI.style.display = 'none';
        presetContainer.style.display = 'block';
        // Show fade overlay when presets are visible
        if (presetSelector) {
          presetSelector.classList.remove('yugpt-custom-mode-active');
        }
      }
    });
  }

  // Load and populate template selector
  const templateSelector = document.getElementById('yugpt-template-selector');
  if (templateSelector) {
    // Load saved templates
    const savedTemplates = await loadCustomTemplates();

    // Update "Add New Template" option if limit reached
    if (savedTemplates.length >= 5) {
      const addNewOption = templateSelector.querySelector('option[value="new"]');
      if (addNewOption) {
        addNewOption.textContent = 'Add New Template (Max 5 reached)';
        addNewOption.disabled = true;
      }
    }

    // Populate dropdown with saved templates
    savedTemplates.forEach((template, index) => {
      const option = document.createElement('option');
      option.value = index;
      option.textContent = template.name;
      templateSelector.appendChild(option);
    });

    // Add event listener for template selection
    templateSelector.addEventListener('change', function() {
      const selectedValue = this.value;
      const promptInput = document.getElementById('yugpt-custom-prompt');
      const newTemplateNameWrapper = document.getElementById('yugpt-new-template-name-wrapper');
      const newTemplateNameInput = document.getElementById('yugpt-new-template-name');

      if (selectedValue === 'new') {
        // Show name input field for new template
        newTemplateNameWrapper.style.display = 'block';
        newTemplateNameInput.value = '';
        // Clear prompt for new template
        promptInput.value = '';
        promptInput.placeholder = 'Enter your custom prompt here...';
      } else {
        // Hide name input field for existing template
        newTemplateNameWrapper.style.display = 'none';
        // Load selected template
        const templateIndex = parseInt(selectedValue);
        const template = savedTemplates[templateIndex];
        if (template) {
          promptInput.value = template.prompt;
          promptInput.placeholder = '';
        }
      }
    });

    // Check initial state - if "Add New Template" is selected, show name input field
    const newTemplateNameWrapper = document.getElementById('yugpt-new-template-name-wrapper');
    if (templateSelector.value === 'new' && newTemplateNameWrapper) {
      newTemplateNameWrapper.style.display = 'block';
    }
  }

  // Add event listener for custom generate button
  const customGenerateBtn = document.getElementById('yugpt-generate-custom');
  if (customGenerateBtn) {
    customGenerateBtn.addEventListener('click', function() {
      const customPrompt = document.getElementById('yugpt-custom-prompt').value.trim();
      if (!customPrompt) {
        showError('Please enter a custom prompt');
        return;
      }
      startSummarization(null, customPrompt); // Pass null for presetId, custom prompt as second arg
    });
  }

  // Add event listener for save template button
  const saveTemplateBtn = document.getElementById('yugpt-save-template');
  if (saveTemplateBtn) {
    saveTemplateBtn.addEventListener('click', async function() {
      const templateSelector = document.getElementById('yugpt-template-selector');
      const promptInput = document.getElementById('yugpt-custom-prompt');
      const templatePrompt = promptInput.value.trim();

      if (!templatePrompt) {
        showError('Please enter a prompt before saving');
        return;
      }

      const selectedValue = templateSelector.value;
      const templates = await loadCustomTemplates();

      if (selectedValue === 'new') {
        // Creating new template - get name from input field
        const newTemplateNameInput = document.getElementById('yugpt-new-template-name');
        const templateName = newTemplateNameInput.value.trim();

        if (!templateName) {
          showError('Template name is required');
          return;
        }

        // Check maximum template limit (5 templates)
        if (templates.length >= 5) {
          showSnackbar('Maximum limit reached! You can only save up to 5 custom templates.', 'error');
          return;
        }

        // Add new template
        templates.push({
          name: templateName,
          prompt: templatePrompt
        });

        await saveCustomTemplates(templates);

        // Refresh the dropdown
        await refreshTemplateSelector();

        // Select the newly created template
        templateSelector.value = templates.length - 1;

        // Hide the name input field
        const newTemplateNameWrapper = document.getElementById('yugpt-new-template-name-wrapper');
        newTemplateNameWrapper.style.display = 'none';

        showSnackbar('Template created successfully!', 'success');
      } else {
        // Updating existing template
        const templateIndex = parseInt(selectedValue);
        templates[templateIndex].prompt = templatePrompt;

        await saveCustomTemplates(templates);

        showSnackbar('Template updated successfully!', 'success');
      }
    });
  }

  // Helper function to refresh template selector
  async function refreshTemplateSelector() {
    const selector = document.getElementById('yugpt-template-selector');
    if (!selector) return;

    // Reload templates
    const savedTemplates = await loadCustomTemplates();

    // Clear and add "Add New Template" option
    const addNewOption = savedTemplates.length >= 5
      ? '<option value="new" disabled>Add New Template (Max 5 reached)</option>'
      : '<option value="new">Add New Template</option>';

    selector.innerHTML = addNewOption;

    // Populate with saved templates
    savedTemplates.forEach((template, index) => {
      const option = document.createElement('option');
      option.value = index;
      option.textContent = template.name;
      selector.appendChild(option);
    });
  }

  // Add click event listeners to variable badges to insert at cursor
  const variableBadges = document.querySelectorAll('.yugpt-variable-badge');
  const customPromptInput = document.getElementById('yugpt-custom-prompt');

  variableBadges.forEach(badge => {
    badge.addEventListener('click', function() {
      const variableText = this.textContent.trim();

      if (customPromptInput) {
        // Get current cursor position
        const startPos = customPromptInput.selectionStart;
        const endPos = customPromptInput.selectionEnd;
        const textBefore = customPromptInput.value.substring(0, startPos);
        const textAfter = customPromptInput.value.substring(endPos);

        // Insert variable at cursor position
        customPromptInput.value = textBefore + variableText + textAfter;

        // Set cursor position after inserted text
        const newCursorPos = startPos + variableText.length;
        customPromptInput.setSelectionRange(newCursorPos, newCursorPos);

        // Focus back on textarea
        customPromptInput.focus();
      }
    });
  });
}

// ====================================================================
// SETTINGS SCREEN
// ====================================================================

// Show settings screen
async function showSettings(isNavigatingBack = false) {
  console.log('[showSettings] Called with isNavigatingBack:', isNavigatingBack, '| Current history:', navigationHistory);

  // Hide all other content
  document.getElementById('yugpt-content').style.display = 'none';
  document.getElementById('yugpt-loading').style.display = 'none';
  document.getElementById('yugpt-summary').style.display = 'none';

  // Push to navigation history (only if not navigating back)
  if (!isNavigatingBack) {
    const currentScreen = getCurrentScreen();
    if (currentScreen !== 'user-account') {
      pushNavigation('user-account');
    } else {
      console.log('[showSettings] Already on user-account screen, not pushing to history');
    }
  }

  // Show header back button
  const headerBackBtn = document.getElementById('yugpt-header-back');
  if (headerBackBtn) {
    headerBackBtn.style.display = 'flex';
  }

  // Create user account details screen
  const content = document.getElementById('yugpt-content');
  content.style.display = 'block';
  content.classList.remove('yugpt-chat-active');
  content.classList.remove('yugpt-preset-active');
  content.classList.add('yugpt-settings-active');

  let html = `
    <div class="yugpt-user-account-screen">
      <div class="yugpt-account-header">
        <div class="yugpt-account-avatar">
          <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <circle cx="12" cy="8" r="4" stroke="currentColor" stroke-width="2"/>
            <path d="M5 20C5 16.6863 7.68629 14 11 14H13C16.3137 14 19 16.6863 19 20" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
          </svg>
        </div>
        <h2 class="yugpt-account-name">Demo User</h2>
        <p class="yugpt-account-email">demo@yugpt.com</p>
      </div>

      <div class="yugpt-account-stats">
        <div class="yugpt-account-stat-item">
          <div class="yugpt-account-stat-value">247</div>
          <div class="yugpt-account-stat-label">Videos</div>
        </div>
        <div class="yugpt-account-stat-item">
          <div class="yugpt-account-stat-value">18</div>
          <div class="yugpt-account-stat-label">Templates</div>
        </div>
        <div class="yugpt-account-stat-item">
          <div class="yugpt-account-stat-value">1.2K</div>
          <div class="yugpt-account-stat-label">Hours Saved</div>
        </div>
      </div>

      <div class="yugpt-account-actions">
        <button id="yugpt-open-settings-btn" class="yugpt-account-action-btn">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M12 15C13.6569 15 15 13.6569 15 12C15 10.3431 13.6569 9 12 9C10.3431 9 9 10.3431 9 12C9 13.6569 10.3431 15 12 15Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
            <path d="M19.4 15C19.2669 15.3016 19.2272 15.6362 19.286 15.9606C19.3448 16.285 19.4995 16.5843 19.73 16.82L19.79 16.88C19.976 17.0657 20.1235 17.2863 20.2241 17.5291C20.3248 17.7719 20.3766 18.0322 20.3766 18.295C20.3766 18.5578 20.3248 18.8181 20.2241 19.0609C20.1235 19.3037 19.976 19.5243 19.79 19.71C19.6043 19.896 19.3837 20.0435 19.1409 20.1441C18.8981 20.2448 18.6378 20.2966 18.375 20.2966C18.1122 20.2966 17.8519 20.2448 17.6091 20.1441C17.3663 20.0435 17.1457 19.896 16.96 19.71L16.9 19.65C16.6643 19.4195 16.365 19.2648 16.0406 19.206C15.7162 19.1472 15.3816 19.1869 15.08 19.32C14.7842 19.4468 14.532 19.6572 14.3543 19.9255C14.1766 20.1938 14.0813 20.5082 14.08 20.83V21C14.08 21.5304 13.8693 22.0391 13.4942 22.4142C13.1191 22.7893 12.6104 23 12.08 23C11.5496 23 11.0409 22.7893 10.6658 22.4142C10.2907 22.0391 10.08 21.5304 10.08 21V20.91C10.0723 20.579 9.96512 20.258 9.77251 19.9887C9.5799 19.7194 9.31074 19.5143 9 19.4C8.69838 19.2669 8.36381 19.2272 8.03941 19.286C7.71502 19.3448 7.41568 19.4995 7.18 19.73L7.12 19.79C6.93425 19.976 6.71368 20.1235 6.47088 20.2241C6.22808 20.3248 5.96783 20.3766 5.705 20.3766C5.44217 20.3766 5.18192 20.3248 4.93912 20.2241C4.69632 20.1235 4.47575 19.976 4.29 19.79C4.10405 19.6043 3.95653 19.3837 3.85588 19.1409C3.75523 18.8981 3.70343 18.6378 3.70343 18.375C3.70343 18.1122 3.75523 17.8519 3.85588 17.6091C3.95653 17.3663 4.10405 17.1457 4.29 16.96L4.35 16.9C4.58054 16.6643 4.73519 16.365 4.794 16.0406C4.85282 15.7162 4.81312 15.3816 4.68 15.08C4.55324 14.7842 4.34276 14.532 4.07447 14.3543C3.80618 14.1766 3.49179 14.0813 3.17 14.08H3C2.46957 14.08 1.96086 13.8693 1.58579 13.4942C1.21071 13.1191 1 12.6104 1 12.08C1 11.5496 1.21071 11.0409 1.58579 10.6658C1.96086 10.2907 2.46957 10.08 3 10.08H3.09C3.42099 10.0723 3.742 9.96512 4.0113 9.77251C4.28059 9.5799 4.48572 9.31074 4.6 9C4.73312 8.69838 4.77282 8.36381 4.714 8.03941C4.65519 7.71502 4.50054 7.41568 4.27 7.18L4.21 7.12C4.02405 6.93425 3.87653 6.71368 3.77588 6.47088C3.67523 6.22808 3.62343 5.96783 3.62343 5.705C3.62343 5.44217 3.67523 5.18192 3.77588 4.93912C3.87653 4.69632 4.02405 4.47575 4.21 4.29C4.39575 4.10405 4.61632 3.95653 4.85912 3.85588C5.10192 3.75523 5.36217 3.70343 5.625 3.70343C5.88783 3.70343 6.14808 3.75523 6.39088 3.85588C6.63368 3.95653 6.85425 4.10405 7.04 4.29L7.1 4.35C7.33568 4.58054 7.63502 4.73519 7.95941 4.794C8.28381 4.85282 8.61838 4.81312 8.92 4.68H9C9.29577 4.55324 9.54802 4.34276 9.72569 4.07447C9.90337 3.80618 9.99872 3.49179 10 3.17V3C10 2.46957 10.2107 1.96086 10.5858 1.58579C10.9609 1.21071 11.4696 1 12 1C12.5304 1 13.0391 1.21071 13.4142 1.58579C13.7893 1.96086 14 2.46957 14 3V3.09C14.0013 3.41179 14.0966 3.72618 14.2743 3.99447C14.452 4.26276 14.7042 4.47324 15 4.6C15.3016 4.73312 15.6362 4.77282 15.9606 4.714C16.285 4.65519 16.5843 4.50054 16.82 4.27L16.88 4.21C17.0657 4.02405 17.2863 3.87653 17.5291 3.77588C17.7719 3.67523 18.0322 3.62343 18.295 3.62343C18.5578 3.62343 18.8181 3.67523 19.0609 3.77588C19.3037 3.87653 19.5243 4.02405 19.71 4.21C19.896 4.39575 20.0435 4.61632 20.1441 4.85912C20.2448 5.10192 20.2966 5.36217 20.2966 5.625C20.2966 5.88783 20.2448 6.14808 20.1441 6.39088C20.0435 6.63368 19.896 6.85425 19.71 7.04L19.65 7.1C19.4195 7.33568 19.2648 7.63502 19.206 7.95941C19.1472 8.28381 19.1869 8.61838 19.32 8.92V9C19.4468 9.29577 19.6572 9.54802 19.9255 9.72569C20.1938 9.90337 20.5082 9.99872 20.83 10H21C21.5304 10 22.0391 10.2107 22.4142 10.5858C22.7893 10.9609 23 11.4696 23 12C23 12.5304 22.7893 13.0391 22.4142 13.4142C22.0391 13.7893 21.5304 14 21 14H20.91C20.5882 14.0013 20.2738 14.0966 20.0055 14.2743C19.7372 14.452 19.5268 14.7042 19.4 15Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          <span>Settings</span>
        </button>
      </div>
    </div>
  `;

  content.innerHTML = html;

  // Add event listener for Settings button
  document.getElementById('yugpt-open-settings-btn').addEventListener('click', function() {
    console.log('[Settings Button] Clicked! Current history:', JSON.stringify(navigationHistory));
    showSettingsTabs();
  });
}

// New function to show settings with tabs
async function showSettingsTabs(isNavigatingBack = false) {
  console.log('[showSettingsTabs] Called with isNavigatingBack:', isNavigatingBack, '| Current history:', navigationHistory);

  // Push to navigation history (only if not navigating back)
  if (!isNavigatingBack) {
    const currentScreen = getCurrentScreen();
    if (currentScreen !== 'settings-tabs') {
      pushNavigation('settings-tabs');
    } else {
      console.log('[showSettingsTabs] Already on settings-tabs screen, not pushing to history');
    }
  }

  // Load saved templates from chrome.storage
  const savedTemplates = await loadCustomTemplates();

  // Create settings UI with tabs
  const content = document.getElementById('yugpt-content');
  content.classList.remove('yugpt-chat-active');
  content.classList.remove('yugpt-preset-active');
  content.classList.add('yugpt-settings-active');

  let html = `
    <div class="yugpt-settings-tabs-screen">
      <h3 class="yugpt-settings-title">⚙️ Settings</h3>

      <!-- Tab Navigation -->
      <div class="yugpt-settings-tabs">
        <button class="yugpt-settings-tab yugpt-settings-tab-active" data-tab="notion">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M10 13C10.4295 13.5741 10.9774 14.0491 11.6066 14.3929C12.2357 14.7367 12.9315 14.9411 13.6467 14.9923C14.3618 15.0435 15.0796 14.9403 15.7513 14.6897C16.4231 14.4392 17.0331 14.047 17.54 13.54L20.54 10.54C21.4508 9.59695 21.9548 8.33394 21.9434 7.02296C21.932 5.71198 21.4061 4.45791 20.4791 3.53087C19.5521 2.60383 18.298 2.07799 16.987 2.0666C15.676 2.0552 14.413 2.55918 13.47 3.46997L11.75 5.17997" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
            <path d="M14 11C13.5705 10.4259 13.0226 9.9508 12.3934 9.60704C11.7642 9.26328 11.0685 9.05885 10.3533 9.00767C9.63819 8.95649 8.92037 9.05969 8.24861 9.31023C7.57685 9.56077 6.96689 9.95295 6.45996 10.46L3.45996 13.46C2.54917 14.403 2.04519 15.666 2.05659 16.977C2.06798 18.288 2.59382 19.5421 3.52086 20.4691C4.4479 21.3961 5.70197 21.922 7.01295 21.9334C8.32393 21.9448 9.58694 21.4408 10.53 20.53L12.24 18.82" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          Notion Integration
        </button>
        <button class="yugpt-settings-tab" data-tab="templates">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M14 2H6C5.46957 2 4.96086 2.21071 4.58579 2.58579C4.21071 2.96086 4 3.46957 4 4V20C4 20.5304 4.21071 21.0391 4.58579 21.4142C4.96086 21.7893 5.46957 22 6 22H18C18.5304 22 19.0391 21.7893 19.4142 21.4142C19.7893 21.0391 20 20.5304 20 20V8L14 2Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
            <path d="M14 2V8H20" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
            <path d="M16 13H8" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
            <path d="M16 17H8" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
            <path d="M10 9H9H8" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          Custom Templates
        </button>
      </div>

      <!-- Tab Content -->
      <div class="yugpt-settings-tab-content">
        <!-- Notion Integration Tab -->
        <div class="yugpt-settings-tab-panel yugpt-settings-tab-panel-active" data-panel="notion">
          <h4 class="yugpt-settings-section-title">🔗 Notion Integration</h4>
          <p class="yugpt-settings-section-desc">Automatically save summaries to your Notion workspace</p>

          <!-- Auto-save toggle -->
          <div class="yugpt-notion-setting-item">
            <label class="yugpt-custom-toggle">
              <input type="checkbox" id="yugpt-notion-auto-save">
              <span class="yugpt-toggle-slider"></span>
              <span class="yugpt-toggle-label">Enable Auto-Save to Notion</span>
            </label>
          </div>

          <!-- API Key input -->
          <div class="yugpt-notion-setting-item">
            <label class="yugpt-notion-label">Notion API Key</label>
            <div class="yugpt-notion-input-group">
              <input type="password" id="yugpt-notion-api-key" class="yugpt-notion-input" placeholder="secret_xxxxxxxxxxxxx">
              <button id="yugpt-notion-test-btn" class="yugpt-notion-btn yugpt-notion-btn-secondary">Test Connection</button>
            </div>
            <p class="yugpt-notion-hint">
              1. Get your API key from <a href="https://www.notion.so/my-integrations" target="_blank">Notion Integrations</a><br>
              2. Share a Notion page with your integration (Page menu → Connections → Add integration)<br>
              3. Test connection above, then create or select a database below
            </p>
          </div>

          <!-- Database selector -->
          <div class="yugpt-notion-setting-item">
            <label class="yugpt-notion-label">Notion Database</label>
            <div class="yugpt-notion-input-group">
              <select id="yugpt-notion-database-select" class="yugpt-notion-input" disabled>
                <option value="">Select a database...</option>
              </select>
              <button id="yugpt-notion-refresh-db-btn" class="yugpt-notion-btn yugpt-notion-btn-secondary" disabled>Refresh Databases</button>
            </div>
            <button id="yugpt-notion-create-db-btn" class="yugpt-notion-btn yugpt-notion-btn-primary yugpt-notion-btn-full" disabled>Create New Database</button>
          </div>

          <!-- Connection status -->
          <div id="yugpt-notion-status" class="yugpt-notion-status" style="display:none;"></div>
        </div>

        <!-- Custom Templates Tab -->
        <div class="yugpt-settings-tab-panel" data-panel="templates">
          <h4 class="yugpt-settings-section-title">📝 Custom Templates</h4>
          <p class="yugpt-settings-section-desc">Manage your saved custom prompt templates (Max: ${savedTemplates.length}/5)</p>

          ${savedTemplates.length === 0 ? `
            <div class="yugpt-empty-templates">
              <div class="yugpt-empty-templates-icon">📋</div>
              <p>No custom templates saved yet</p>
              <p class="yugpt-empty-templates-hint">Create one from the preset selector!</p>
            </div>
          ` : `
            <div class="yugpt-templates-list">
              ${savedTemplates.map((template, index) => `
                <div class="yugpt-template-item" data-template-index="${index}">
                  <div class="yugpt-template-info">
                    <div class="yugpt-template-name">${template.name}</div>
                    <div class="yugpt-template-preview">${template.prompt.substring(0, 80)}...</div>
                  </div>
                  <div class="yugpt-template-actions">
                    <button class="yugpt-template-action-btn yugpt-template-edit-btn" data-index="${index}" title="Edit">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                        <path d="M11 4H4C3.46957 4 2.96086 4.21071 2.58579 4.58579C2.21071 4.96086 2 5.46957 2 6V20C2 20.5304 2.21071 21.0391 2.58579 21.4142C2.96086 21.7893 3.46957 22 4 22H18C18.5304 22 19.0391 21.7893 19.4142 21.4142C19.7893 21.0391 20 20.5304 20 20V13" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
                        <path d="M18.5 2.50001C18.8978 2.10219 19.4374 1.87869 20 1.87869C20.5626 1.87869 21.1022 2.10219 21.5 2.50001C21.8978 2.89784 22.1213 3.43741 22.1213 4.00001C22.1213 4.56262 21.8978 5.10219 21.5 5.50001L12 15L8 16L9 12L18.5 2.50001Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
                      </svg>
                    </button>
                    <button class="yugpt-template-action-btn yugpt-template-delete-btn" data-index="${index}" title="Delete">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                        <path d="M3 6H5H21" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
                        <path d="M8 6V4C8 3.46957 8.21071 2.96086 8.58579 2.58579C8.96086 2.21071 9.46957 2 10 2H14C14.5304 2 15.0391 2.21071 15.4142 2.58579C15.7893 2.96086 16 3.46957 16 4V6M19 6V20C19 20.5304 18.7893 21.0391 18.4142 21.4142C18.0391 21.7893 17.5304 22 17 22H7C6.46957 22 5.96086 21.7893 5.58579 21.4142C5.21071 21.0391 5 20.5304 5 20V6H19Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
                      </svg>
                    </button>
                  </div>
                </div>
              `).join('')}
            </div>
          `}
        </div>
      </div>
    </div>
  `;

  content.innerHTML = html;

  // Add event listeners for tabs
  document.querySelectorAll('.yugpt-settings-tab').forEach(tab => {
    tab.addEventListener('click', function() {
      if (this.disabled) return;

      const targetTab = this.getAttribute('data-tab');

      // Update active tab
      document.querySelectorAll('.yugpt-settings-tab').forEach(t => t.classList.remove('yugpt-settings-tab-active'));
      this.classList.add('yugpt-settings-tab-active');

      // Update active panel
      document.querySelectorAll('.yugpt-settings-tab-panel').forEach(p => p.classList.remove('yugpt-settings-tab-panel-active'));
      document.querySelector(`.yugpt-settings-tab-panel[data-panel="${targetTab}"]`).classList.add('yugpt-settings-tab-panel-active');
    });
  });

  // Add event listeners for edit/delete buttons
  document.querySelectorAll('.yugpt-template-edit-btn').forEach(btn => {
    btn.addEventListener('click', function() {
      const index = parseInt(this.getAttribute('data-index'));
      editCustomTemplate(index);
    });
  });

  document.querySelectorAll('.yugpt-template-delete-btn').forEach(btn => {
    btn.addEventListener('click', function() {
      const index = parseInt(this.getAttribute('data-index'));
      deleteCustomTemplate(index);
    });
  });

  // Initialize Notion settings
  await initializeNotionSettings();
}

// Load custom templates from chrome.storage
async function loadCustomTemplates() {
  return new Promise((resolve) => {
    chrome.storage.local.get(['customTemplates'], function(result) {
      resolve(result.customTemplates || []);
    });
  });
}

// Save custom templates to chrome.storage
async function saveCustomTemplates(templates) {
  return new Promise((resolve) => {
    chrome.storage.local.set({ customTemplates: templates }, function() {
      resolve();
    });
  });
}

// Edit custom template
async function editCustomTemplate(index) {
  const templates = await loadCustomTemplates();
  const template = templates[index];

  // Show preset selector with edit mode
  await showPresetSelector();

  // Toggle to custom mode
  const customModeToggle = document.getElementById('yugpt-custom-mode-toggle');
  if (customModeToggle) {
    customModeToggle.checked = true;
    customModeToggle.dispatchEvent(new Event('change'));
  }

  // Fill in the template data
  setTimeout(() => {
    const nameInput = document.getElementById('yugpt-template-name');
    const promptInput = document.getElementById('yugpt-custom-prompt');

    if (nameInput) nameInput.value = template.name;
    if (promptInput) promptInput.value = template.prompt;

    // Store editing index
    if (nameInput) nameInput.setAttribute('data-editing-index', index);
  }, 100);
}

// Delete custom template
async function deleteCustomTemplate(index) {
  if (!confirm('Are you sure you want to delete this template?')) {
    return;
  }

  const templates = await loadCustomTemplates();
  templates.splice(index, 1);
  await saveCustomTemplates(templates);

  // Refresh settings screen
  showSettings();
}

// ====================================================================
// NOTION INTEGRATION SETTINGS
// ====================================================================

async function initializeNotionSettings() {
  // Initialize Notion service
  await window.notionService.initialize();

  // Get saved settings
  const result = await chrome.storage.local.get([
    'notion_api_key',
    'notion_database_id',
    'notion_data_source_id',
    'notion_auto_save'
  ]);

  // Populate fields
  const apiKeyInput = document.getElementById('yugpt-notion-api-key');
  const autoSaveToggle = document.getElementById('yugpt-notion-auto-save');
  const databaseSelect = document.getElementById('yugpt-notion-database-select');
  const testBtn = document.getElementById('yugpt-notion-test-btn');
  const refreshDbBtn = document.getElementById('yugpt-notion-refresh-db-btn');
  const createDbBtn = document.getElementById('yugpt-notion-create-db-btn');

  if (result.notion_api_key) {
    apiKeyInput.value = result.notion_api_key;
  }

  if (result.notion_auto_save !== undefined) {
    autoSaveToggle.checked = result.notion_auto_save;
  } else {
    autoSaveToggle.checked = true; // Default to enabled
  }

  // Event listeners
  autoSaveToggle.addEventListener('change', async function() {
    await chrome.storage.local.set({ notion_auto_save: this.checked });
    showNotionStatus(this.checked ? 'Auto-save enabled' : 'Auto-save disabled', 'success');
  });

  apiKeyInput.addEventListener('input', function() {
    const hasKey = this.value.trim().length > 0;
    testBtn.disabled = !hasKey;
  });

  testBtn.addEventListener('click', async function() {
    await testNotionConnection();
  });

  refreshDbBtn.addEventListener('click', async function() {
    await loadNotionDatabases();
  });

  createDbBtn.addEventListener('click', async function() {
    await createNotionDatabase();
  });

  databaseSelect.addEventListener('change', async function() {
    if (this.value) {
      await saveNotionDatabase(this.value);
    }
  });

  // Enable buttons if API key exists
  if (result.notion_api_key) {
    testBtn.disabled = false;
    refreshDbBtn.disabled = false;
    createDbBtn.disabled = false;
    databaseSelect.disabled = false;

    // If database is already configured, load databases
    if (result.notion_data_source_id) {
      await loadNotionDatabases();
      // Select the saved data source ID in dropdown
      databaseSelect.value = result.notion_data_source_id;
    }
  }
}

async function testNotionConnection() {
  const apiKeyInput = document.getElementById('yugpt-notion-api-key');
  const apiKey = apiKeyInput.value.trim();

  if (!apiKey) {
    showNotionStatus('Please enter an API key', 'error');
    return;
  }

  showNotionStatus('Testing connection...', 'info');

  try {
    const result = await window.notionService.testConnection(apiKey);

    if (result.success) {
      // Save API key
      await chrome.storage.local.set({ notion_api_key: apiKey });
      window.notionService.apiKey = apiKey;

      showNotionStatus(`✓ Connected to ${result.workspace}! Now create or select a database below.`, 'success');

      // Enable database buttons
      document.getElementById('yugpt-notion-refresh-db-btn').disabled = false;
      document.getElementById('yugpt-notion-create-db-btn').disabled = false;
      document.getElementById('yugpt-notion-database-select').disabled = false;
    }
  } catch (error) {
    showNotionStatus(`✗ ${error.message}`, 'error');
  }
}

async function loadNotionDatabases() {
  const databaseSelect = document.getElementById('yugpt-notion-database-select');
  const refreshBtn = document.getElementById('yugpt-notion-refresh-db-btn');

  refreshBtn.disabled = true;
  refreshBtn.textContent = 'Loading...';

  showNotionStatus('Searching for databases...', 'info');

  try {
    const databases = await window.notionService.searchDatabases();

    // Clear existing options except first one
    databaseSelect.innerHTML = '<option value="">Select a database...</option>';

    if (databases.length === 0) {
      // No databases found - user needs to create one
      showNotionStatus('No databases found. Click "Create New Database" to get started.', 'info');
    } else {
      databases.forEach(db => {
        const option = document.createElement('option');
        option.value = db.id;
        const title = db.title?.[0]?.plain_text || 'Untitled Database';
        option.textContent = title;
        databaseSelect.appendChild(option);
      });

      showNotionStatus(`✓ Found ${databases.length} database(s)`, 'success');

      // Select current database if set
      const result = await chrome.storage.local.get('notion_data_source_id');
      if (result.notion_data_source_id) {
        databaseSelect.value = result.notion_data_source_id;
      }
    }
  } catch (error) {
    showNotionStatus(`✗ Failed to load databases: ${error.message}`, 'error');
  } finally {
    refreshBtn.disabled = false;
    refreshBtn.textContent = 'Refresh Databases';
  }
}

async function createNotionDatabase() {
  const createBtn = document.getElementById('yugpt-notion-create-db-btn');

  // Ask for database name
  const databaseName = await showDatabaseNamePrompt();

  if (!databaseName) {
    // User cancelled
    return;
  }

  createBtn.disabled = true;
  createBtn.textContent = 'Creating...';

  showNotionStatus('Creating database with properties...', 'info');

  try {
    const result = await window.notionService.createDatabase(null, databaseName);

    console.log('[Notion] Database created:', result);

    // Save database configuration
    await chrome.storage.local.set({
      notion_database_id: result.databaseId,
      notion_data_source_id: result.dataSourceId
    });

    window.notionService.databaseId = result.databaseId;
    window.notionService.dataSourceId = result.dataSourceId;

    showNotionStatus(`✓ Created "${result.title}" with all properties!`, 'success');

    // Manually add the new database to the dropdown immediately
    const databaseSelect = document.getElementById('yugpt-notion-database-select');

    // Clear the "Select a database..." placeholder if it's the only option
    if (databaseSelect.options.length === 1 && databaseSelect.options[0].value === "") {
      databaseSelect.innerHTML = '';
    }

    // Add the new database option
    const option = document.createElement('option');
    option.value = result.dataSourceId;
    option.textContent = result.title;
    databaseSelect.appendChild(option);

    // Select the newly created database
    databaseSelect.value = result.dataSourceId;

    // Enable auto-save by default for new database
    const autoSaveToggle = document.getElementById('yugpt-notion-auto-save');
    if (autoSaveToggle) {
      autoSaveToggle.checked = true;
      await chrome.storage.local.set({ notion_auto_save: true });
    }
  } catch (error) {
    showNotionStatus(`✗ Failed to create database: ${error.message}`, 'error');
  } finally {
    createBtn.disabled = false;
    createBtn.textContent = 'Create New Database';
  }
}

function showDatabaseNamePrompt() {
  return new Promise((resolve) => {
    // Create modal overlay
    const overlay = document.createElement('div');
    overlay.className = 'yugpt-modal-overlay';
    overlay.id = 'yugpt-database-name-modal';

    overlay.innerHTML = `
      <div class="yugpt-modal">
        <div class="yugpt-modal-header">
          <h3 class="yugpt-modal-title">📝 Create Notion Database</h3>
        </div>
        <div class="yugpt-modal-body">
          <p class="yugpt-modal-text">
            Enter a name for your new database:
          </p>
          <input type="text" id="yugpt-database-name-input" class="yugpt-notion-input" placeholder="e.g., YT Video Summaries" value="YT Video Summaries" style="width: 100%; margin-top: 12px;">
        </div>
        <div class="yugpt-modal-footer">
          <button class="yugpt-modal-btn yugpt-modal-btn-tertiary" data-action="cancel">
            Cancel
          </button>
          <button class="yugpt-modal-btn yugpt-modal-btn-primary" data-action="create">
            Create Database
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);

    // Show modal with animation
    setTimeout(() => {
      overlay.classList.add('yugpt-modal-show');
      // Focus input field
      const input = document.getElementById('yugpt-database-name-input');
      input.focus();
      input.select();
    }, 10);

    // Handle Enter key in input
    const input = document.getElementById('yugpt-database-name-input');
    input.addEventListener('keypress', function(e) {
      if (e.key === 'Enter') {
        const name = this.value.trim();
        closeModal(overlay);
        resolve(name || 'YT Video Summaries');
      }
    });

    // Add event listeners to buttons
    overlay.querySelectorAll('[data-action]').forEach(btn => {
      btn.addEventListener('click', function() {
        const action = this.getAttribute('data-action');
        closeModal(overlay);

        if (action === 'create') {
          const input = document.getElementById('yugpt-database-name-input');
          const name = input.value.trim();
          resolve(name || 'YT Video Summaries');
        } else {
          resolve(null); // Cancelled
        }
      });
    });

    // Close on overlay click
    overlay.addEventListener('click', function(e) {
      if (e.target === overlay) {
        closeModal(overlay);
        resolve(null);
      }
    });
  });
}

async function saveNotionDatabase(dataSourceId) {
  showNotionStatus('Configuring database...', 'info');

  try {
    // Get data source schema to verify it exists
    const schema = await window.notionService.getDataSourceSchema(dataSourceId);

    // Extract database ID from parent (data sources have a parent database)
    const databaseId = schema.parent?.database_id || dataSourceId;

    console.log('[Notion] Selected data source:', dataSourceId);
    console.log('[Notion] Parent database:', databaseId);

    // Save configuration
    await chrome.storage.local.set({
      notion_database_id: databaseId,
      notion_data_source_id: dataSourceId
    });

    window.notionService.databaseId = databaseId;
    window.notionService.dataSourceId = dataSourceId;

    const title = schema.title?.[0]?.plain_text || 'Selected Database';
    showNotionStatus(`✓ Connected to "${title}"!`, 'success');
  } catch (error) {
    showNotionStatus(`✗ Failed to save database: ${error.message}`, 'error');
  }
}

function showNotionStatus(message, type = 'info') {
  const statusDiv = document.getElementById('yugpt-notion-status');
  statusDiv.style.display = 'block';
  statusDiv.textContent = message;

  // Remove all type classes
  statusDiv.classList.remove('yugpt-notion-status-info', 'yugpt-notion-status-success', 'yugpt-notion-status-error');

  // Add appropriate class
  statusDiv.classList.add(`yugpt-notion-status-${type}`);

  // Auto-hide success messages after 3 seconds
  if (type === 'success') {
    setTimeout(() => {
      statusDiv.style.display = 'none';
    }, 3000);
  }
}

// ====================================================================
// SNACKBAR & MODAL UTILITIES
// ====================================================================

function showSnackbar(message, type = 'info') {
  // Remove existing snackbar if any
  let snackbar = document.getElementById('yugpt-snackbar');
  if (snackbar) {
    snackbar.remove();
  }

  // Create new snackbar
  snackbar = document.createElement('div');
  snackbar.id = 'yugpt-snackbar';
  snackbar.className = `yugpt-snackbar yugpt-snackbar-${type}`;

  // Add icon
  let icon = '';
  if (type === 'success') {
    icon = '<svg class="yugpt-snackbar-icon" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M9 12L11 14L15 10M21 12C21 16.9706 16.9706 21 12 21C7.02944 21 3 16.9706 3 12C3 7.02944 7.02944 3 12 3C16.9706 3 21 7.02944 21 12Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  } else if (type === 'error') {
    icon = '<svg class="yugpt-snackbar-icon" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M12 8V12M12 16H12.01M21 12C21 16.9706 16.9706 21 12 21C7.02944 21 3 16.9706 3 12C3 7.02944 7.02944 3 12 3C16.9706 3 21 7.02944 21 12Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  } else {
    icon = '<svg class="yugpt-snackbar-icon" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M13 16H12V12H11M12 8H12.01M21 12C21 16.9706 16.9706 21 12 21C7.02944 21 3 16.9706 3 12C3 7.02944 7.02944 3 12 3C16.9706 3 21 7.02944 21 12Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  }

  snackbar.innerHTML = icon + '<span>' + message + '</span>';
  document.body.appendChild(snackbar);

  // Show snackbar
  setTimeout(() => {
    snackbar.classList.add('yugpt-snackbar-show');
  }, 100);

  // Auto-hide after 3 seconds
  setTimeout(() => {
    snackbar.classList.remove('yugpt-snackbar-show');
    setTimeout(() => {
      snackbar.remove();
    }, 300);
  }, 3000);
}

function showNotionSaveModal(videoId, videoTitle) {
  return new Promise((resolve) => {
    // Create modal overlay
    const overlay = document.createElement('div');
    overlay.className = 'yugpt-modal-overlay';
    overlay.id = 'yugpt-notion-save-modal';

    overlay.innerHTML = `
      <div class="yugpt-modal">
        <div class="yugpt-modal-header">
          <h3 class="yugpt-modal-title">📝 Save to Notion</h3>
        </div>
        <div class="yugpt-modal-body">
          <p class="yugpt-modal-text">
            <strong>${videoTitle}</strong> was previously saved to Notion.
          </p>
          <p class="yugpt-modal-text">
            What would you like to do?
          </p>
        </div>
        <div class="yugpt-modal-footer">
          <button class="yugpt-modal-btn yugpt-modal-btn-tertiary" data-action="cancel">
            Cancel
          </button>
          <button class="yugpt-modal-btn yugpt-modal-btn-secondary" data-action="new">
            Save as New
          </button>
          <button class="yugpt-modal-btn yugpt-modal-btn-primary" data-action="update">
            Update Existing
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);

    // Show modal with animation
    setTimeout(() => {
      overlay.classList.add('yugpt-modal-show');
    }, 10);

    // Add event listeners
    overlay.querySelectorAll('[data-action]').forEach(btn => {
      btn.addEventListener('click', function() {
        const action = this.getAttribute('data-action');
        closeModal(overlay);
        resolve(action);
      });
    });

    // Close on overlay click
    overlay.addEventListener('click', function(e) {
      if (e.target === overlay) {
        closeModal(overlay);
        resolve('cancel');
      }
    });
  });
}

function closeModal(overlay) {
  overlay.classList.remove('yugpt-modal-show');
  setTimeout(() => {
    overlay.remove();
  }, 200);
}

// ====================================================================
// NOTION AUTO-SAVE LOGIC
// ====================================================================

async function autoSaveToNotion(videoData, summaryContent, presetName) {
  try {
    // Initialize Notion service
    const config = await window.notionService.initialize();

    // Check if Notion is configured
    if (!config.isConfigured) {
      console.log('[Notion] Not configured, skipping auto-save');
      return;
    }

    // Check if auto-save is enabled
    if (!config.autoSave) {
      console.log('[Notion] Auto-save is disabled');
      return;
    }

    // Check if this video was already saved
    const videoId = videoData.videoId || getCurrentVideoId();
    const existingPageId = await window.notionService.getSavedPageId(videoId);

    if (existingPageId) {
      // Ask user what to do
      const action = await showNotionSaveModal(videoId, videoData.title);

      if (action === 'cancel') {
        return;
      } else if (action === 'update') {
        // Update existing page
        const result = await window.notionService.updatePage(existingPageId, videoData, summaryContent, presetName);
        showSnackbar('✅ Updated in Notion successfully!', 'success');
        console.log('[Notion] ✅ Page updated:', result.pageUrl);
      } else if (action === 'new') {
        // Create new page
        const result = await window.notionService.createPage(videoData, summaryContent, presetName);
        await window.notionService.savePageId(videoId, result.pageId);
        showSnackbar('✅ Saved to Notion successfully!', 'success');
        console.log('[Notion] ✅ Page created:', result.pageUrl);
      }
    } else {
      // First time save - create new page
      const result = await window.notionService.createPage(videoData, summaryContent, presetName);
      await window.notionService.savePageId(videoId, result.pageId);
      showSnackbar('✅ Saved to Notion successfully!', 'success');
      console.log('[Notion] ✅ Page created:', result.pageUrl);
    }
  } catch (error) {
    console.error('[Notion] Auto-save failed:', error);
    showSnackbar(`Failed to save to Notion: ${error.message}`, 'error');
  }
}

// Call this function after summary generation completes
// Example: await autoSaveToNotion(videoData, summaryContent, presetName);

// ====================================================================
// TRANSCRIPT FETCHING WITH 4-TIER FALLBACK
// ====================================================================

/**
 * Get transcript using 4-tier fallback approach:
 * 1. Backend Python API (youtube-transcript-api) - FASTEST
 * 2. Backend Node.js libraries (youtube-transcript / youtubei.js)
 * 3. Backend Whisper AI (for videos without subtitles) - SLOW
 * 4. Frontend DOM extraction (current method) - FINAL FALLBACK
 */
async function getTranscriptWithFallback(videoId) {
  console.log('\n' + '═'.repeat(60));
  console.log('🎬 [FRONTEND] Starting transcript fetch for:', videoId);
  console.log('═'.repeat(60));

  try {
    // ============================================================
    // TIER 1-3: Try backend API (includes Python, Node.js, Whisper)
    // ============================================================
    console.log('[FRONTEND] 🔵 Tier 1-3: Trying backend API methods...');
    console.log('[FRONTEND] (Backend will try: Python API → Node.js → Whisper AI)');

    try {
      const backendResponse = await window.apiService.getTranscript(videoId);

      console.log('[FRONTEND] ✅ SUCCESS! Transcript retrieved from backend');
      console.log(`[FRONTEND] 📊 Method used: ${backendResponse.method || 'backend'}`);
      console.log(`[FRONTEND] 📝 Segments: ${backendResponse.transcript?.length || 0}`);
      console.log('═'.repeat(60) + '\n');

      // Store the method used for later reference
      lastTranscriptMethod = backendResponse.method || 'backend';
      return backendResponse;
    } catch (backendError) {
      console.log('[FRONTEND] ❌ Backend API failed:', backendError.message);

      // Log detailed error information from backend (includes Tier 3 failure details)
      if (backendError.details) {
        console.log('[FRONTEND] 🔍 ERROR DETAILS:', backendError.details);
      }
      if (backendError.type) {
        console.log('[FRONTEND] 📋 Error type:', backendError.type);
      }

      // Check if backend explicitly said to try DOM extraction
      if (backendError.message.includes('DOM extraction') ||
          backendError.message.includes('No transcript available via backend')) {
        console.log('[FRONTEND] 📱 Backend suggests trying DOM extraction...');
      } else {
        // Unexpected error - still try DOM as fallback
        console.log('[FRONTEND] ⚠️  Unexpected backend error, will try DOM fallback anyway');
      }
    }

    // ============================================================
    // TIER 4: Frontend DOM extraction (FINAL FALLBACK)
    // ============================================================
    console.log('\n[FRONTEND] 🟡 Tier 4 (FINAL FALLBACK): Trying DOM extraction...');
    console.log('[FRONTEND] ⚠️  Note: This method may be slower and less reliable');

    const domTranscript = await extractYouTubeTranscript();

    console.log('[FRONTEND] ✅ SUCCESS! Transcript extracted from DOM');
    console.log(`[FRONTEND] 📊 Method used: dom-extraction (frontend fallback)`);
    console.log(`[FRONTEND] 📝 Segments: ${domTranscript.transcript?.length || 0}`);
    console.log('═'.repeat(60) + '\n');

    // Add method identifier and store for later reference
    domTranscript.method = 'dom-extraction';
    lastTranscriptMethod = 'dom-extraction';
    return domTranscript;

  } catch (domError) {
    console.log('\n' + '❌'.repeat(60));
    console.log('[FRONTEND] 💥 ALL METHODS FAILED (Backend + DOM)');
    console.log('[FRONTEND] Error:', domError.message);
    console.log('❌'.repeat(60) + '\n');
    throw domError;
  }
}

// Extract transcript from YouTube's native transcript panel
async function extractYouTubeTranscript() {
  try {
    // Quick check: Look for transcript button first (if not found, likely no captions)
    const transcriptButtonExists = Array.from(document.querySelectorAll('button')).some(button => {
      const text = button.textContent?.toLowerCase() || '';
      const label = button.getAttribute('aria-label')?.toLowerCase() || '';
      return text.includes('transcript') || label.includes('transcript');
    });

    // Also check in engagement panels
    const transcriptPanelExists = Array.from(document.querySelectorAll('ytd-engagement-panel-title-header-renderer')).some(panel => {
      return panel.textContent?.toLowerCase().includes('transcript');
    });

    if (!transcriptButtonExists && !transcriptPanelExists) {
      console.log('No transcript button or panel found - video likely has no captions');
      throw new Error('No transcript available. Video may not have captions.');
    }

    // Step 1: Open the transcript panel
    const panelOpened = await openTranscriptPanel();

    if (!panelOpened) {
      throw new Error('Could not open transcript panel. Video may not have captions.');
    }

    // Step 2: Wait for transcript segments to appear (with faster retry logic)
    let segments = [];
    let attempts = 0;
    const maxAttempts = 6; // Try for 1.8 seconds total (6 * 300ms) - reduced from 5 seconds

    while (attempts < maxAttempts) {
      await new Promise(resolve => setTimeout(resolve, 300)); // Reduced from 500ms
      segments = document.querySelectorAll('ytd-transcript-segment-renderer');

      console.log(`Attempt ${attempts + 1}: Found ${segments.length} segments`);

      if (segments.length > 0) {
        break;
      }
      attempts++;
    }

    if (segments.length === 0) {
      throw new Error('No transcript segments found. The video may not have captions available.');
    }

    // Step 3: Extract transcript data
    const transcriptData = [];
    let lastTimestamp = '0:00';

    segments.forEach(segment => {
      const timeElement = segment.querySelector('.segment-timestamp');
      const textElement = segment.querySelector('.segment-text');

      if (timeElement && textElement) {
        const timestamp = timeElement.textContent.trim();
        const text = textElement.textContent.trim();

        lastTimestamp = timestamp;
        transcriptData.push({
          timestamp: timestamp,
          text: text
        });
      }
    });

    console.log(`Successfully extracted ${transcriptData.length} transcript segments`);

    return {
      videoId: getCurrentVideoId(),
      transcript: transcriptData,
      duration: lastTimestamp
    };
  } catch (error) {
    console.error('Transcript extraction error:', error);
    throw error;
  }
}

// Open YouTube's transcript panel
async function openTranscriptPanel() {
  try {
    // Check if transcript panel is already open
    const panel = document.querySelector('ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-searchable-transcript"]');

    if (panel && panel.getAttribute('visibility') === 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED') {
      console.log('Transcript panel already open');
      return true;
    }

    // Method 1: Look for "Show transcript" button (most common location)
    console.log('Method 1: Looking for transcript button...');
    const allButtons = document.querySelectorAll('button');

    for (const button of allButtons) {
      const buttonText = button.textContent?.toLowerCase() || '';
      const ariaLabel = button.getAttribute('aria-label')?.toLowerCase() || '';

      if (buttonText.includes('transcript') || buttonText.includes('show transcript') ||
          ariaLabel.includes('transcript') || ariaLabel.includes('show transcript')) {
        console.log('Found transcript button via method 1, clicking...');
        button.click();
        await new Promise(resolve => setTimeout(resolve, 800)); // Reduced from 1500ms
        return true;
      }
    }

    // Method 2: Try the three-dot menu (only if needed)
    console.log('Method 2: Trying three-dot menu...');
    const moreActionsButtons = document.querySelectorAll('button[aria-label*="More"], button[aria-label*="more"]');

    for (const moreButton of moreActionsButtons) {
      const label = moreButton.getAttribute('aria-label')?.toLowerCase() || '';
      if (label.includes('more') || label.includes('actions')) {
        console.log('Found more actions button, clicking...');
        moreButton.click();
        await new Promise(resolve => setTimeout(resolve, 400)); // Reduced from 800ms

        // Look for transcript in the menu
        const menuItems = document.querySelectorAll('ytd-menu-service-item-renderer, tp-yt-paper-item, [role="menuitem"]');

        let transcriptFound = false;
        for (const item of menuItems) {
          const itemText = item.textContent?.toLowerCase() || '';
          if (itemText.includes('transcript') || itemText.includes('show transcript')) {
            console.log('Found transcript in menu, clicking...');
            item.click();
            await new Promise(resolve => setTimeout(resolve, 800)); // Reduced from 1500ms
            transcriptFound = true;
            break;
          }
        }

        if (transcriptFound) {
          return true;
        }

        // Transcript not found in menu - close and fail fast
        console.log('No transcript option in menu');
        moreButton.click();
        await new Promise(resolve => setTimeout(resolve, 200)); // Reduced from 300ms
        break; // Exit the loop early
      }
    }

    // Method 3: Try engagement panels directly (quick check)
    console.log('Method 3: Looking for engagement panel...');
    const panels = document.querySelectorAll('ytd-engagement-panel-title-header-renderer');

    for (const panelHeader of panels) {
      const headerText = panelHeader.textContent?.toLowerCase() || '';
      if (headerText.includes('transcript')) {
        console.log('Found transcript panel header, clicking...');
        panelHeader.click();
        await new Promise(resolve => setTimeout(resolve, 800)); // Reduced from 1500ms
        return true;
      }
    }

    console.error('Could not find transcript button using any method');
    return false;
  } catch (error) {
    console.error('Error opening transcript panel:', error);
    return false;
  }
}

// Show transcript
async function showTranscript() {
  currentVideoId = getCurrentVideoId();
  if (!currentVideoId) {
    showError('Unable to detect video ID');
    return;
  }

  document.getElementById('yugpt-content').style.display = 'none';
  document.getElementById('yugpt-loading').style.display = 'flex';
  document.querySelector('.yugpt-loading-text').textContent = 'Fetching transcript...';
  document.querySelector('.yugpt-loading-subtext').textContent = 'Please wait';

  try {
    // Use 4-tier fallback: Backend API (Python → Node → Whisper) → DOM
    const transcriptData = await getTranscriptWithFallback(currentVideoId);

    // DEBUG: Log transcript content
    console.log('[Content] 📄 TRANSCRIPT DATA (Generate Transcript):');
    console.log('[Content] Number of segments:', transcriptData.transcript.length);
    console.log('[Content] Method used:', transcriptData.method);
    console.log('[Content] First 5 segments:');
    transcriptData.transcript.slice(0, 5).forEach((seg, i) => {
      console.log(`  ${i + 1}. [${seg.timestamp}] ${seg.text}`);
    });
    console.log('[Content] ═'.repeat(50));

    displayTranscript(transcriptData);
  } catch (error) {
    console.error('Transcript error:', error);
    if (error.message.includes('No transcript') || error.message.includes('captions')) {
      showError('⚠️ No transcript available for this video. The video must have captions enabled.', 'warning');
    } else {
      showError('Failed to fetch transcript: ' + error.message);
    }
  }
}

// Restore original summary header structure
function restoreSummaryHeader() {
  const summaryHeader = document.querySelector('.yugpt-summary-header');
  if (!summaryHeader) return;

  summaryHeader.innerHTML = `
    <h3 class="yugpt-summary-title">Video Summary</h3>
    <div class="yugpt-summary-actions" id="yugpt-summary-actions">
      <button class="yugpt-icon-btn" id="yugpt-toggle-timestamp" data-tooltip="Toggle Timestamps">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M12 6V12L16 14" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </button>
      <button class="yugpt-icon-btn" id="yugpt-download-summary" data-tooltip="Download as Text">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M21 15V19C21 19.5304 20.7893 20.0391 20.4142 20.4142C20.0391 20.7893 19.5304 21 19 21H5C4.46957 21 3.96086 20.7893 3.58579 20.4142C3.21071 20.0391 3 19.5304 3 19V15" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M7 10L12 15L17 10" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M12 15V3" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </button>
      <button class="yugpt-icon-btn" id="yugpt-copy-summary" data-tooltip="Copy Summary">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <rect x="9" y="9" width="13" height="13" rx="2" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M5 15H4C3.46957 15 2.96086 14.7893 2.58579 14.4142C2.21071 14.0391 2 13.5304 2 13V4C2 3.46957 2.21071 2.96086 2.58579 2.58579C2.96086 2.21071 3.46957 2 4 2H13C13.5304 2 14.0391 2.21071 14.4142 2.58579C14.7893 2.96086 15 3.46957 15 4V5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </button>
      <button class="yugpt-icon-btn" id="yugpt-regenerate-summary" data-tooltip="Regenerate Summary">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M21.5 2V8M21.5 8H15.5M21.5 8L18.5 5C17.0482 3.54822 15.1347 2.71122 13.1096 2.64092C11.0845 2.57062 9.12031 3.27119 7.58668 4.60634C6.05306 5.9415 5.05852 7.82325 4.79134 9.87439C4.52415 11.9255 5.00247 14.0074 6.14042 15.7083C7.27838 17.4091 9.00098 18.6104 11 19.0833C12.9991 19.5562 15.0977 19.2688 16.8933 18.275C18.6888 17.2813 20.0564 15.6529 20.7403 13.7143C21.4241 11.7757 21.3753 9.66344 20.6032 7.75957" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </button>
      <div class="yugpt-translate-container">
        <button class="yugpt-icon-btn yugpt-translate-icon-btn" id="yugpt-translate-btn" data-tooltip="Translate Summary">
          <span class="yugpt-translate-icon-text">A</span>
          <span class="yugpt-translate-icon-char">文</span>
        </button>
        <div class="yugpt-translate-dropdown" id="yugpt-translate-dropdown" style="display: none;">
          <div class="yugpt-translate-header">🌐 Translate to:</div>
          <button class="yugpt-translate-option" data-lang="English">🇬🇧 English</button>
          <button class="yugpt-translate-option" data-lang="Hindi">🇮🇳 Hindi (हिंदी)</button>
          <button class="yugpt-translate-option" data-lang="Spanish">🇪🇸 Spanish (Español)</button>
          <button class="yugpt-translate-option" data-lang="French">🇫🇷 French (Français)</button>
          <button class="yugpt-translate-option" data-lang="German">🇩🇪 German (Deutsch)</button>
          <button class="yugpt-translate-option" data-lang="Portuguese">🇵🇹 Portuguese (Português)</button>
          <button class="yugpt-translate-option" data-lang="Japanese">🇯🇵 Japanese (日本語)</button>
          <button class="yugpt-translate-option" data-lang="Korean">🇰🇷 Korean (한국어)</button>
          <button class="yugpt-translate-option" data-lang="Chinese">🇨🇳 Chinese (简体中文)</button>
          <button class="yugpt-translate-option" data-lang="Arabic">🇸🇦 Arabic (العربية)</button>
          <button class="yugpt-translate-option" data-lang="Russian">🇷🇺 Russian (Русский)</button>
        </div>
      </div>
    </div>
  `;

  // Note: Event listeners will be attached after summary completes streaming
  // We don't attach them here because the summary isn't visible yet
}

// Display transcript
function displayTranscript(data) {
  document.getElementById('yugpt-loading').style.display = 'none';
  document.getElementById('yugpt-summary').style.display = 'block';

  // Push to navigation history
  const currentScreen = getCurrentScreen();
  if (currentScreen !== 'summary') {
    pushNavigation('summary');
  }

  // Update header with back button
  const summaryHeader = document.querySelector('.yugpt-summary-header');
  summaryHeader.innerHTML = `
    <div style="display: flex; align-items: center; gap: 8px; flex: 1;">
      <button class="yugpt-icon-btn" id="yugpt-transcript-back-header" title="Back">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M19 12H5M5 12L12 19M5 12L12 5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </button>
      <h3 class="yugpt-summary-title" style="margin: 0;">Video Transcript</h3>
    </div>
    <div class="yugpt-summary-actions">
      <button class="yugpt-icon-btn" id="yugpt-download-transcript" title="Export">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M21 15V19C21 19.5304 20.7893 20.0391 20.4142 20.4142C20.0391 20.7893 19.5304 21 19 21H5C4.46957 21 3.96086 20.7893 3.58579 20.4142C3.21071 20.0391 3 19.5304 3 19V15" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M7 10L12 15L17 10" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M12 15V3" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </button>
      <button class="yugpt-icon-btn" id="yugpt-copy-transcript" title="Copy">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <rect x="9" y="9" width="13" height="13" rx="2" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M5 15H4C3.46957 15 2.96086 14.7893 2.58579 14.4142C2.21071 14.0391 2 13.5304 2 13V4C2 3.46957 2.21071 2.96086 2.58579 2.58579C2.96086 2.21071 3.46957 2 4 2H13C13.5304 2 14.0391 2.21071 14.4142 2.58579C14.7893 2.96086 15 3.46957 15 4V5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </button>
    </div>
  `;

  let html = '<div class="yugpt-transcript-container">';
  data.transcript.forEach(item => {
    html += `
      <div class="yugpt-transcript-item">
        <button class="yugpt-timestamp-btn">${item.timestamp}</button>
        <p class="yugpt-transcript-text">${item.text}</p>
      </div>
    `;
  });
  html += '</div>';

  document.getElementById('yugpt-summary-content').innerHTML = html;

  // Back button in header
  document.getElementById('yugpt-transcript-back-header').addEventListener('click', navigateBack);

  // Download transcript button
  document.getElementById('yugpt-download-transcript').addEventListener('click', downloadTranscriptAsText);

  // Copy transcript button
  document.getElementById('yugpt-copy-transcript').addEventListener('click', copyTranscriptToClipboard);

  // Timestamp click handlers
  document.querySelectorAll('.yugpt-timestamp-btn').forEach(btn => {
    btn.addEventListener('click', function() {
      const timestamp = this.textContent;
      seekToTimestamp(timestamp);
    });
  });
}

// Seek video to timestamp
function seekToTimestamp(timestamp) {
  console.log('[Timestamp] Seeking to timestamp:', timestamp);

  // Parse timestamp to seconds
  const parts = timestamp.split(':').map(Number);
  let seconds = 0;

  if (parts.length === 3) {
    seconds = parts[0] * 3600 + parts[1] * 60 + parts[2];
  } else if (parts.length === 2) {
    seconds = parts[0] * 60 + parts[1];
  }

  console.log('[Timestamp] Calculated seconds:', seconds);

  // Try to seek the video player directly on the page
  const video = document.querySelector('video');
  if (video) {
    video.currentTime = seconds;
    video.play();
    console.log('[Timestamp] ✅ Video seeked to', seconds, 'seconds');
  } else {
    console.log('[Timestamp] ⚠️ Video element not found, trying URL method');

    // Fallback: Update URL with timestamp parameter
    const urlParams = new URLSearchParams(window.location.search);
    const videoId = urlParams.get('v');

    if (videoId) {
      const timestampUrl = `https://www.youtube.com/watch?v=${videoId}&t=${seconds}s`;
      window.location.href = timestampUrl;
      console.log('[Timestamp] ✅ Navigating to:', timestampUrl);
    }
  }
}

// Make seekToTimestamp globally accessible for inline onclick handlers
window.seekToTimestamp = seekToTimestamp;

// Toggle sidebar content (minimize/expand)
function toggleSidebarContent() {
  // Get fresh references to elements
  const container = document.querySelector('#yugpt-sidebar .yugpt-container');
  const chevronDown = document.querySelector('#yugpt-sidebar .yugpt-chevron-down');
  const chevronRight = document.querySelector('#yugpt-sidebar .yugpt-chevron-right');

  if (!container) {
    console.error('[YT Video Summarizer] Container not found for toggle');
    return;
  }

  const isExpanded = container.classList.contains('yugpt-collapsed');

  if (isExpanded) {
    // Expand
    container.classList.remove('yugpt-collapsed');
    if (chevronDown) chevronDown.style.display = 'block';
    if (chevronRight) chevronRight.style.display = 'none';
  } else {
    // Collapse
    container.classList.add('yugpt-collapsed');
    if (chevronDown) chevronDown.style.display = 'none';
    if (chevronRight) chevronRight.style.display = 'block';
  }
}

// Start summarization with streaming
async function startSummarization(presetId, customPrompt = null) {
  // Restore original summary header structure (in case transcript modified it)
  restoreSummaryHeader();

  // Reset translation state for new summary
  originalSummary = '';
  translatedSummary = null;
  currentLanguage = 'original';
  isTranslating = false;

  // Clean up translate dropdown
  const translateDropdown = document.getElementById('yugpt-translate-dropdown');
  if (translateDropdown) {
    translateDropdown.style.display = 'none';
    const backBtn = translateDropdown.querySelector('[data-lang="original"]');
    if (backBtn) {
      backBtn.remove();
    }
  }

  // Show loading state
  document.getElementById('yugpt-content').style.display = 'none';
  document.getElementById('yugpt-loading').style.display = 'flex';
  document.querySelector('.yugpt-loading-text').textContent = 'Extracting transcript...';
  document.querySelector('.yugpt-loading-subtext').textContent = 'Please wait';

  try {
    // Step 1: Use cached transcript if available, otherwise fetch
    let transcriptData;
    if (cachedTranscriptData) {
      console.log('[Content] Using cached transcript data');
      transcriptData = cachedTranscriptData;
      cachedTranscriptData = null; // Clear cache after use
    } else {
      // Use 4-tier fallback to get transcript: Backend API (Python → Node → Whisper) → DOM
      transcriptData = await getTranscriptWithFallback(getCurrentVideoId());
    }

    // Step 2: Convert transcript to fullText format for API
    const fullText = transcriptData.transcript
      .map(segment => `[${segment.timestamp}] ${segment.text}`)
      .join('\n');

    // ============================================================
    // DETECT LANGUAGE for streaming behavior
    // ============================================================
    // Check if backend already provided language info (groq-whisper does this)
    let detectedLanguage = transcriptData.language || null;

    // If no language info, detect from transcript text
    if (!detectedLanguage) {
      const textOnly = fullText.replace(/\[\d{1,2}:\d{2}(?::\d{2})?\]/g, '').trim();

      // Count non-ASCII characters (indicates non-English)
      const nonAsciiChars = textOnly.match(/[^\x00-\x7F]/g);
      const nonAsciiCount = nonAsciiChars ? nonAsciiChars.length : 0;
      const totalChars = textOnly.length;
      const nonAsciiPercent = (nonAsciiCount / totalChars) * 100;

      // If > 5% non-ASCII characters, likely non-English
      if (nonAsciiPercent > 5) {
        detectedLanguage = 'non-english';
        console.log(`[Content] 🌍 Detected non-English content (${nonAsciiPercent.toFixed(1)}% non-ASCII chars)`);
      } else {
        detectedLanguage = 'en';
        console.log(`[Content] 🌍 Detected English content (${nonAsciiPercent.toFixed(1)}% non-ASCII chars)`);
      }
    } else {
      console.log(`[Content] 🌍 Language from backend: ${detectedLanguage}`);
    }

    // Store detected language for translation filtering
    currentSummaryLanguage = detectedLanguage;

    // ============================================================
    // DEBUG: Log the actual transcript content
    // ============================================================
    console.log('[Content] 📄 RAW TRANSCRIPT DATA:');
    console.log('[Content] Number of segments:', transcriptData.transcript.length);
    console.log('[Content] Full transcript text (with timestamps):');
    console.log(fullText);
    console.log('[Content] ═'.repeat(50));

    // ============================================================
    // VALIDATE TRANSCRIPT - Check if minimal/invalid
    // ============================================================
    console.log('[Content] 🔍 Validating transcript quality...');

    // Remove timestamp markers for accurate text counting
    const textWithoutTimestamps = fullText.replace(/\[\d{1,2}:\d{2}(?::\d{2})?\]/g, '').trim();

    // Count actual words (excluding timestamps)
    const wordCount = textWithoutTimestamps.split(/\s+/).filter(word => word.length > 0).length;
    const charCount = textWithoutTimestamps.length;

    console.log(`[Content] 📊 Transcript stats: ${charCount} chars, ${wordCount} words`);
    console.log(`[Content] Sample text (first 200 chars): ${textWithoutTimestamps.substring(0, 200)}...`);

    // Detect minimal/invalid transcripts
    // Criteria: Very short text that's likely just background music/noise
    const isMinimalTranscript = charCount < 100 || wordCount < 15;

    // Check for gibberish/mixed language transcripts (non-Latin scripts)
    // Count non-Latin characters (Korean, Thai, Arabic, Russian, etc.)
    const nonLatinChars = textWithoutTimestamps.match(/[^\u0000-\u024F\u1E00-\u1EFF\s\d\.,!?;:'"\-()]/g);
    const nonLatinCount = nonLatinChars ? nonLatinChars.length : 0;
    const nonLatinPercentage = (nonLatinCount / charCount) * 100;

    // Also check for very fragmented text (many single-word lines)
    const lines = fullText.split('\n').filter(line => line.trim());
    const singleWordLines = lines.filter(line => {
      const text = line.replace(/\[\d{1,2}:\d{2}(?::\d{2})?\]/g, '').trim();
      return text.split(/\s+/).length <= 2 && text.length > 0;
    }).length;
    const fragmentationRatio = singleWordLines / lines.length;

    // DISABLED: Gibberish detection was too aggressive and blocked valid transcripts
    // Let the AI model handle imperfect transcripts - it's smart enough
    // If summary is poor, user can just try another video
    const isGibberishTranscript = false; // Was: nonLatinPercentage > 20 || fragmentationRatio > 0.7;

    console.log(`[Content] 🔍 Quality checks:`);
    console.log(`[Content]    - Non-Latin chars: ${nonLatinCount} (${nonLatinPercentage.toFixed(1)}%)`);
    console.log(`[Content]    - Single-word lines: ${singleWordLines}/${lines.length} (${(fragmentationRatio * 100).toFixed(1)}%)`);
    console.log(`[Content]    - Is minimal: ${isMinimalTranscript}`);
    console.log(`[Content]    - Is gibberish: ${isGibberishTranscript}`);

    if (isMinimalTranscript) {
      console.log('[Content] ⚠️  MINIMAL TRANSCRIPT DETECTED');
      console.log(`[Content]    - Characters: ${charCount} (threshold: < 100)`);
      console.log(`[Content]    - Words: ${wordCount} (threshold: < 15)`);
      console.log('[Content]    → Likely a music-only or non-verbal video');

      // Show special message for minimal transcript
      document.getElementById('yugpt-loading').style.display = 'none';
      document.getElementById('yugpt-summary').style.display = 'block';

      // Push to navigation history
      const currentScreen = getCurrentScreen();
      if (currentScreen !== 'summary') {
        pushNavigation('summary');
      }

      // Update header
      const summaryTitle = document.querySelector('.yugpt-summary-title');
      if (summaryTitle) {
        summaryTitle.textContent = 'Video Analysis';
      }

      // Hide action buttons for minimal content
      const actionsContainer = document.getElementById('yugpt-summary-actions');
      if (actionsContainer) {
        actionsContainer.style.display = 'none';
      }

      // Show minimal transcript message (no AI Chat button)
      const summaryContent = document.getElementById('yugpt-summary-content');
      summaryContent.innerHTML = `
        <div class="yugpt-minimal-content">
          <div class="yugpt-minimal-icon">
            🎵
          </div>
          <h3 class="yugpt-minimal-title">Music or Minimal Audio Content</h3>
          <p class="yugpt-minimal-desc">This video appears to contain only background music or minimal spoken content. There isn't enough dialogue to generate a meaningful summary.</p>
          <div class="yugpt-minimal-stats">
            <span>📝 ${wordCount} words detected</span>
            <span>•</span>
            <span>📊 ${charCount} characters</span>
          </div>
          <button class="yugpt-back-btn" id="yugpt-minimal-back">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M19 12H5M5 12L12 19M5 12L12 5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
            Back to Options
          </button>
        </div>
      `;

      // Add back button listener
      document.getElementById('yugpt-minimal-back')?.addEventListener('click', navigateBack);

      return; // Exit early, don't generate summary
    }

    if (isGibberishTranscript) {
      console.log('[Content] ⚠️  GIBBERISH/POOR QUALITY TRANSCRIPT DETECTED');
      console.log(`[Content]    - Non-Latin characters: ${nonLatinPercentage.toFixed(1)}% (threshold: > 5%)`);
      console.log(`[Content]    - Fragmentation ratio: ${(fragmentationRatio * 100).toFixed(1)}% (threshold: > 40%)`);
      console.log('[Content]    → Likely poor Whisper transcription or unsupported language');

      // Show special message for gibberish/poor quality transcript
      document.getElementById('yugpt-loading').style.display = 'none';
      document.getElementById('yugpt-summary').style.display = 'block';

      // Push to navigation history
      const currentScreen = getCurrentScreen();
      if (currentScreen !== 'summary') {
        pushNavigation('summary');
      }

      // Update header
      const summaryTitle = document.querySelector('.yugpt-summary-title');
      if (summaryTitle) {
        summaryTitle.textContent = 'Transcription Issue';
      }

      // Hide action buttons
      const actionsContainer = document.getElementById('yugpt-summary-actions');
      if (actionsContainer) {
        actionsContainer.style.display = 'none';
      }

      // Show gibberish transcript message (no AI Chat button)
      const summaryContent = document.getElementById('yugpt-summary-content');
      summaryContent.innerHTML = `
        <div class="yugpt-minimal-content">
          <div class="yugpt-minimal-icon" style="background: linear-gradient(135deg, #f56565 0%, #e53e3e 100%);">
            ⚠️
          </div>
          <h3 class="yugpt-minimal-title">Unable to Generate Transcript</h3>
          <p class="yugpt-minimal-desc">The audio transcription quality is too poor to generate a meaningful summary. This may happen with non-English audio or videos with unclear speech.</p>
          <div class="yugpt-minimal-stats">
            <span>🌍 Language: Not English</span>
            <span>•</span>
            <span>📊 Quality: Low</span>
          </div>
          <button class="yugpt-back-btn" id="yugpt-gibberish-back">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M19 12H5M5 12L12 19M5 12L12 5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
            Back to Options
          </button>
        </div>
      `;

      // Add back button listener
      document.getElementById('yugpt-gibberish-back')?.addEventListener('click', navigateBack);

      return; // Exit early, don't generate summary
    }

    console.log('[Content] ✅ Transcript validation passed - proceeding with summary generation');

    // Update loading message
    document.querySelector('.yugpt-loading-text').textContent = 'Preparing summary...';
    document.querySelector('.yugpt-loading-subtext').textContent = 'Analyzing transcript...';

    // Get the preset object or create custom preset
    let preset;
    if (customPrompt) {
      // Create custom preset object with user's prompt
      preset = {
        id: 'custom',
        name: '⚡ Custom Prompt',
        description: 'User-defined custom prompt',
        prompt: customPrompt,
        system_message: 'You are a helpful AI assistant that analyzes video transcripts.',
        temperature: 0.7,
        max_tokens: 6000
      };
      // Use 'custom' as presetId for API
      presetId = 'custom';
    } else {
      // Use regular preset
      preset = presets.presets[presetId];
      if (!preset) {
        throw new Error('Invalid preset');
      }
    }

    let fullContent = '';
    let isFirstChunk = true;
    let isShowingProgress = false;
    let progressBar = null;
    let processingCancelled = false;

    // Stream summary from API with chunking support (pass detected language for streaming behavior)
    for await (const chunk of window.apiService.streamSummaryWithChunking(getCurrentVideoId(), presetId, fullText, preset, detectedLanguage)) {
      // Check if processing was cancelled
      if (processingCancelled) {
        console.log('[Content] Processing cancelled by user');
        resetToEmptyState();
        return;
      }
      try {
        console.log('[Content] Processing chunk type:', chunk.type);

        if (chunk.type === 'metadata') {
          console.log('[Content] Metadata received, totalChunks:', chunk.totalChunks);

          // If multiple chunks, show progress bar
          if (chunk.totalChunks > 1) {
            isShowingProgress = true;
            document.getElementById('yugpt-loading').style.display = 'none';
            document.getElementById('yugpt-summary').style.display = 'block';

            // Push to navigation history
            const currentScreen = getCurrentScreen();
            if (currentScreen !== 'summary') {
              pushNavigation('summary');
            }

            // Hide action buttons during progress
            const actionsContainer = document.getElementById('yugpt-summary-actions');
            if (actionsContainer) {
              actionsContainer.style.display = 'none';
            }

            // Show progress UI
            const summaryContent = document.getElementById('yugpt-summary-content');
            summaryContent.innerHTML = `
              <div class="yugpt-progress-container">
                <p style="margin: 0 0 16px 0; color: #6b7280; font-size: 14px;">Breaking transcript into ${chunk.totalChunks} parts for better analysis...</p>
                <div class="yugpt-progress-bar-bg">
                  <div class="yugpt-progress-bar-fill" id="yugpt-progress-fill" style="width: 0%"></div>
                </div>
                <p class="yugpt-progress-text" id="yugpt-progress-text">Starting...</p>
                <button class="yugpt-cancel-btn" id="yugpt-cancel-processing">Cancel</button>
              </div>
            `;

            // Update title and show it
            const titleElement = document.querySelector('.yugpt-summary-title');
            if (titleElement) {
              titleElement.textContent = chunk.preset.name;
              titleElement.style.display = 'block';
            }

            progressBar = document.getElementById('yugpt-progress-fill');

            // Add cancel button event listener
            document.getElementById('yugpt-cancel-processing')?.addEventListener('click', () => {
              processingCancelled = true;
            });
          }
        } else if (chunk.type === 'progress') {
          // Update progress bar
          if (progressBar) {
            const percentage = (chunk.current / chunk.total) * 100;
            progressBar.style.width = `${percentage}%`;
            document.getElementById('yugpt-progress-text').textContent = chunk.message;
          }
        } else if (chunk.type === 'combining_start') {
          // About to stream final output
          console.log('[Content] Starting to stream combined summary');

          // Store data for regeneration
          lastSummaryData = {
            fullText: fullText,
            preset: preset,
            chunkSummaries: chunk.chunkSummaries,
            metadata: chunk.metadata
          };

          // Prepare streaming UI with skeleton loading
          document.getElementById('yugpt-summary-content').innerHTML = `
            <div class="yugpt-streaming-content yugpt-skeleton-loading" id="yugpt-streaming-text">
              <div class="yugpt-skeleton-line" style="width: 90%;"></div>
              <div class="yugpt-skeleton-line" style="width: 95%;"></div>
              <div class="yugpt-skeleton-line" style="width: 85%;"></div>
              <div class="yugpt-skeleton-line" style="width: 92%;"></div>
              <div class="yugpt-skeleton-line" style="width: 88%;"></div>
              <div class="yugpt-skeleton-line" style="width: 93%;"></div>
            </div>
            <div class="yugpt-action-footer">
              <button class="yugpt-back-btn" id="yugpt-summary-back">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <path d="M19 12H5M5 12L12 19M5 12L12 5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
                </svg>
                Back
              </button>
              <span class="yugpt-chat-prompt-text">Ask more? Try</span>
              <button class="yugpt-ai-chat-btn" id="yugpt-ai-chat-btn">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <path d="M21 15C21 15.5304 20.7893 16.0391 20.4142 16.4142C20.0391 16.7893 19.5304 17 19 17H7L3 21V5C3 4.46957 3.21071 3.96086 3.58579 3.58579C3.96086 3.21071 4.46957 3 5 3H19C19.5304 3 20.0391 3.21071 20.4142 3.58579C20.7893 3.96086 21 4.46957 21 5V15Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
                </svg>
                AI Chat
              </button>
            </div>
          `;

          // Attach footer button event listeners immediately after creating them
          // Use setTimeout to ensure DOM is updated
          setTimeout(() => {
            const backBtn = document.getElementById('yugpt-summary-back');
            const aiChatBtn = document.getElementById('yugpt-ai-chat-btn');

            if (backBtn) {
              backBtn.addEventListener('click', navigateBack);
              console.log('[Content] Back button listener attached (combining_start)');
            }

            if (aiChatBtn) {
              aiChatBtn.addEventListener('click', () => openAIChat());
              console.log('[Content] AI Chat button listener attached (combining_start)');
            }
          }, 0);

          isFirstChunk = false;
        } else if (chunk.type === 'content') {
          // If this is first content and we haven't shown progress, prepare UI
          if (isFirstChunk && !isShowingProgress) {
            console.log('[Content] First chunk - preparing UI (single chunk scenario)');

            // Don't show UI until we have content to avoid empty box
            if (!fullContent) {
              // Store the first chunk content
              fullContent += chunk.content;

              // Now show the UI with content
              document.getElementById('yugpt-loading').style.display = 'none';
              document.getElementById('yugpt-summary').style.display = 'block';

              // Push to navigation history
              const currentScreen = getCurrentScreen();
              if (currentScreen !== 'summary') {
                pushNavigation('summary');
              }

              // Hide action buttons initially
              const actionsContainer = document.getElementById('yugpt-summary-actions');
              if (actionsContainer) {
                actionsContainer.style.display = 'none';
              }

              // Store metadata for single-chunk scenario (no chunk summaries)
              const metadata = window.videoUtils.extractVideoMetadata();
              lastSummaryData = {
                fullText: fullText,
                preset: preset,
                chunkSummaries: null, // Single chunk, no combining needed
                metadata: metadata
              };

              const summaryContent = document.getElementById('yugpt-summary-content');
              summaryContent.innerHTML = `
                <div class="yugpt-streaming-content yugpt-skeleton-loading" id="yugpt-streaming-text">
                  <div class="yugpt-skeleton-line" style="width: 90%;"></div>
                  <div class="yugpt-skeleton-line" style="width: 95%;"></div>
                  <div class="yugpt-skeleton-line" style="width: 85%;"></div>
                  <div class="yugpt-skeleton-line" style="width: 92%;"></div>
                  <div class="yugpt-skeleton-line" style="width: 88%;"></div>
                  <div class="yugpt-skeleton-line" style="width: 93%;"></div>
                </div>
                <div class="yugpt-action-footer">
                  <button class="yugpt-back-btn" id="yugpt-summary-back">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                      <path d="M19 12H5M5 12L12 19M5 12L12 5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
                    </svg>
                    Back
                  </button>
                  <span class="yugpt-chat-prompt-text">Ask more? Try</span>
                  <button class="yugpt-ai-chat-btn" id="yugpt-ai-chat-btn">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                      <path d="M21 15C21 15.5304 20.7893 16.0391 20.4142 16.4142C20.0391 16.7893 19.5304 17 19 17H7L3 21V5C3 4.46957 3.21071 3.96086 3.58579 3.58579C3.96086 3.21071 4.46957 3 5 3H19C19.5304 3 20.0391 3.21071 20.4142 3.58579C20.7893 3.96086 21 4.46957 21 5V15Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
                    </svg>
                    AI Chat
                  </button>
                </div>
              `;

              // Attach footer button event listeners immediately after creating them
              // Use setTimeout to ensure DOM is updated
              setTimeout(() => {
                const backBtn = document.getElementById('yugpt-summary-back');
                const aiChatBtn = document.getElementById('yugpt-ai-chat-btn');

                if (backBtn) {
                  backBtn.addEventListener('click', navigateBack);
                  console.log('[Content] Back button listener attached (first content)');
                }

                if (aiChatBtn) {
                  aiChatBtn.addEventListener('click', () => openAIChat());
                  console.log('[Content] AI Chat button listener attached (first content)');
                }
              }, 0);

              // Show title in header
              const titleElement = document.querySelector('.yugpt-summary-title');
              if (titleElement && presets && presets.presets && presets.presets[presetId]) {
                titleElement.textContent = presets.presets[presetId].name;
                titleElement.style.display = 'block';
              }

              isFirstChunk = false;

              // Display the first chunk and remove skeleton
              const streamingText = document.getElementById('yugpt-streaming-text');
              if (streamingText) {
                streamingText.classList.remove('yugpt-skeleton-loading');

                // Light check: Only fallback if truly empty or just "#"
                // Give AI a chance to work with Hindi/non-English transcripts
                const trimmedContent = fullContent.trim();
                if (trimmedContent === '#' || trimmedContent.length === 0) {
                  console.warn('[Content] ⚠️  AI returned empty/invalid response - this should not happen with enhanced prompts');
                  console.log('[Content] Full content received:', fullContent);
                }

                streamingText.innerHTML = formatMarkdown(fullContent);
              }

              continue; // Skip to next chunk (done event) instead of exiting function
            }
          }

          // Stream content (for subsequent chunks)
          const streamingText = document.getElementById('yugpt-streaming-text');
          if (streamingText) {
            // Remove skeleton loading on first content
            if (streamingText.classList.contains('yugpt-skeleton-loading')) {
              streamingText.classList.remove('yugpt-skeleton-loading');
            }

            fullContent += chunk.content;

            // Light monitoring: Log if we get just "#" but don't replace it immediately
            // Let AI finish streaming - enhanced system prompt should handle non-English
            if (fullContent.trim() === '#' && fullContent.length <= 2) {
              console.warn('[Content] ⚠️  AI returned "#" so far, waiting for more content...');
            }

            streamingText.innerHTML = formatMarkdown(fullContent);

            // Auto-scroll to bottom
            streamingText.scrollTop = streamingText.scrollHeight;
          }
        } else if (chunk.type === 'done') {
          console.log('[Content] ✅ Stream complete - finalizing summary');

          // Log if AI returned poor content, but don't replace it
          // Enhanced system prompt should handle non-English transcripts
          const trimmedContent = fullContent.trim();
          if (trimmedContent === '#' || trimmedContent.length < 10) {
            console.error('[Content] ⚠️  AI returned insufficient content even with enhanced prompts!');
            console.log('[Content] Content received:', trimmedContent);
            console.log('[Content] This indicates the AI model might not support this language well');
          }

          console.log('[Content] 📝 Storing summary context for AI chat (length:', fullContent.length, 'chars)');
          // Store summary context for chat
          currentSummaryContext = fullContent;

          console.log('[Content] 🔘 Showing action buttons');
          // Show action buttons after streaming completes
          const actionsContainer = document.getElementById('yugpt-summary-actions');
          if (actionsContainer) {
            console.log('[Content] Action buttons container found:', actionsContainer);
            actionsContainer.style.display = 'flex';
            console.log('[Content] Action buttons display set to flex');
          } else {
            console.error('[Content] ❌ Action buttons container NOT FOUND!');
          }

          console.log('[Content] 🔗 Adding timestamp click handlers');
          addTimestampClickHandlers();

          console.log('[Content] ⚙️  Setting up summary action listeners');
          setupSummaryActionListeners();

          console.log('[Content] ✅ Done event processing complete');

          // ============================================================
          // AUTO-SAVE TO NOTION (if configured)
          // ============================================================
          console.log('[Content] 💾 Attempting auto-save to Notion...');
          try {
            const videoMetadata = lastSummaryData?.metadata || window.videoUtils.extractVideoMetadata();

            // Get actual AI model being used
            let aiModelName = 'Unknown';
            try {
              const openRouterConfig = await window.apiService.getOpenRouterConfig();
              if (openRouterConfig && openRouterConfig.model) {
                // Extract friendly model name from full model identifier
                // e.g., "google/gemini-2.0-flash-exp:free" -> "Gemini"
                const modelId = openRouterConfig.model.toLowerCase();
                if (modelId.includes('gemini')) {
                  aiModelName = 'Gemini';
                } else if (modelId.includes('gpt-4')) {
                  aiModelName = 'GPT-4';
                } else if (modelId.includes('gpt-3.5')) {
                  aiModelName = 'GPT-3.5';
                } else if (modelId.includes('claude')) {
                  aiModelName = 'Claude';
                } else {
                  // Use the model name as-is if no match
                  aiModelName = openRouterConfig.model.split('/').pop().split(':')[0];
                }
                console.log('[Content] Detected AI model:', aiModelName, 'from', openRouterConfig.model);
              }
            } catch (modelError) {
              console.warn('[Content] Could not detect AI model:', modelError);
            }

            // Prepare video data for Notion
            const videoDataForNotion = {
              videoId: getCurrentVideoId(),
              title: videoMetadata.title || document.title.replace(' - YouTube', ''),
              videoUrl: window.location.href.split('&')[0], // Clean URL without extra params
              channelName: videoMetadata.channelName || '',
              channelUrl: videoMetadata.channelUrl || '',
              duration: videoMetadata.duration || '',
              thumbnail: videoMetadata.thumbnail || '',
              viewCount: videoMetadata.viewCount || '',
              subscriberCount: videoMetadata.subscriberCount || '',
              uploadDate: videoMetadata.uploadDate || '',
              aiModel: aiModelName
            };

            console.log('[Content] Video data for Notion:', videoDataForNotion);

            // Auto-save to Notion (will check if enabled internally)
            await autoSaveToNotion(videoDataForNotion, fullContent, preset.name);
          } catch (notionError) {
            console.error('[Content] Notion auto-save error:', notionError);
            // Don't show error to user - auto-save is optional
          }
        }
      } catch (chunkError) {
        console.error('[Content] Error processing chunk:', chunkError);
        throw chunkError;
      }
    }

    // Footer button listeners (back and AI chat) are now attached immediately
    // after creating the buttons (see combining_start and first content handlers above)
    console.log('[Content] ✅ Summary generation complete');

  } catch (error) {
    console.error('Summarization error:', error);
    if (error.message.includes('No transcript') || error.message.includes('captions') || error.message.includes('transcript panel')) {
      showError('⚠️ No transcript available for this video. The video must have captions enabled.', 'warning');
    } else {
      showError('Failed to generate summary: ' + error.message);
    }
  }
}

// Simple markdown formatter
function formatMarkdown(text) {
  // Process in specific order to avoid conflicts
  let html = text;

  // 1. Convert headings first (before line breaks)
  html = html.replace(/^### (.+)$/gm, '<h4>$1</h4>');
  html = html.replace(/^## (.+)$/gm, '<h3>$1</h3>');
  html = html.replace(/^# (.+)$/gm, '<h3>$1</h3>');

  // 2. Remove box characters (□) that are being used as bullet points
  html = html.replace(/^□\s+/gm, '- ');
  html = html.replace(/\n□\s+/g, '\n- ');

  // 3. Convert lists (before line breaks)
  // Unordered lists (lines starting with - or *)
  html = html.replace(/^[-*]\s+(.+)$/gm, '<li>$1</li>');
  // Ordered lists (lines starting with numbers)
  html = html.replace(/^\d+\.\s+(.+)$/gm, '<li>$1</li>');

  // Wrap consecutive <li> elements in <ul>
  html = html.replace(/(<li>.*?<\/li>\n?)+/gs, function(match) {
    return '<ul>' + match + '</ul>';
  });

  // 4. Convert line breaks (but not around headings or lists)
  html = html.replace(/\n/g, '<br>');

  // 4.5. Clean up extra <br> tags around headings and lists
  html = html.replace(/<\/h3>(<br>)+/g, '</h3>');
  html = html.replace(/<\/h4>(<br>)+/g, '</h4>');
  html = html.replace(/<\/ul>(<br>)+/g, '</ul>');
  html = html.replace(/<\/ol>(<br>)+/g, '</ol>');
  html = html.replace(/(<br>)+<ul>/g, '<ul>');
  html = html.replace(/(<br>)+<ol>/g, '<ol>');

  // 5. Convert inline formatting (but preserve those inside HTML tags)
  html = html.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\*(.*?)\*/g, '<em>$1</em>');
  html = html.replace(/`(.*?)`/g, '<code>$1</code>');

  // 6. Convert links (but exclude timestamp patterns)
  // Timestamp patterns to exclude: [🔗 0:00], [text with timestamp 0:00], etc.
  html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, function(match, text, url) {
    // Check if this is a timestamp pattern (url is just a timestamp like "0:00" or text contains timestamp emoji)
    const isTimestamp = /^\d{1,2}:\d{2}(?::\d{2})?$/.test(url) || /[🔗🕒⏰📌]/.test(text);

    if (isTimestamp) {
      // Don't convert timestamp patterns to links, keep them as-is for later processing
      return match;
    } else {
      // Convert normal markdown links to HTML
      return '<a href="' + url + '" target="_blank">' + text + '</a>';
    }
  });

  return html;
}

// Add click handlers to timestamps in summary
function addTimestampClickHandlers() {
  console.log('[Timestamp] 🔗 Adding timestamp click handlers');
  const containers = document.querySelectorAll('.yugpt-streaming-content');
  console.log('[Timestamp] Found', containers.length, 'streaming content containers');

  containers.forEach((container, index) => {
    // Enhanced regex to handle multiple timestamps with commas inside brackets
    // Matches patterns like:
    // - [🔗 0:00, 🔗 1:09, 🔗 2:48]
    // - [🔗 6:04-6:11]
    // - [0:00-1:30]
    // - (2:30)
    // - 🔗 5:45
    // Also captures any trailing dashes/hyphens that are part of the timestamp reference

    console.log(`[Timestamp] Processing container ${index + 1}`);
    const contentSample = container.innerHTML.substring(0, 500);
    console.log(`[Timestamp] Content sample (first 500 chars):`, contentSample);

    let timestampCount = 0;
    const originalHTML = container.innerHTML;

    container.innerHTML = container.innerHTML.replace(
      /(\[[^\]]*?\d{1,2}:\d{2}(?::\d{2})?[^\]]*?\]|\([^)]*?\d{1,2}:\d{2}(?::\d{2})?[^)]*?\)|[🔗🕒⏰📌]+\s*\d{1,2}:\d{2}(?::\d{2})?(?:\s*-\s*\d{1,2}:\d{2}(?::\d{2})?)?)(\s*[-–—]\s*)?/g,
      function(match, timestampPart, trailingDash) {
        timestampCount++;
        // Extract the first timestamp for the click handler
        const timeMatch = timestampPart.match(/(\d{1,2}:\d{2}(?::\d{2})?)/);

        if (timeMatch) {
          const firstTime = timeMatch[1];
          const fullMatch = timestampPart + (trailingDash || '');
          // Use data-timestamp attribute instead of inline onclick for better compatibility
          return '<span class="yugpt-timestamp-wrapper"><button class="yugpt-timestamp-btn-inline" data-timestamp="' + firstTime + '">' + fullMatch + '</button></span>';
        }
        return match;
      }
    );

    console.log('[Timestamp] Processed', timestampCount, 'timestamps in this container');
  });

  console.log('[Timestamp] ✅ Timestamp processing complete');
}

// Setup action button listeners (download, copy, regenerate, toggle timestamp)
function setupSummaryActionListeners() {
  console.log('[setupSummaryActionListeners] Starting setup...');

  // Download button
  const downloadBtn = document.getElementById('yugpt-download-summary');
  if (downloadBtn) {
    downloadBtn.addEventListener('click', downloadSummaryAsText);
    console.log('[setupSummaryActionListeners] Download button listener attached');
  }

  // Copy button
  const copyBtn = document.getElementById('yugpt-copy-summary');
  if (copyBtn) {
    copyBtn.addEventListener('click', copySummaryToClipboard);
    console.log('[setupSummaryActionListeners] Copy button listener attached');
  }

  // Regenerate button
  const regenerateBtn = document.getElementById('yugpt-regenerate-summary');
  if (regenerateBtn) {
    regenerateBtn.addEventListener('click', regenerateSummary);
    console.log('[setupSummaryActionListeners] Regenerate button listener attached');
  }

  // Toggle timestamp button
  const toggleTimestampBtn = document.getElementById('yugpt-toggle-timestamp');
  if (toggleTimestampBtn) {
    toggleTimestampBtn.addEventListener('click', toggleTimestamps);
    console.log('[setupSummaryActionListeners] Toggle timestamp button listener attached');
  }

  // Translate button and dropdown
  const translateBtn = document.getElementById('yugpt-translate-btn');
  const translateDropdown = document.getElementById('yugpt-translate-dropdown');

  console.log('[setupSummaryActionListeners] Translate button found:', !!translateBtn);
  console.log('[setupSummaryActionListeners] Translate dropdown found:', !!translateDropdown);

  if (translateBtn && translateDropdown) {
    // Language code to name mapping
    const languageMap = {
      'en': 'English',
      'English': 'English',
      'hi': 'Hindi',
      'Hindi': 'Hindi',
      'es': 'Spanish',
      'Spanish': 'Spanish',
      'fr': 'French',
      'French': 'French',
      'de': 'German',
      'German': 'German',
      'pt': 'Portuguese',
      'Portuguese': 'Portuguese',
      'ja': 'Japanese',
      'Japanese': 'Japanese',
      'ko': 'Korean',
      'Korean': 'Korean',
      'zh': 'Chinese',
      'Chinese': 'Chinese',
      'ar': 'Arabic',
      'Arabic': 'Arabic',
      'ru': 'Russian',
      'Russian': 'Russian',
      'non-english': null // Unknown non-English
    };

    // Toggle dropdown on button click
    translateBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const isVisible = translateDropdown.style.display === 'block';

      if (!isVisible) {
        // Update dropdown based on current language state
        const allOptions = translateDropdown.querySelectorAll('.yugpt-translate-option');
        const headerEl = translateDropdown.querySelector('.yugpt-translate-header');

        if (currentLanguage === 'original') {
          // Currently showing original - show all translate options
          if (headerEl) headerEl.textContent = '🌐 Translate to:';
          allOptions.forEach(option => {
            option.style.display = 'flex';
          });

          // Hide "Back to Original" button if it exists
          const backToOriginalBtn = translateDropdown.querySelector('[data-lang="original"]');
          if (backToOriginalBtn) {
            backToOriginalBtn.style.display = 'none';
          }
        } else {
          // Currently showing translated version - show "Back to Original" + other languages
          if (headerEl) headerEl.textContent = '🌐 Translate to:';

          allOptions.forEach(option => {
            const optionLang = option.getAttribute('data-lang');

            // Hide the current language option
            if (optionLang === currentLanguage) {
              option.style.display = 'none';
            } else {
              option.style.display = 'flex';
            }
          });

          // Add "Back to Original" option if not already there
          let backToOriginalBtn = translateDropdown.querySelector('[data-lang="original"]');
          if (!backToOriginalBtn) {
            backToOriginalBtn = document.createElement('button');
            backToOriginalBtn.className = 'yugpt-translate-option';
            backToOriginalBtn.setAttribute('data-lang', 'original');
            backToOriginalBtn.innerHTML = '↩️ Back to Original';
            backToOriginalBtn.addEventListener('click', async (e) => {
              e.stopPropagation();
              translateDropdown.style.display = 'none';
              // Restore original
              const streamingContent = document.getElementById('yugpt-streaming-text');
              const translateBtn = document.getElementById('yugpt-translate-btn');
              if (streamingContent && originalSummary) {
                streamingContent.innerHTML = originalSummary;
                currentLanguage = 'original';
                translatedSummary = null;
                if (translateBtn) {
                  translateBtn.title = 'Translate Summary';
                  translateBtn.style.color = '';
                }
                addTimestampClickHandlers();

                // Remove the "Back to Original" button since we're back to original
                const backBtn = translateDropdown.querySelector('[data-lang="original"]');
                if (backBtn) {
                  backBtn.remove();
                }
              }
            });
            // Insert at the top
            translateDropdown.insertBefore(backToOriginalBtn, translateDropdown.children[1]);
          }
          backToOriginalBtn.style.display = 'flex';
        }

        translateDropdown.style.display = 'block';
      } else {
        translateDropdown.style.display = 'none';
      }
    });

    // Handle language selection
    const languageOptions = translateDropdown.querySelectorAll('.yugpt-translate-option');
    languageOptions.forEach(option => {
      option.addEventListener('click', async (e) => {
        e.stopPropagation();
        const targetLang = option.getAttribute('data-lang');
        translateDropdown.style.display = 'none';
        await translateSummary(targetLang);
      });
    });

    // Remove old document-level click listener if it exists
    if (translateDropdownCloseHandler) {
      document.removeEventListener('click', translateDropdownCloseHandler);
    }

    // Create and add new document-level click listener for closing dropdown
    translateDropdownCloseHandler = (e) => {
      if (!translateBtn.contains(e.target) && !translateDropdown.contains(e.target)) {
        translateDropdown.style.display = 'none';
      }
    };
    document.addEventListener('click', translateDropdownCloseHandler);

    console.log('[setupSummaryActionListeners] Translate button listeners attached successfully');
  } else {
    console.warn('[setupSummaryActionListeners] ⚠️ Translate button or dropdown not found, skipping translate setup');
  }

  console.log('[setupSummaryActionListeners] ✅ Setup complete');
}

// Download summary as .txt file
function downloadSummaryAsText() {
  const streamingContent = document.getElementById('yugpt-streaming-text');
  if (!streamingContent) return;

  // Get text content (without HTML)
  const text = streamingContent.innerText;

  // Get video metadata for filename
  const metadata = window.videoUtils.extractVideoMetadata();
  const filename = `${metadata.title.replace(/[^a-z0-9]/gi, '_')}_summary.txt`;

  // Create blob and download
  const blob = new Blob([text], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// Copy summary to clipboard
async function copySummaryToClipboard() {
  const streamingContent = document.getElementById('yugpt-streaming-text');
  if (!streamingContent) return;

  const text = streamingContent.innerText;

  try {
    await navigator.clipboard.writeText(text);

    // Show success snackbar
    showSnackbar('Copied to clipboard!', 'success');

    // Visual feedback on button
    const copyBtn = document.getElementById('yugpt-copy-summary');
    if (copyBtn) {
      const originalTitle = copyBtn.title;
      copyBtn.title = 'Copied!';
      copyBtn.style.color = '#48bb78';
      setTimeout(() => {
        copyBtn.title = originalTitle;
        copyBtn.style.color = '';
      }, 2000);
    }
  } catch (err) {
    console.error('Failed to copy:', err);
    showSnackbar('Failed to copy to clipboard', 'error');
  }
}

// Download transcript as .txt file
function downloadTranscriptAsText() {
  const transcriptContainer = document.querySelector('.yugpt-transcript-container');
  if (!transcriptContainer) return;

  // Extract transcript text with timestamps
  const transcriptItems = transcriptContainer.querySelectorAll('.yugpt-transcript-item');
  let text = 'Video Transcript\n\n';

  transcriptItems.forEach(item => {
    const timestamp = item.querySelector('.yugpt-timestamp-btn')?.textContent || '';
    const transcriptText = item.querySelector('.yugpt-transcript-text')?.textContent || '';
    text += `[${timestamp}] ${transcriptText}\n`;
  });

  // Get video metadata for filename
  const metadata = window.videoUtils.extractVideoMetadata();
  const filename = `${metadata.title.replace(/[^a-z0-9]/gi, '_')}_transcript.txt`;

  // Create blob and download
  const blob = new Blob([text], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// Copy transcript to clipboard
async function copyTranscriptToClipboard() {
  const transcriptContainer = document.querySelector('.yugpt-transcript-container');
  if (!transcriptContainer) return;

  // Extract transcript text with timestamps
  const transcriptItems = transcriptContainer.querySelectorAll('.yugpt-transcript-item');
  let text = '';

  transcriptItems.forEach(item => {
    const timestamp = item.querySelector('.yugpt-timestamp-btn')?.textContent || '';
    const transcriptText = item.querySelector('.yugpt-transcript-text')?.textContent || '';
    text += `[${timestamp}] ${transcriptText}\n`;
  });

  try {
    await navigator.clipboard.writeText(text);

    // Show success snackbar
    showSnackbar('Copied to clipboard!', 'success');

    // Visual feedback on button
    const copyBtn = document.getElementById('yugpt-copy-transcript');
    if (copyBtn) {
      const originalTitle = copyBtn.title;
      copyBtn.title = 'Copied!';
      copyBtn.style.color = '#48bb78';
      setTimeout(() => {
        copyBtn.title = originalTitle;
        copyBtn.style.color = '';
      }, 2000);
    }
  } catch (err) {
    console.error('Failed to copy transcript:', err);
    showSnackbar('Failed to copy to clipboard', 'error');
  }
}

// Regenerate summary (re-run final combining step only, or full prompt if single chunk)
async function regenerateSummary() {
  if (!lastSummaryData) {
    console.error('No summary data to regenerate');
    return;
  }

  const { chunkSummaries, metadata, preset, fullText } = lastSummaryData;

  // Reset translation state
  originalSummary = '';
  translatedSummary = null;
  currentLanguage = 'original';
  isTranslating = false;

  // Close translate dropdown if open and clean up "Back to Original" button
  const translateDropdown = document.getElementById('yugpt-translate-dropdown');
  if (translateDropdown) {
    translateDropdown.style.display = 'none';
    // Remove "Back to Original" button if it exists
    const backBtn = translateDropdown.querySelector('[data-lang="original"]');
    if (backBtn) {
      backBtn.remove();
    }
  }

  // Hide action buttons during regeneration
  const actionsContainer = document.getElementById('yugpt-summary-actions');
  if (actionsContainer) {
    actionsContainer.style.display = 'none';
  }

  // Show skeleton loading animation
  const summaryContent = document.getElementById('yugpt-summary-content');
  summaryContent.innerHTML = `
    <div class="yugpt-streaming-content yugpt-skeleton-loading" id="yugpt-streaming-text">
      <div class="yugpt-skeleton-line" style="width: 90%;"></div>
      <div class="yugpt-skeleton-line" style="width: 95%;"></div>
      <div class="yugpt-skeleton-line" style="width: 85%;"></div>
      <div class="yugpt-skeleton-line" style="width: 92%;"></div>
      <div class="yugpt-skeleton-line" style="width: 88%;"></div>
      <div class="yugpt-skeleton-line" style="width: 93%;"></div>
      <div class="yugpt-skeleton-line" style="width: 87%;"></div>
      <div class="yugpt-skeleton-line" style="width: 94%;"></div>
    </div>
  `;

  let fullContent = '';
  let promptToSend = '';

  try {
    // If chunk summaries exist, regenerate combined summary
    // Otherwise, regenerate from original transcript (single chunk case)
    if (chunkSummaries && chunkSummaries.length > 0) {
      promptToSend = window.videoUtils.createCombinePrompt(chunkSummaries, metadata, preset);
    } else {
      // Single chunk - use original prompt with variables replaced
      promptToSend = window.videoUtils.replaceVariables(preset.prompt, {
        TITLE: metadata.title,
        CHANNEL: metadata.channel,
        URL: metadata.url,
        TRANSCRIPT: fullText,
        DURATION: metadata.duration
      });
    }

    // Stream the regenerated summary
    for await (const chunk of window.apiService.streamToOpenRouter(promptToSend)) {
      if (chunk.type === 'content') {
        const streamingText = document.getElementById('yugpt-streaming-text');
        if (streamingText) {
          // Remove skeleton loading on first content
          if (streamingText.classList.contains('yugpt-skeleton-loading')) {
            streamingText.classList.remove('yugpt-skeleton-loading');
            streamingText.innerHTML = '';
          }

          fullContent += chunk.content;
          streamingText.innerHTML = formatMarkdown(fullContent);
          streamingText.scrollTop = streamingText.scrollHeight;
        }
      } else if (chunk.type === 'done') {
        // Remove old event listeners by cloning action buttons
        if (actionsContainer) {
          const newActionsContainer = actionsContainer.cloneNode(true);
          actionsContainer.parentNode.replaceChild(newActionsContainer, actionsContainer);
        }

        // Show action buttons after regeneration completes
        const newActionsContainer = document.getElementById('yugpt-summary-actions');
        if (newActionsContainer) {
          newActionsContainer.style.display = 'flex';
        }

        // Reset translate button appearance
        const translateBtn = document.getElementById('yugpt-translate-btn');
        if (translateBtn) {
          translateBtn.title = 'Translate';
          translateBtn.style.color = '';
        }

        addTimestampClickHandlers();
        setupSummaryActionListeners();
      }
    }

    // Add back button and AI Chat button
    summaryContent.innerHTML += `
      <div class="yugpt-action-footer">
        <button class="yugpt-back-btn" id="yugpt-summary-back">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M19 12H5M5 12L12 19M5 12L12 5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          Back
        </button>
        <span class="yugpt-chat-prompt-text">Have more questions? Try</span>
        <button class="yugpt-ai-chat-btn" id="yugpt-ai-chat-btn">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M21 15C21 15.5304 20.7893 16.0391 20.4142 16.4142C20.0391 16.7893 19.5304 17 19 17H7L3 21V5C3 4.46957 3.21071 3.96086 3.58579 3.58579C3.96086 3.21071 4.46957 3 5 3H19C19.5304 3 20.0391 3.21071 20.4142 3.58579C20.7893 3.96086 21 4.46957 21 5V15Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          AI Chat
        </button>
      </div>
    `;
    document.getElementById('yugpt-summary-back')?.addEventListener('click', navigateBack);
    document.getElementById('yugpt-ai-chat-btn')?.addEventListener('click', () => openAIChat());

    // Store regenerated context for chat
    currentSummaryContext = fullContent;

  } catch (error) {
    console.error('Regeneration error:', error);
    showError('Failed to regenerate summary: ' + error.message);
  }
}

// Translate summary to target language
async function translateSummary(targetLanguage) {
  if (isTranslating) {
    console.log('[Translation] Already translating, ignoring request');
    return;
  }

  const streamingContent = document.getElementById('yugpt-streaming-text');
  const translateBtn = document.getElementById('yugpt-translate-btn');

  if (!streamingContent) {
    console.error('[Translation] No summary content to translate');
    return;
  }

  try {
    isTranslating = true;

    // Store original summary if this is the first translation
    if (currentLanguage === 'original') {
      originalSummary = streamingContent.innerHTML;
    }

    // If already translated to this language, just show it
    if (currentLanguage === targetLanguage && translatedSummary) {
      streamingContent.innerHTML = translatedSummary;
      isTranslating = false;
      return;
    }

    // If switching back to original
    if (targetLanguage === currentLanguage && currentLanguage !== 'original') {
      streamingContent.innerHTML = originalSummary;
      currentLanguage = 'original';
      translatedSummary = null;
      if (translateBtn) {
        translateBtn.title = 'Translate';
        translateBtn.style.color = '';
      }
      isTranslating = false;
      return;
    }

    // Disable translate button during translation
    if (translateBtn) {
      translateBtn.disabled = true;
      translateBtn.style.opacity = '0.5';
      translateBtn.style.cursor = 'not-allowed';
    }

    console.log(`[Translation] Starting translation to ${targetLanguage}`);

    // Show skeleton loading animation
    streamingContent.innerHTML = `
      <div class="yugpt-skeleton-loading">
        <div class="yugpt-skeleton-line" style="width: 90%;"></div>
        <div class="yugpt-skeleton-line" style="width: 95%;"></div>
        <div class="yugpt-skeleton-line" style="width: 85%;"></div>
        <div class="yugpt-skeleton-line" style="width: 92%;"></div>
        <div class="yugpt-skeleton-line" style="width: 88%;"></div>
        <div class="yugpt-skeleton-line" style="width: 93%;"></div>
      </div>
    `;

    // Get the original text content (not HTML)
    const textToTranslate = originalSummary ?
      document.createElement('div').innerHTML = originalSummary && document.createElement('div').innerText :
      streamingContent.innerText;

    // Call translation API
    const translated = await window.apiService.translateSummary(
      originalSummary || streamingContent.innerHTML,
      targetLanguage
    );

    // Display translated content
    streamingContent.innerHTML = formatMarkdown(translated);

    // Store translation state
    translatedSummary = streamingContent.innerHTML;
    currentLanguage = targetLanguage;

    // Update translate button appearance
    if (translateBtn) {
      translateBtn.title = `Translated to ${targetLanguage} (click to change)`;
      translateBtn.style.color = '#48bb78'; // Green to indicate translated
    }

    // Re-add timestamp handlers
    addTimestampClickHandlers();

    console.log(`[Translation] Successfully translated to ${targetLanguage}`);

  } catch (error) {
    console.error('[Translation] Translation failed:', error);

    // Restore original content on error
    if (originalSummary) {
      streamingContent.innerHTML = originalSummary;
    }

    // Show error message
    showError(`Translation failed: ${error.message}`);

  } finally {
    isTranslating = false;

    // Re-enable translate button
    if (translateBtn) {
      translateBtn.disabled = false;
      translateBtn.style.opacity = '';
      translateBtn.style.cursor = '';
    }
  }
}

// Toggle timestamp visibility
function toggleTimestamps() {
  const streamingContent = document.getElementById('yugpt-streaming-text');
  const toggleBtn = document.getElementById('yugpt-toggle-timestamp');

  if (!streamingContent || !toggleBtn) return;

  timestampsVisible = !timestampsVisible;

  if (timestampsVisible) {
    // Show timestamps - restore normal spacing
    const timestampWrappers = streamingContent.querySelectorAll('.yugpt-timestamp-wrapper');
    timestampWrappers.forEach(wrapper => {
      wrapper.style.display = 'inline';
    });

    // Remove zero-width spaces
    streamingContent.innerHTML = streamingContent.innerHTML.replace(/​/g, '');

    toggleBtn.title = 'Hide Timestamps';
    toggleBtn.style.color = '';
  } else {
    // Hide timestamps
    const timestampWrappers = streamingContent.querySelectorAll('.yugpt-timestamp-wrapper');
    timestampWrappers.forEach(wrapper => {
      wrapper.style.display = 'none';

      // Add zero-width space after hidden timestamp to remove extra space before punctuation
      if (!wrapper.nextSibling || wrapper.nextSibling.nodeType !== Node.TEXT_NODE || !wrapper.nextSibling.textContent.startsWith('​')) {
        const zeroWidthSpace = document.createTextNode('​');
        wrapper.parentNode.insertBefore(zeroWidthSpace, wrapper.nextSibling);
      }
    });

    // Clean up any spaces before punctuation
    let html = streamingContent.innerHTML;
    html = html.replace(/\s+([.,;:!?])/g, '$1'); // Remove spaces before punctuation
    streamingContent.innerHTML = html;

    toggleBtn.title = 'Show Timestamps';
    toggleBtn.style.color = '#667eea';
  }
}

// Navigation helper functions
function pushNavigation(screenName) {
  navigationHistory.push(screenName);
  console.log('[Navigation] Pushed:', screenName, '| History:', navigationHistory);
}

function popNavigation() {
  const popped = navigationHistory.pop();
  console.log('[Navigation] Popped:', popped, '| History:', navigationHistory);
  return popped;
}

function getCurrentScreen() {
  return navigationHistory.length > 0 ? navigationHistory[navigationHistory.length - 1] : 'empty';
}

function clearNavigation() {
  navigationHistory = [];
  console.log('[Navigation] Cleared history');
}

function navigateBack() {
  console.log('[Navigation] ========== NAVIGATE BACK CALLED ==========');
  console.log('[Navigation] History BEFORE pop:', JSON.stringify(navigationHistory));

  // Check if there's any history to go back to
  if (navigationHistory.length === 0) {
    console.log('[Navigation] No history, resetting to empty state');
    resetToEmptyState();
    return;
  }

  // Remove current screen
  popNavigation();

  // Get previous screen
  const previousScreen = getCurrentScreen();
  console.log('[Navigation] History AFTER pop:', JSON.stringify(navigationHistory));
  console.log('[Navigation] Navigating back to:', previousScreen);

  switch (previousScreen) {
    case 'empty':
      console.log('[Navigation] Going to empty state');
      resetToEmptyState();
      break;
    case 'preset-selector':
      console.log('[Navigation] Going to preset selector');
      showPresetSelector(true); // Pass true to indicate we're navigating back
      break;
    case 'summary':
      console.log('[Navigation] Going to summary');
      // Hide chat if it's showing
      const content = document.getElementById('yugpt-content');
      content.style.display = 'none';
      content.classList.remove('yugpt-chat-active');

      // Show summary
      document.getElementById('yugpt-summary').style.display = 'block';
      document.getElementById('yugpt-loading').style.display = 'none';
      break;
    case 'ai-chat':
      console.log('[Navigation] Going to ai-chat');
      // Hide summary and loading
      document.getElementById('yugpt-summary').style.display = 'none';
      document.getElementById('yugpt-loading').style.display = 'none';

      // Show chat content
      const chatContent = document.getElementById('yugpt-content');
      chatContent.style.display = 'block';
      chatContent.classList.add('yugpt-chat-active');

      // If chat container doesn't exist, we need to reopen it
      if (!document.querySelector('.yugpt-chat-container')) {
        console.log('[Navigation] Chat container missing, reopening chat');
        openAIChat(true); // Pass true to indicate navigating back
      }
      break;
    case 'user-account':
      console.log('[Navigation] Going to user-account');
      showSettings(true); // Pass true to indicate navigating back
      break;
    case 'settings-tabs':
      console.log('[Navigation] Going to settings-tabs');
      showSettingsTabs(true); // Pass true to indicate navigating back
      break;
    case 'settings':
      console.log('[Navigation] Going to settings (legacy)');
      showSettings(true); // Pass true to indicate navigating back
      break;
    default:
      console.log('[Navigation] Unknown screen type, resetting to empty state');
      resetToEmptyState();
  }

  console.log('[Navigation] ========== NAVIGATE BACK COMPLETE ==========');
}

// Reset to empty state
function resetToEmptyState() {
  document.getElementById('yugpt-loading').style.display = 'none';
  document.getElementById('yugpt-summary').style.display = 'none';

  // Clear cached data
  cachedTranscriptData = null;
  lastTranscriptMethod = null;

  // Clear navigation history
  clearNavigation();

  // Hide header back button
  const headerBackBtn = document.getElementById('yugpt-header-back');
  if (headerBackBtn) {
    headerBackBtn.style.display = 'none';
  }

  const content = document.getElementById('yugpt-content');
  content.style.display = 'block';
  content.classList.remove('yugpt-preset-active');
  content.classList.remove('yugpt-chat-active');
  content.innerHTML = `
    <div class="yugpt-empty-state">
      <div class="yugpt-empty-icon">
        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M13 2L3 14H12L11 22L21 10H12L13 2Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </div>
      <h3 class="yugpt-empty-title">AI-Powered Video Analysis</h3>
      <p class="yugpt-empty-desc">Choose an option below to get started with this video.</p>

      <div class="yugpt-action-buttons">
        <button class="yugpt-generate-btn yugpt-primary" id="yugpt-generate-summary">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M13 2L3 14H12L11 22L21 10H12L13 2Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          <span>Generate Summary</span>
        </button>

        <button class="yugpt-generate-btn yugpt-secondary" id="yugpt-generate-transcript">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M9 5H7C6.46957 5 5.96086 5.21071 5.58579 5.58579C5.21071 5.96086 5 6.46957 5 7V19C5 19.5304 5.21071 20.0391 5.58579 20.4142C5.96086 20.7893 6.46957 21 7 21H17C17.5304 21 18.0391 20.7893 18.4142 20.4142C18.7893 20.0391 19 19.5304 19 19V7C19 6.46957 18.7893 5.96086 18.4142 5.58579C18.0391 5.21071 17.5304 5 17 5H15M9 5C9 5.53043 9.21071 6.03914 9.58579 6.41421C9.96086 6.78929 10.4696 7 11 7H13C13.5304 7 14.0391 6.78929 14.4142 6.41421C14.7893 6.03914 15 5.53043 15 5M9 5C9 4.46957 9.21071 3.96086 9.58579 3.58579C9.96086 3.21071 10.4696 3 11 3H13C13.5304 3 14.0391 3.21071 14.4142 3.58579C14.7893 3.96086 15 4.46957 15 5M12 12H15M12 16H15M9 12H9.01M9 16H9.01" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          <span>Generate Transcript</span>
        </button>
      </div>

      <div class="yugpt-footer-links">
        <a href="https://github.com/sagarmaiti45/yugpt/issues/new" target="_blank" class="yugpt-footer-link">Give Feedback</a>
        <span class="yugpt-footer-separator">|</span>
        <a href="https://github.com/sagarmaiti45/yugpt/releases" target="_blank" class="yugpt-footer-link">View Changelogs</a>
      </div>
    </div>
  `;

  // Re-attach event listeners only for dynamic elements (buttons that were just created)
  setupDynamicListeners();
}

// Show error message
function showError(message, type = 'error') {
  document.getElementById('yugpt-loading').style.display = 'none';
  document.getElementById('yugpt-summary').style.display = 'none';

  const content = document.getElementById('yugpt-content');
  content.style.display = 'block';

  const iconColor = type === 'warning' ? '#ffa500' : '#f56565';
  const icon = type === 'warning' ? '⚠️' : '❌';

  content.innerHTML = `
    <div class="yugpt-error-state">
      <div class="yugpt-error-icon" style="background: ${iconColor};">
        ${icon}
      </div>
      <h3 class="yugpt-error-title">${type === 'warning' ? 'Warning' : 'Error'}</h3>
      <p class="yugpt-error-message">${message}</p>
      <button class="yugpt-back-btn" id="yugpt-error-back">← Try Again</button>
    </div>
  `;

  document.getElementById('yugpt-error-back').addEventListener('click', navigateBack);
}

// Show success/info snackbar notification
function showSnackbar(message, type = 'success') {
  // Remove any existing snackbar
  const existingSnackbar = document.getElementById('yugpt-snackbar');
  if (existingSnackbar) {
    existingSnackbar.remove();
  }

  // Create snackbar element
  const snackbar = document.createElement('div');
  snackbar.id = 'yugpt-snackbar';
  snackbar.className = `yugpt-snackbar yugpt-snackbar-${type}`;

  const icon = type === 'success' ? '✓' : 'ℹ';
  const bgColor = type === 'success' ?
    'linear-gradient(135deg, #48bb78 0%, #38a169 100%)' :
    'linear-gradient(135deg, #667eea 0%, #764ba2 100%)';

  snackbar.innerHTML = `
    <div class="yugpt-snackbar-icon">${icon}</div>
    <div class="yugpt-snackbar-message">${message}</div>
  `;
  snackbar.style.cssText = `
    position: fixed;
    bottom: 24px;
    left: 50%;
    transform: translateX(-50%) translateY(100px);
    background: ${bgColor};
    color: white;
    padding: 12px 20px;
    border-radius: 8px;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 14px;
    font-weight: 500;
    z-index: 10000;
    transition: transform 0.3s ease;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  `;

  document.body.appendChild(snackbar);

  // Animate in
  setTimeout(() => {
    snackbar.style.transform = 'translateX(-50%) translateY(0)';
  }, 10);

  // Animate out and remove after 3 seconds
  setTimeout(() => {
    snackbar.style.transform = 'translateX(-50%) translateY(100px)';
    setTimeout(() => {
      snackbar.remove();
    }, 300);
  }, 3000);
}

// ====================================================================
// AI CHAT FUNCTIONS
// ====================================================================

// Preset chat messages
const presetChatMessages = [
  "What is this video about?",
  "Can you summarize the key takeaways?",
  "What are the main topics covered?",
  "Explain the most important points"
];

// Open AI Chat interface
function openAIChat(isNavigatingBack = false) {
  console.log('[Chat] Opening AI Chat, isNavigatingBack:', isNavigatingBack);

  if (!currentSummaryContext) {
    console.error('[Chat] No summary context available');
    showError('Please generate a summary first before using AI Chat');
    return;
  }

  // Reset chat history for new chat session (but not when navigating back)
  if (!isNavigatingBack) {
    chatHistory = [];
  }

  // Hide summary content
  document.getElementById('yugpt-summary').style.display = 'none';
  document.getElementById('yugpt-loading').style.display = 'none';

  // Show chat in content area
  const content = document.getElementById('yugpt-content');
  content.style.display = 'block';
  content.classList.add('yugpt-chat-active');

  // Push to navigation history (only if not navigating back)
  if (!isNavigatingBack) {
    pushNavigation('ai-chat');
  }

  // Show header back button for navigation
  const headerBackBtn = document.getElementById('yugpt-header-back');
  if (headerBackBtn) {
    headerBackBtn.style.display = 'flex';
  }

  // Get video metadata for title
  const metadata = window.videoUtils.extractVideoMetadata();
  const videoTitle = metadata.title || 'this video';

  // Build chat UI - full body area without inner box
  content.innerHTML = `
    <div class="yugpt-chat-container">
      <!-- Chat Header -->
      <div class="yugpt-chat-header">
        <p class="yugpt-chat-header-text">Ask more query about <strong>${videoTitle}</strong></p>
      </div>

      <!-- Chat Messages -->
      <div class="yugpt-chat-messages" id="yugpt-chat-messages">
        <div class="yugpt-chat-empty">
          <div class="yugpt-chat-empty-icon">
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M21 15C21 15.5304 20.7893 16.0391 20.4142 16.4142C20.0391 16.7893 19.5304 17 19 17H7L3 21V5C3 4.46957 3.21071 3.96086 3.58579 3.58579C3.96086 3.21071 4.46957 3 5 3H19C19.5304 3 20.0391 3.21071 20.4142 3.58579C20.7893 3.96086 21 4.46957 21 5V15Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          </div>
          <h4 class="yugpt-chat-empty-title">Ask me anything!</h4>
          <p class="yugpt-chat-empty-desc">I'm here to help you understand this video better. Ask questions or try one of the suggestions below.</p>
        </div>
      </div>

      <!-- Preset Messages -->
      <div class="yugpt-preset-messages">
        <p class="yugpt-preset-label">Quick Questions</p>
        <div class="yugpt-preset-buttons" id="yugpt-preset-buttons">
          ${presetChatMessages.map(msg => `
            <button class="yugpt-preset-msg-btn" data-message="${msg}">${msg}</button>
          `).join('')}
        </div>
      </div>

      <!-- Chat Input -->
      <div class="yugpt-chat-input-container">
        <textarea class="yugpt-chat-input" id="yugpt-chat-input" placeholder="Ask a question about the video..." rows="1"></textarea>
        <button class="yugpt-chat-send-btn" id="yugpt-chat-send" disabled>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M22 2L11 13M22 2L15 22L11 13M22 2L2 9L11 13" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        </button>
      </div>
    </div>
  `;

  // Setup chat event listeners
  setupChatListeners();
}

// Setup chat event listeners
function setupChatListeners() {
  // Chat input
  const chatInput = document.getElementById('yugpt-chat-input');
  const sendBtn = document.getElementById('yugpt-chat-send');

  if (chatInput && sendBtn) {
    // Auto-resize textarea
    chatInput.addEventListener('input', function() {
      this.style.height = 'auto';
      this.style.height = Math.min(this.scrollHeight, 120) + 'px';

      // Enable/disable send button
      sendBtn.disabled = this.value.trim().length === 0;
    });

    // Send on Enter (Shift+Enter for new line)
    chatInput.addEventListener('keydown', function(e) {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (this.value.trim()) {
          sendChatMessage(this.value.trim());
        }
      }
    });

    // Send button click
    sendBtn.addEventListener('click', () => {
      const message = chatInput.value.trim();
      if (message) {
        sendChatMessage(message);
      }
    });
  }

  // Preset message buttons
  document.querySelectorAll('.yugpt-preset-msg-btn').forEach(btn => {
    btn.addEventListener('click', function() {
      const message = this.getAttribute('data-message');
      sendChatMessage(message);
    });
  });
}

// Send chat message
async function sendChatMessage(userMessage) {
  console.log('[Chat] Sending message:', userMessage);

  const chatInput = document.getElementById('yugpt-chat-input');
  const sendBtn = document.getElementById('yugpt-chat-send');
  const messagesContainer = document.getElementById('yugpt-chat-messages');

  // Clear input and disable send button
  if (chatInput) {
    chatInput.value = '';
    chatInput.style.height = 'auto';
  }
  if (sendBtn) {
    sendBtn.disabled = true;
  }

  // Remove empty state if it exists
  const emptyState = messagesContainer.querySelector('.yugpt-chat-empty');
  if (emptyState) {
    emptyState.remove();
  }

  // Hide preset buttons after first message
  const presetButtons = document.getElementById('yugpt-preset-buttons');
  if (presetButtons && chatHistory.length === 0) {
    presetButtons.parentElement.style.display = 'none';
  }

  // Add user message to UI
  addMessageToUI('user', userMessage);

  // Add user message to history
  chatHistory.push({
    role: 'user',
    content: userMessage
  });

  // Show typing indicator
  const typingId = addTypingIndicator();

  try {
    // Stream AI response
    let aiResponse = '';
    let aiMessageElement = null;

    for await (const chunk of window.apiService.streamChatMessage(userMessage, currentSummaryContext, chatHistory)) {
      if (chunk.type === 'content') {
        // Remove typing indicator on first content chunk
        if (!aiMessageElement) {
          removeTypingIndicator(typingId);
          aiMessageElement = addMessageToUI('ai', '');
        }

        aiResponse += chunk.content;
        updateMessageContent(aiMessageElement, aiResponse);

        // Auto-scroll to bottom
        messagesContainer.scrollTop = messagesContainer.scrollHeight;
      } else if (chunk.type === 'done') {
        console.log('[Chat] Response complete');

        // Add AI response to history
        chatHistory.push({
          role: 'assistant',
          content: aiResponse
        });
      }
    }

    // Re-enable send button
    if (sendBtn) {
      sendBtn.disabled = false;
    }

  } catch (error) {
    console.error('[Chat] Error:', error);
    removeTypingIndicator(typingId);

    // Show error message
    addMessageToUI('ai', '❌ Sorry, I encountered an error. Please try again.');

    // Re-enable send button
    if (sendBtn) {
      sendBtn.disabled = false;
    }
  }
}

// Add message to UI
function addMessageToUI(sender, content) {
  const messagesContainer = document.getElementById('yugpt-chat-messages');
  if (!messagesContainer) return null;

  const messageDiv = document.createElement('div');
  messageDiv.className = `yugpt-chat-message yugpt-${sender}`;

  const avatar = document.createElement('div');
  avatar.className = `yugpt-message-avatar yugpt-${sender}-avatar`;

  if (sender === 'user') {
    avatar.innerHTML = `
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M20 21V19C20 17.9391 19.5786 16.9217 18.8284 16.1716C18.0783 15.4214 17.0609 15 16 15H8C6.93913 15 5.92172 15.4214 5.17157 16.1716C4.42143 16.9217 4 17.9391 4 19V21" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        <circle cx="12" cy="7" r="4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    `;
  } else {
    avatar.textContent = 'AI';
  }

  const bubble = document.createElement('div');
  bubble.className = 'yugpt-message-bubble';

  // Format content based on sender
  if (sender === 'ai' && content) {
    // Format markdown for AI responses
    bubble.innerHTML = formatMarkdown(content);
  } else {
    // Plain text for user messages
    bubble.textContent = content;
  }

  if (sender === 'user') {
    // User message with wrapper for consistent width
    const wrapper = document.createElement('div');
    wrapper.className = 'yugpt-message-wrapper';
    wrapper.appendChild(bubble);

    messageDiv.appendChild(wrapper);
    messageDiv.appendChild(avatar);
  } else {
    // AI message with wrapper for actions
    const wrapper = document.createElement('div');
    wrapper.className = 'yugpt-message-wrapper';

    wrapper.appendChild(bubble);

    // Add action buttons for AI messages
    const actionsDiv = document.createElement('div');
    actionsDiv.className = 'yugpt-message-actions';
    actionsDiv.innerHTML = `
      <button class="yugpt-message-action-btn yugpt-copy-msg-btn" title="Copy">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <rect x="9" y="9" width="13" height="13" rx="2" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M5 15H4C3.46957 15 2.96086 14.7893 2.58579 14.4142C2.21071 14.0391 2 13.5304 2 13V4C2 3.46957 2.21071 2.96086 2.58579 2.58579C2.96086 2.21071 3.46957 2 4 2H13C13.5304 2 14.0391 2.21071 14.4142 2.58579C14.7893 2.96086 15 3.46957 15 4V5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </button>
      <button class="yugpt-message-action-btn yugpt-regenerate-msg-btn" title="Regenerate">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M21.5 2V8M21.5 8H15.5M21.5 8L18.5 5C17.0482 3.54822 15.1347 2.71122 13.1096 2.64092C11.0845 2.57062 9.12031 3.27119 7.58668 4.60634C6.05306 5.9415 5.05852 7.82325 4.79134 9.87439C4.52415 11.9255 5.00247 14.0074 6.14042 15.7083C7.27838 17.4091 9.00098 18.6104 11 19.0833C12.9991 19.5562 15.0977 19.2688 16.8933 18.275C18.6888 17.2813 20.0564 15.6529 20.7403 13.7143C21.4241 11.7757 21.3753 9.66344 20.6032 7.75957" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </button>
    `;

    wrapper.appendChild(actionsDiv);

    messageDiv.appendChild(avatar);
    messageDiv.appendChild(wrapper);

    // Setup action listeners after appending
    setTimeout(() => {
      const copyBtn = actionsDiv.querySelector('.yugpt-copy-msg-btn');
      const regenerateBtn = actionsDiv.querySelector('.yugpt-regenerate-msg-btn');

      if (copyBtn) {
        copyBtn.addEventListener('click', () => {
          // Copy plain text content (innerText preserves line breaks better than textContent)
          navigator.clipboard.writeText(bubble.innerText);
          copyBtn.style.color = '#48bb78';
          setTimeout(() => {
            copyBtn.style.color = '';
          }, 1500);
        });
      }

      if (regenerateBtn) {
        regenerateBtn.addEventListener('click', () => {
          regenerateLastMessage(bubble);
        });
      }
    }, 0);
  }

  messagesContainer.appendChild(messageDiv);

  // Auto-scroll to bottom
  messagesContainer.scrollTop = messagesContainer.scrollHeight;

  return bubble;
}

// Update message content (for streaming)
function updateMessageContent(messageElement, content) {
  if (messageElement) {
    // Format markdown for better display
    messageElement.innerHTML = formatMarkdown(content);
  }
}

// Add typing indicator
function addTypingIndicator() {
  const messagesContainer = document.getElementById('yugpt-chat-messages');
  if (!messagesContainer) return null;

  const typingDiv = document.createElement('div');
  typingDiv.className = 'yugpt-chat-message yugpt-ai';
  typingDiv.id = 'yugpt-typing-indicator';

  const avatar = document.createElement('div');
  avatar.className = 'yugpt-message-avatar yugpt-ai-avatar';
  avatar.textContent = 'AI';

  const typingIndicator = document.createElement('div');
  typingIndicator.className = 'yugpt-typing-indicator';
  typingIndicator.innerHTML = `
    <div class="yugpt-typing-dot"></div>
    <div class="yugpt-typing-dot"></div>
    <div class="yugpt-typing-dot"></div>
  `;

  typingDiv.appendChild(avatar);
  typingDiv.appendChild(typingIndicator);

  messagesContainer.appendChild(typingDiv);

  // Auto-scroll to bottom
  messagesContainer.scrollTop = messagesContainer.scrollHeight;

  return 'yugpt-typing-indicator';
}

// Remove typing indicator
function removeTypingIndicator(indicatorId) {
  const indicator = document.getElementById(indicatorId);
  if (indicator) {
    indicator.remove();
  }
}

// Regenerate last message
async function regenerateLastMessage(messageElement) {
  console.log('[Chat] Regenerating message');

  // Get the last user message from history
  if (chatHistory.length < 2) {
    console.error('[Chat] Not enough history to regenerate');
    return;
  }

  // Remove the last AI response from history
  chatHistory.pop();

  // Get the last user message
  const lastUserMessage = chatHistory[chatHistory.length - 1].content;

  // Clear the message bubble and show loading
  messageElement.textContent = '';

  const messagesContainer = document.getElementById('yugpt-chat-messages');

  // Show typing indicator
  const typingId = addTypingIndicator();

  try {
    // Stream new AI response
    let aiResponse = '';

    // Remove typing indicator before starting
    removeTypingIndicator(typingId);

    for await (const chunk of window.apiService.streamChatMessage(lastUserMessage, currentSummaryContext, chatHistory)) {
      if (chunk.type === 'content') {
        aiResponse += chunk.content;
        updateMessageContent(messageElement, aiResponse);

        // Auto-scroll to bottom
        messagesContainer.scrollTop = messagesContainer.scrollHeight;
      } else if (chunk.type === 'done') {
        console.log('[Chat] Regeneration complete');

        // Add new AI response to history
        chatHistory.push({
          role: 'assistant',
          content: aiResponse
        });
      }
    }
  } catch (error) {
    console.error('[Chat] Regeneration error:', error);
    updateMessageContent(messageElement, '❌ Failed to regenerate. Please try again.');
    removeTypingIndicator(typingId);
  }
}

// ====================================================================
// END AI CHAT FUNCTIONS
// ====================================================================

// Get sidebar visibility state
function isSidebarVisible() {
  if (!sidebarElement) return false;
  return sidebarElement.style.display !== 'none';
}

// Listen for messages from popup
chrome.runtime.onMessage.addListener(function(request, sender, sendResponse) {
  if (request.action === 'getSidebarState') {
    sendResponse({ isVisible: isSidebarVisible() });
  } else if (request.action === 'openSidebar') {
    // Open sidebar and show the empty state with options
    if (sidebarElement) {
      sidebarElement.style.display = 'block';
      // Make sure it's expanded
      const container = sidebarElement.querySelector('.yugpt-container');
      if (container.classList.contains('yugpt-collapsed')) {
        toggleSidebarContent();
      }
      sendResponse({ success: true, isVisible: true });
    } else {
      sendResponse({ success: false, isVisible: false });
    }
  } else if (request.action === 'toggleSidebar') {
    if (sidebarElement) {
      const willBeVisible = sidebarElement.style.display === 'none';
      sidebarElement.style.display = willBeVisible ? 'block' : 'none';
      sendResponse({ success: true, isVisible: willBeVisible });
    } else {
      sendResponse({ success: false, isVisible: false });
    }
  } else if (request.action === 'startSummary') {
    if (sidebarElement) {
      sidebarElement.style.display = 'block';
      startSummarization();
      sendResponse({ success: true, isVisible: true });
    } else {
      sendResponse({ success: false, isVisible: false });
    }
  } else {
    sendResponse({ success: false });
  }
  return true; // Keep the message channel open for async response
});

// START GLOBAL SIDEBAR MONITOR
// This runs continuously and ensures sidebar exists when it should
function startGlobalSidebarMonitor() {
  if (globalSidebarMonitor) {
    return; // Already running
  }

  globalSidebarMonitor = setInterval(() => {
    // Only monitor on video pages
    if (!window.location.href.includes('/watch')) {
      return;
    }

    const secondary = document.querySelector('ytd-watch-flexy #secondary');
    const sidebarExists = document.querySelector('ytd-watch-flexy #yugpt-sidebar');

    // If sidebar exists but is not in #secondary, re-inject
    if (sidebarExists && secondary && !secondary.contains(sidebarExists)) {
      sidebarExists.remove();
      injectSidebar(secondary);
    }

    // If #secondary exists but sidebar doesn't, inject it
    if (secondary && !sidebarExists) {
      injectSidebar(secondary);
      sidebarInjected = true;
    }
  }, 200); // Check every 200ms
}

// Initialize on page load
startGlobalSidebarMonitor();
init();

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
}

window.addEventListener('load', init);
setTimeout(init, 1000);

// Handle YouTube's dynamic page changes (SPA navigation)
let lastUrl = location.href;
let lastVideoId = null;
let navigationTimeout = null;

function handleNavigation(url, source = 'unknown') {
  if (url.includes('/watch')) {
    // Extract video ID from URL
    const videoId = new URLSearchParams(url.split('?')[1]).get('v');

    // Check if this is actually a new video
    if (videoId === lastVideoId && sidebarInjected && sidebarElement && document.contains(sidebarElement)) {
      return;
    }

    lastVideoId = videoId;

    // Reset state for new video
    sidebarInjected = false;
    currentVideoId = null;
    presets = null;
    initAttempts = 0;

    // Remove old sidebar if exists
    if (sidebarElement) {
      sidebarElement.remove();
      sidebarElement = null;
    }

    // Clear any pending navigation
    if (navigationTimeout) {
      clearTimeout(navigationTimeout);
    }

    // Try immediately and with delays
    init();
    navigationTimeout = setTimeout(init, 300);
    setTimeout(init, 1000);
  } else {
    // Not on a video page, remove sidebar
    lastVideoId = null;
    if (sidebarElement) {
      sidebarElement.remove();
      sidebarElement = null;
      sidebarInjected = false;
    }
  }
}

// Method 1: Watch for URL changes via MutationObserver
new MutationObserver(() => {
  const url = location.href;
  if (url !== lastUrl) {
    lastUrl = url;
    handleNavigation(url, 'MutationObserver');
  }
}).observe(document, { subtree: true, childList: true });

// Method 2: Listen to YouTube's native events
document.addEventListener('yt-navigate-finish', function(event) {
  const url = location.href;
  lastUrl = url;
  handleNavigation(url, 'yt-navigate-finish');
});

// Method 3: Watch for pushState/replaceState
const originalPushState = history.pushState;
const originalReplaceState = history.replaceState;

history.pushState = function() {
  originalPushState.apply(this, arguments);
  handleNavigation(location.href, 'pushState');
};

history.replaceState = function() {
  originalReplaceState.apply(this, arguments);
  handleNavigation(location.href, 'replaceState');
};
