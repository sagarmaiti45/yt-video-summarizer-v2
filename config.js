// Configuration for YT Video Summarizer Chrome Extension

const CONFIG = {
  // Backend API URL - Update this after deploying to Railway
  API_BASE_URL: 'http://localhost:3000', // Change to your Railway URL in production

  // API Endpoints
  ENDPOINTS: {
    TRANSCRIPT: '/api/transcript',
    SUMMARY: '/api/summary/generate',
    PRESETS: '/api/summary/presets'
  },

  // Request timeout (ms)
  TIMEOUT: 120000, // 2 minutes for streaming

  // Retry configuration
  RETRY: {
    MAX_ATTEMPTS: 3,
    DELAY: 1000
  }
};

// Export for use in extension
if (typeof module !== 'undefined' && module.exports) {
  module.exports = CONFIG;
}
