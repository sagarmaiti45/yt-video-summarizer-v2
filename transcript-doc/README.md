# YouTube Transcript Extractor - Complete Documentation

Two methods to extract YouTube video transcripts with clean JSON output:

## 🎯 Quick Overview

| Method | Script | Speed | Works Without Subtitles | Use Case |
|--------|--------|-------|------------------------|----------|
| **API Method** | `youtube-sub-transcript.py` | ⚡ Ultra Fast (<1s) | ❌ No | Videos with existing subtitles |
| **Whisper AI** | `whisper_transcript.py` | 🐌 Slow (1-5min) | ✅ Yes | Videos without subtitles |

---

## 📋 Method 1: API-Based (YouTube Subtitles)

### Script: `youtube-sub-transcript.py`

**Best for**: Videos with existing subtitles (manual or auto-generated)

### Usage:
```bash
python3 youtube-sub-transcript.py VIDEO_ID_OR_URL [LANGUAGE]
```

### Examples:
```bash
# With video ID
python3 youtube-sub-transcript.py "dQw4w9WgXcQ"

# With full URL
python3 youtube-sub-transcript.py "https://www.youtube.com/watch?v=dQw4w9WgXcQ"

# With specific language
python3 youtube-sub-transcript.py "dQw4w9WgXcQ" "en"
```

### Success Response Example:
```json
{
  "success": true,
  "video_id": "dQw4w9WgXcQ",
  "language": "en",
  "is_generated": true,
  "transcript": [
    {
      "text": "We're no strangers to love",
      "start": 0.0,
      "duration": 3.5
    },
    {
      "text": "You know the rules and so do I",
      "start": 3.5,
      "duration": 4.2
    }
  ],
  "total_segments": 2
}
```

### Response Fields:
| Field | Type | Description |
|-------|------|-------------|
| `success` | boolean | `true` if transcript retrieved successfully |
| `video_id` | string | YouTube video ID |
| `language` | string | Language code (e.g., "en", "es", "ja") |
| `is_generated` | boolean | `true` = auto-generated, `false` = manual subtitles |
| `transcript` | array | Array of transcript segments |
| `transcript[].text` | string | Transcript text for this segment |
| `transcript[].start` | float | Start time in seconds |
| `transcript[].duration` | float | Duration of segment in seconds |
| `total_segments` | integer | Total number of segments |

### Error Response Example:
```json
{
  "success": false,
  "error": "\nCould not retrieve a transcript for the video https://www.youtube.com/watch?v=CHSnz0bCaUk! This is most likely caused by:\n\nSubtitles are disabled for this video",
  "video_id": "CHSnz0bCaUk"
}
```

### Error Response Fields:
| Field | Type | Description |
|-------|------|-------------|
| `success` | boolean | `false` when transcript retrieval fails |
| `error` | string | Detailed error message |
| `video_id` | string | Video ID that was attempted |

### Common Error Reasons:
- ❌ Subtitles are disabled for this video
- ❌ Video is no longer available
- ❌ Invalid video ID
- ❌ Video is private or restricted
- ❌ Network/API errors

### Integration Example (Node.js/JavaScript):
```javascript
const { exec } = require('child_process');
const util = require('util');
const execPromise = util.promisify(exec);

async function getTranscriptAPI(videoUrl) {
    try {
        const { stdout } = await execPromise(
            `python3 youtube-sub-transcript.py "${videoUrl}"`
        );
        const result = JSON.parse(stdout);

        if (result.success) {
            // Extract full text
            const fullText = result.transcript
                .map(seg => seg.text)
                .join(' ');

            console.log('Language:', result.language);
            console.log('Total segments:', result.total_segments);
            console.log('Full transcript:', fullText);
            return result;
        } else {
            console.error('Failed:', result.error);
            return null;
        }
    } catch (error) {
        console.error('Execution error:', error);
        return null;
    }
}

// Usage
getTranscriptAPI('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
```

