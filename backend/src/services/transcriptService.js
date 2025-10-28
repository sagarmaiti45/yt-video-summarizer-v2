import { YoutubeTranscript } from 'youtube-transcript';

/**
 * Extract video ID from YouTube URL
 */
function extractVideoId(url) {
  const patterns = [
    /(?:youtube\.com\/watch\?v=|youtu\.be\/)([^&\n?#]+)/,
    /youtube\.com\/embed\/([^&\n?#]+)/,
    /youtube\.com\/v\/([^&\n?#]+)/
  ];

  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (match) return match[1];
  }

  // If it's already a video ID
  if (/^[a-zA-Z0-9_-]{11}$/.test(url)) {
    return url;
  }

  return null;
}

/**
 * Fetch transcript for a YouTube video with retry logic
 */
export async function getTranscript(videoIdOrUrl, retries = 2) {
  try {
    const videoId = extractVideoId(videoIdOrUrl);

    if (!videoId) {
      throw new Error('Invalid YouTube video ID or URL');
    }

    console.log(`Fetching transcript for video: ${videoId}`);

    // Try fetching transcript with multiple language preferences
    let transcriptData;
    try {
      // Try default (usually auto-generated or user's language)
      transcriptData = await YoutubeTranscript.fetchTranscript(videoId, {
        lang: 'en'
      });
    } catch (langError) {
      console.log('English transcript not found, trying without language preference...');
      // If English fails, try without language specification
      transcriptData = await YoutubeTranscript.fetchTranscript(videoId);
    }

    if (!transcriptData || transcriptData.length === 0) {
      throw new Error('No transcript available for this video');
    }

    console.log(`Transcript fetched successfully: ${transcriptData.length} segments`);

    // Format transcript with timestamps
    const formattedTranscript = transcriptData.map(item => ({
      timestamp: formatTimestamp(item.offset),
      seconds: Math.floor(item.offset / 1000),
      text: item.text
    }));

    // Also provide full text
    const fullText = transcriptData.map(item => item.text).join(' ');

    return {
      videoId,
      transcript: formattedTranscript,
      fullText,
      duration: transcriptData[transcriptData.length - 1]?.offset || 0
    };

  } catch (error) {
    console.error('Transcript error:', error);

    // Retry logic for transient failures
    if (retries > 0 && !error.message.includes('Transcript is disabled')) {
      console.log(`Retrying... (${retries} attempts left)`);
      await new Promise(resolve => setTimeout(resolve, 1000)); // Wait 1 second
      return getTranscript(videoIdOrUrl, retries - 1);
    }

    // Better error messages
    if (error.message.includes('Could not find captions') ||
        error.message.includes('Transcript is disabled')) {
      throw new Error('No transcript/captions available for this video. The video may not have captions enabled.');
    }

    if (error.message.includes('Video unavailable')) {
      throw new Error('Video is unavailable, private, or deleted');
    }

    if (error.message.includes('Too Many Requests')) {
      throw new Error('Rate limit exceeded. Please try again in a few moments.');
    }

    throw new Error(error.message || 'Failed to fetch transcript. The video may not have captions available.');
  }
}

/**
 * Format milliseconds to MM:SS or HH:MM:SS
 */
function formatTimestamp(milliseconds) {
  const totalSeconds = Math.floor(milliseconds / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}
