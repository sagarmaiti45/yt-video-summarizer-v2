// Popup functionality
document.addEventListener('DOMContentLoaded', function() {
  const summarizeBtn = document.getElementById('summarize-btn');
  const viewSidebarBtn = document.getElementById('view-sidebar-btn');
  const settingsBtn = document.getElementById('settings-btn');
  const helpBtn = document.getElementById('help-btn');

  // Check if we're on a YouTube video page
  chrome.tabs.query({ active: true, currentWindow: true }, function(tabs) {
    const currentTab = tabs[0];
    const isYouTube = currentTab.url && currentTab.url.includes('youtube.com/watch');

    if (isYouTube) {
      updateStatus('Ready to summarize', 'Click the button below to start');
      // Check sidebar visibility state
      chrome.tabs.sendMessage(tabs[0].id, { action: 'getSidebarState' }, function(response) {
        if (chrome.runtime.lastError) {
          console.error('Error:', chrome.runtime.lastError);
          return;
        }
        if (response && response.isVisible !== undefined) {
          updateSidebarButton(response.isVisible);
        }
      });
    } else {
      updateStatus('Not on YouTube', 'Navigate to a YouTube video to use this extension');
      summarizeBtn.disabled = true;
      viewSidebarBtn.disabled = true;
    }
  });

  // Summarize button click - redirect to sidebar
  summarizeBtn.addEventListener('click', function() {
    chrome.tabs.query({ active: true, currentWindow: true }, function(tabs) {
      chrome.tabs.sendMessage(tabs[0].id, { action: 'openSidebar' }, function(response) {
        if (chrome.runtime.lastError) {
          console.error('Error:', chrome.runtime.lastError);
          return;
        }
        window.close();
      });
    });
  });

  // View sidebar button click
  viewSidebarBtn.addEventListener('click', function() {
    chrome.tabs.query({ active: true, currentWindow: true }, function(tabs) {
      chrome.tabs.sendMessage(tabs[0].id, { action: 'toggleSidebar' }, function(response) {
        if (chrome.runtime.lastError) {
          console.error('Error:', chrome.runtime.lastError);
          return;
        }
        if (response && response.isVisible !== undefined) {
          updateSidebarButton(response.isVisible);
        }
      });
    });
  });

  // Settings button click
  settingsBtn.addEventListener('click', function() {
    // TODO: Open settings page
    console.log('Settings clicked');
  });

  // Help button click
  helpBtn.addEventListener('click', function() {
    // TODO: Open help/documentation
    console.log('Help clicked');
  });
});

function updateStatus(title, subtitle) {
  const statusTitle = document.querySelector('.status-title');
  const statusSubtitle = document.querySelector('.status-subtitle');

  if (statusTitle) statusTitle.textContent = title;
  if (statusSubtitle) statusSubtitle.textContent = subtitle;
}

function updateSidebarButton(isVisible) {
  const viewSidebarBtn = document.getElementById('view-sidebar-btn');
  const btnText = viewSidebarBtn.querySelector('span');

  if (isVisible) {
    btnText.textContent = 'Close Sidebar';
  } else {
    btnText.textContent = 'Open Sidebar';
  }
}