---

## 🤖 Method 2: Whisper AI (Speech-to-Text)

### Script: `whisper_transcript.py`

**Best for**: Videos WITHOUT subtitles (uses AI to transcribe audio)

⚠️ **IMPORTANT**: Requires Python 3.10+ and runs slower (1-5 minutes per video)

### Usage:
```bash
./venv/bin/python3 whisper_transcript.py VIDEO_URL [MODEL_SIZE]
```

### Model Sizes:
| Model | Speed | Accuracy | RAM Usage | Best For |
|-------|-------|----------|-----------|----------|
| `tiny` | ⚡⚡⚡ Fastest | ⭐⭐ Low | ~1GB | Quick tests, short videos |
| `base` | ⚡⚡ Fast | ⭐⭐⭐ Good | ~1GB | **Default - balanced** |
| `small` | ⚡ Medium | ⭐⭐⭐⭐ High | ~2GB | Better accuracy needed |
| `medium` | 🐌 Slow | ⭐⭐⭐⭐⭐ Very High | ~5GB | Professional use |
| `large` | 🐌🐌 Very Slow | ⭐⭐⭐⭐⭐ Best | ~10GB | Maximum accuracy |

### Examples:
```bash
# Use base model (default - recommended)
./venv/bin/python3 whisper_transcript.py "https://www.youtube.com/watch?v=jNQXAC9IVRw"

# Use tiny model (fastest)
./venv/bin/python3 whisper_transcript.py "https://www.youtube.com/watch?v=jNQXAC9IVRw" tiny

# Use small model (better accuracy)
./venv/bin/python3 whisper_transcript.py "https://www.youtube.com/watch?v=jNQXAC9IVRw" small
```

### Success Response Example:
```json
{
  "success": true,
  "transcript": [
    {
      "text": "Alright so here we are one of the elephants.",
      "start": 0.0,
      "duration": 4.0
    },
    {
      "text": "Cool thing for these guys is that they have really really long trunks and that's cool.",
      "start": 4.0,
      "duration": 10.0
    },
    {
      "text": "And that's pretty much all there is to say.",
      "start": 14.0,
      "duration": 4.0
    }
  ],
  "language": "en",
  "total_segments": 3,
  "video_id": "jNQXAC9IVRw",
  "method": "whisper",
  "model": "tiny"
}
```

### Response Fields:
| Field | Type | Description |
|-------|------|-------------|
| `success` | boolean | `true` if transcription succeeded |
| `transcript` | array | Array of transcript segments |
| `transcript[].text` | string | Transcribed text for this segment |
| `transcript[].start` | float | Start time in seconds |
| `transcript[].duration` | float | Duration of segment in seconds |
| `language` | string | Auto-detected language code |
| `total_segments` | integer | Total number of segments |
| `video_id` | string | YouTube video ID |
| `method` | string | Always "whisper" |
| `model` | string | Model size used (e.g., "tiny", "base") |

### Error Response Example:
```json
{
  "success": false,
  "error": "Failed to download audio: HTTP Error 404: Not Found",
  "video_id": "INVALID_ID",
  "method": "whisper"
}
```

### Error Response Fields:
| Field | Type | Description |
|-------|------|-------------|
| `success` | boolean | `false` when transcription fails |
| `error` | string | Detailed error message |
| `video_id` | string | Video ID that was attempted |
| `method` | string | Always "whisper" |

### Integration Example (Node.js/JavaScript):
```javascript
const { exec } = require('child_process');
const util = require('util');
const execPromise = util.promisify(exec);

async function getTranscriptWhisper(videoUrl, model = 'base') {
    try {
        console.log('Starting Whisper transcription (this may take 1-5 minutes)...');

        const { stdout } = await execPromise(
            `./venv/bin/python3 whisper_transcript.py "${videoUrl}" ${model}`,
            { maxBuffer: 1024 * 1024 * 10 } // 10MB buffer for large outputs
        );

        const result = JSON.parse(stdout);

        if (result.success) {
            // Extract full text
            const fullText = result.transcript
                .map(seg => seg.text)
                .join(' ');

            console.log('Language detected:', result.language);
            console.log('Model used:', result.model);
            console.log('Total segments:', result.total_segments);
            console.log('Full transcript:', fullText);
            return result;
        } else {
            console.error('Transcription failed:', result.error);
            return null;
        }
    } catch (error) {
        console.error('Execution error:', error);
        return null;
    }
}

// Usage
getTranscriptWhisper('https://www.youtube.com/watch?v=jNQXAC9IVRw', 'tiny');
```

---

## 🔄 Smart Integration Strategy

### Fallback Pattern (Try API first, then Whisper):

```javascript
async function getTranscriptSmart(videoUrl) {
    console.log('Attempting API method first...');

    // Try API method first (fast)
    let result = await getTranscriptAPI(videoUrl);

    if (result && result.success) {
        console.log('✅ Got transcript from API');
        return result;
    }

    // API failed, try Whisper (slower but works without subtitles)
    console.log('⚠️ API failed. Falling back to Whisper AI...');
    result = await getTranscriptWhisper(videoUrl, 'tiny');

    if (result && result.success) {
        console.log('✅ Got transcript from Whisper');
        return result;
    }

    console.error('❌ Both methods failed');
    return null;
}

// Usage
getTranscriptSmart('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
```

### Response Normalization:

Both methods return similar structures, but you may want to normalize them:

```javascript
function normalizeTranscript(result) {
    if (!result || !result.success) return null;

    return {
        success: true,
        videoId: result.video_id,
        language: result.language,
        method: result.method || 'api',
        isGenerated: result.is_generated !== undefined ? result.is_generated : true,
        segments: result.transcript.map(seg => ({
            text: seg.text,
            start: seg.start,
            duration: seg.duration,
            end: seg.start + seg.duration
        })),
        fullText: result.transcript.map(seg => seg.text).join(' '),
        totalSegments: result.total_segments
    };
}

// Usage
const rawResult = await getTranscriptAPI(videoUrl);
const normalized = normalizeTranscript(rawResult);
console.log(normalized.fullText);
```

---

## 📦 Installation

### Requirements:

**For API Method** (`youtube-sub-transcript.py`):
- Python 3.6+
- youtube-transcript-api >= 1.2.0

**For Whisper Method** (`whisper_transcript.py`):
- Python 3.10+ (3.12 recommended)
- yt-dlp >= 2023.10.13
- openai-whisper >= 20231117
- ffmpeg (system dependency)

### Setup Steps:

#### 1. Create virtual environment (Python 3.10+):
```bash
# macOS with Homebrew Python 3.12
/opt/homebrew/bin/python3.12 -m venv venv

# Or if python3 is already 3.10+
python3 -m venv venv
```

#### 2. Install Python dependencies:
```bash
# Install in virtual environment
./venv/bin/pip install -r requirements.txt
```

#### 3. Install ffmpeg (required for Whisper):

**macOS:**
```bash
brew install ffmpeg
```

**Ubuntu/Debian:**
```bash
sudo apt update && sudo apt install ffmpeg
```

**Windows:**
```bash
# Using chocolatey
choco install ffmpeg

# Or download from: https://ffmpeg.org/download.html
```

---

## 🧪 Testing

### Test API Method:
```bash
# Test with video that has subtitles
python3 youtube-sub-transcript.py "dQw4w9WgXcQ"

# Test with video without subtitles (will fail)
python3 youtube-sub-transcript.py "CHSnz0bCaUk"

# Test with full URL
python3 youtube-sub-transcript.py "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
```

### Test Whisper Method:
```bash
# Test with short video (works even without subtitles)
./venv/bin/python3 whisper_transcript.py "https://www.youtube.com/watch?v=jNQXAC9IVRw" tiny

# Test with base model
./venv/bin/python3 whisper_transcript.py "https://www.youtube.com/watch?v=jNQXAC9IVRw" base
```

---

## 📊 Performance Comparison

| Aspect | API Method | Whisper Method |
|--------|-----------|----------------|
| **Speed** | < 1 second | 1-5 minutes |
| **Accuracy** | Depends on YouTube captions | Very high (with good models) |
| **Works without subtitles** | ❌ No | ✅ Yes |
| **CPU Usage** | Minimal | High |
| **RAM Usage** | < 50MB | 1-10GB (model dependent) |
| **Cost** | Free | Free (but compute intensive) |
| **Network Usage** | Minimal | Downloads full audio |
| **Language Detection** | Automatic | Automatic |
| **Timestamps** | Precise | Good |

---

## 🎯 When to Use Each Method

### Use API Method (`youtube-sub-transcript.py`) when:
- ✅ Video has subtitles/captions available
- ✅ Speed is critical (< 1 second response)
- ✅ Minimal server resources
- ✅ Processing many videos quickly
- ✅ Hosted on serverless/low-resource environment

### Use Whisper Method (`whisper_transcript.py`) when:
- ✅ Video has NO subtitles/captions
- ✅ Maximum accuracy is required
- ✅ You have sufficient compute resources
- ✅ Processing time is acceptable (1-5 minutes)
- ✅ Auto-generated captions aren't accurate enough

---

## 💡 Best Practices

### 1. **Caching**:
```javascript
// Cache transcripts to avoid repeated processing
const cache = new Map();

async function getCachedTranscript(videoUrl) {
    if (cache.has(videoUrl)) {
        return cache.get(videoUrl);
    }

    const result = await getTranscriptSmart(videoUrl);
    if (result) {
        cache.set(videoUrl, result);
    }
    return result;
}
```

### 2. **Timeout Handling**:
```javascript
async function getTranscriptWithTimeout(videoUrl, timeoutMs = 300000) {
    return Promise.race([
        getTranscriptWhisper(videoUrl, 'tiny'),
        new Promise((_, reject) =>
            setTimeout(() => reject(new Error('Timeout')), timeoutMs)
        )
    ]);
}
```

### 3. **Error Handling**:
```javascript
async function safeGetTranscript(videoUrl) {
    try {
        const result = await getTranscriptSmart(videoUrl);
        if (!result || !result.success) {
            throw new Error(result?.error || 'Unknown error');
        }
        return result;
    } catch (error) {
        console.error('Transcript error:', error.message);
        return {
            success: false,
            error: error.message,
            video_id: extractVideoId(videoUrl)
        };
    }
}
```

---

## 🔧 Common Issues & Solutions

### Issue: "Subtitles are disabled"
**Solution**: Use Whisper method instead of API method

### Issue: "Python 3.9 deprecated warning"
**Solution**: Use virtual environment with Python 3.10+
```bash
./venv/bin/python3 whisper_transcript.py VIDEO_URL
```

### Issue: "ffmpeg not found"
**Solution**: Install ffmpeg
```bash
brew install ffmpeg  # macOS
```

### Issue: Whisper too slow
**Solution**: Use smaller model (tiny or base)
```bash
./venv/bin/python3 whisper_transcript.py VIDEO_URL tiny
```

### Issue: Out of memory
**Solution**: Use smaller Whisper model or increase server RAM

---

## 📝 License & Credits

- **youtube-transcript-api**: https://github.com/jdepoix/youtube-transcript-api
- **OpenAI Whisper**: https://github.com/openai/whisper
- **yt-dlp**: https://github.com/yt-dlp/yt-dlp

---

## 🆘 Support

For issues with:
- **YouTube Transcript API**: https://github.com/jdepoix/youtube-transcript-api/issues
- **Whisper**: https://github.com/openai/whisper/issues
- **yt-dlp**: https://github.com/yt-dlp/yt-dlp/issues
