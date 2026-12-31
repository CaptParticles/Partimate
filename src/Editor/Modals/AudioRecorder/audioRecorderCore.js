/*
 * Partimate built-in microphone recorder — core logic.
 *
 * This module intentionally has no React or DOM dependencies at import time so the
 * recording state machine, MIME type selection, timing accumulation, WAV encoding
 * and filename generation can all be unit tested in isolation.
 */

export const RECORDER_STATES = Object.freeze({
  IDLE: 'idle',
  STARTING: 'starting',
  RECORDING: 'recording',
  PAUSED: 'paused',
  FINISHED: 'finished',
  ERROR: 'error',
});

export const RECORDER_STATUS = Object.freeze({
  IDLE: 'idle',
  REQUESTING: 'requesting',
  RECORDING: 'recording',
  PAUSED: 'paused',
  RECORDED: 'recorded',
  SAVING: 'saving',
  NO_SUPPORT: 'no-support',
  NO_DEVICE: 'no-device',
  PERMISSION_DENIED: 'permission-denied',
  DEVICE_BUSY: 'device-busy',
  RECORD_FAILED: 'record-failed',
  EMPTY: 'empty',
  IMPORT_FAILED: 'import-failed',
});

/**
 * MIME types to probe with MediaRecorder.isTypeSupported, in order of preference.
 * WAV (uncompressed PCM) is preferred whenever the browser can produce it because
 * Partimate's SoundAsset pipeline (Howler, waveform generator, .wick export) was
 * built around MP3/OGG/WAV. Every other candidate is a real compressed audio format
 * that browsers can record and that Howler/BufferSource can decode back.
 */
export const PREFERRED_AUDIO_MIME_TYPES = [
  // Chrome, Edge, Firefox (recent) can record raw PCM in WAV.
  'audio/wav',
  'audio/wave',
  'audio/x-wav',
  'audio/vnd.wave',
  // Safari (desktop + iOS 14.3+) and Chrome/Android.
  'audio/mp4',
  'audio/mp4;codecs=mp4a.40.2',
  'audio/x-m4a',
  // Chrome, Edge, Android WebView, Firefox 115+.
  'audio/webm',
  'audio/webm;codecs=opus',
  // Firefox (older), some Android browsers.
  'audio/ogg',
  'audio/ogg;codecs=opus',
  // Safari < 14.3
  'audio/x-caf',
];

/**
 * Returns the first MIME type supported by the given MediaRecorder constructor.
 * Falls back to an empty string, which tells MediaRecorder to use the browser's
 * own default container (and lets us detect the produced type from record.mimeType).
 *
 * @param {Function|null} MediaRecorderCtor
 * @param {string[]} [candidates]
 * @returns {string}
 */
export function pickPreferredMimeType(MediaRecorderCtor, candidates = PREFERRED_AUDIO_MIME_TYPES) {
  if (typeof MediaRecorderCtor !== 'function') return '';
  if (typeof MediaRecorderCtor.isTypeSupported !== 'function') return '';
  for (let i = 0; i < candidates.length; i++) {
    try {
      if (MediaRecorderCtor.isTypeSupported(candidates[i])) return candidates[i];
    } catch (_) {
      // Some browsers throw for unknown types instead of returning false.
    }
  }
  return '';
}

/**
 * Normalizes a raw MIME type (as reported by MediaRecorder.mimeType) into
 * { mimeType, fileExtension } that Partimate's SoundAsset pipeline understands.
 *
 * @param {string} rawType
 * @returns {{mimeType: string, fileExtension: string}}
 */
export function normalizeAudioMimeType(rawType) {
  const raw = (rawType || '').split(';')[0].trim().toLowerCase();

  if (!raw) {
    // MediaRecorder did not report a type. Default to WAV since the WAV fallback
    // path produces the bytes whenever no container type is reported.
    return { mimeType: 'audio/wav', fileExtension: 'wav' };
  }
  if (raw === 'audio/wav' || raw === 'audio/wave' || raw === 'audio/x-wav' || raw === 'audio/vnd.wave') {
    return { mimeType: 'audio/wav', fileExtension: 'wav' };
  }
  if (raw === 'audio/mp4' || raw === 'audio/x-m4a' || raw === 'audio/m4a') {
    // Partimate's built-in library uses .ogg/.wav/.mp3 names; MP4 audio is AAC-in-MP4.
    // Keep the real `audio/mp4` MIME type (the bytes really are MP4/AAC) and use the .m4a extension.
    return { mimeType: 'audio/mp4', fileExtension: 'm4a' };
  }
  if (raw === 'audio/webm' || raw === 'video/webm') {
    return { mimeType: 'audio/webm', fileExtension: 'webm' };
  }
  if (raw === 'audio/ogg' || raw === 'video/ogg') {
    return { mimeType: 'audio/ogg', fileExtension: 'ogg' };
  }
  if (raw === 'audio/mpeg' || raw === 'audio/mp3') {
    return { mimeType: 'audio/mpeg', fileExtension: 'mp3' };
  }
  if (raw === 'audio/x-caf') {
    return { mimeType: 'audio/x-caf', fileExtension: 'caf' };
  }
  if (raw.startsWith('audio/')) {
    const ext = raw.split('/')[1].split('+')[0] || 'webm';
    return { mimeType: raw, fileExtension: ext };
  }
  // Unknown container — still most likely a recognized audio recording; use webm/ogg-safe fallback.
  return { mimeType: 'audio/webm', fileExtension: 'webm' };
}

/**
 * Maps navigator.mediaDevices.getUserMedia errors + feature detection to status codes.
 *
 * @param {Error|null} error
 * @returns {string}
 */
export function classifyMicrophoneError(error) {
  const name = error && error.name;
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return RECORDER_STATUS.PERMISSION_DENIED;
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return RECORDER_STATUS.NO_DEVICE;
  }
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
    return RECORDER_STATUS.DEVICE_BUSY;
  }
  if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
    return RECORDER_STATUS.NO_DEVICE;
  }
  return RECORDER_STATUS.RECORD_FAILED;
}

/**
 * Returns the user facing message for a status. Used by the modal for the status bar
 * and for error panels.
 */
export function getStatusMessage(status, state) {
  switch (status) {
    case RECORDER_STATUS.IDLE: return 'Ready to record';
    case RECORDER_STATUS.REQUESTING: return 'Requesting microphone access…';
    case RECORDER_STATUS.RECORDING: return 'Recording…';
    case RECORDER_STATUS.PAUSED: return 'Paused';
    case RECORDER_STATUS.RECORDED: return 'Recording complete';
    case RECORDER_STATUS.SAVING: return 'Saving recording…';
    case RECORDER_STATUS.NO_SUPPORT: return 'Audio recording is not supported in this browser.';
    case RECORDER_STATUS.NO_DEVICE: return 'No microphone was found on this device.';
    case RECORDER_STATUS.PERMISSION_DENIED: return 'Microphone access was denied. Allow microphone access in your browser and try again.';
    case RECORDER_STATUS.DEVICE_BUSY: return 'The microphone is in use by another application or could not be started.';
    case RECORDER_STATUS.RECORD_FAILED: return 'Something went wrong while recording. Please try again.';
    case RECORDER_STATUS.EMPTY: return 'No audio was captured. Record for a moment, then press OK.';
    case RECORDER_STATUS.IMPORT_FAILED: return 'Could not save the recording. Press OK to try again.';
    default: {
      if (state === RECORDER_STATES.RECORDING) return 'Recording…';
      if (state === RECORDER_STATES.PAUSED) return 'Paused';
      if (state === RECORDER_STATES.FINISHED) return 'Recording complete';
      if (state === RECORDER_STATES.ERROR) return 'Recording was interrupted.';
      return 'Ready to record';
    }
  }
}

/**
 * Correctly tracks the "recording clock" for a multi-segment recording.
 *
 * While active, elapsed time accumulates. Session start/stop timestamps let us:
 *   - close a live segment before pausing or finishing,
 *   - discard a segment that never produced chunks (permission prompt, etc.),
 *   - keep the timer frozen while paused.
 */
export function createRecordingClock(now = () => Date.now()) {
  let accumulated = 0;
  let segmentStart = null;

  return {
    /** Starts a new accumulating segment if one is not already open. */
    start() {
      if (segmentStart === null) segmentStart = now();
    },
    /** Closes the open segment and returns the total elapsed time in ms. */
    stop() {
      if (segmentStart !== null) {
        accumulated += Math.max(0, now() - segmentStart);
        segmentStart = null;
      }
      return accumulated;
    },
    /** Closes and discards the open segment (e.g. a failed recorder start). */
    cancelSegment() {
      segmentStart = null;
      return accumulated;
    },
    /** Clears everything to zero. */
    reset() {
      accumulated = 0;
      segmentStart = null;
    },
    /** Current elapsed time in ms. */
    elapsed() {
      if (segmentStart === null) return accumulated;
      return accumulated + Math.max(0, now() - segmentStart);
    },
    /** True if any time was recorded or is currently recording. */
    hasTime() {
      return this.elapsed() > 0;
    },
  };
}

/**
 * Formats milliseconds as MM:SS (padded). Hours are compressed into minutes
 * (e.g. 61:05) which is far more readable than an hour counter for recorder UIs.
 */
export function formatElapsedTime(ms) {
  const totalSeconds = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return String(minutes).padStart(2, '0') + ':' + String(seconds).padStart(2, '0');
}

/**
 * Generates the next default recording file name (without extension).
 * Looks at all existing asset names and returns "Recording N" where N is one
 * greater than the highest Recording number already present.
 *
 * @param {Array<{name?: string}>} existingAssets
 * @param {string} [prefix]
 * @returns {string}
 */
export function generateRecordingName(existingAssets = [], prefix = 'Recording') {
  let max = 0;
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('^' + escaped + '\\s+(\\d+)(?:\\.[^.]+)?$', 'i');
  (existingAssets || []).forEach(asset => {
    const name = (asset && (asset.name || asset.filename)) || '';
    const match = String(name).match(re);
    if (match) {
      const n = parseInt(match[1], 10);
      if (Number.isFinite(n) && n > max) max = n;
    }
  });
  return prefix + ' ' + (max + 1);
}

/**
 * Returns the first free "Recording N.ext" filename given existing asset names.
 */
export function generateRecordingFileName(existingAssets = [], fileExtension = 'wav', prefix = 'Recording') {
  const base = generateRecordingName(existingAssets, prefix);
  return base + '.' + fileExtension;
}

/**
 * Estimates whether a recording contains any usable audio.
 * Browsers can produce tiny metadata-only blobs when a recording is stopped immediately.
 */
export function isUsableRecording(blob, elapsedMs) {
  if (!blob || !blob.size) return false;
  // A recording shorter than 50ms or under 10 bytes has no audio.
  if (elapsedMs !== undefined && elapsedMs < 50) return false;
  if (blob.size < 10) return false;
  return true;
}

// ---------------------------------------------------------------------------
// WAV encoding. Used as a universal fallback for browsers where MediaRecorder
// cannot produce a container Partimate's playback pipeline can decode.
// ---------------------------------------------------------------------------

/**
 * Encodes mono 16-bit PCM Float32 samples into a standard RIFF/WAVE ArrayBuffer.
 *
 * @param {Float32Array[]} channels - array of channel sample buffers (all equal length)
 * @param {number} sampleRate
 * @returns {ArrayBuffer}
 */
export function encodeWav(channels, sampleRate) {
  const numChannels = Math.max(1, channels.length);
  const numFrames = channels[0] ? channels[0].length : 0;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = numFrames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeString = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // bits per sample
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let c = 0; c < numChannels; c++) {
      const sample = channels[c] ? channels[c][i] : 0;
      const clamped = Math.max(-1, Math.min(1, sample));
      // 16-bit signed little endian
      view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7FFF, true);
      offset += 2;
    }
  }

  return buffer;
}

/**
 * Merges an array of Float32Array chunks into a single Float32Array.
 */
export function concatFloat32Arrays(chunks) {
  let total = 0;
  for (let i = 0; i < chunks.length; i++) total += chunks[i].length;
  const merged = new Float32Array(total);
  let offset = 0;
  for (let i = 0; i < chunks.length; i++) {
    merged.set(chunks[i], offset);
    offset += chunks[i].length;
  }
  return merged;
}

/**
 * Concatenates Blob parts into a single Blob of the given MIME type.
 */
export function combineBlobs(parts, type) {
  try {
    return new Blob(parts, { type });
  } catch (_) {
    // Some very old engines fail on Blob constructor with options — retry with type only.
    return new Blob(parts);
  }
}

/**
 * Microphone recording is a beta feature that is only enabled on the test deployment
 * (or when explicitly requested via REACT_APP_ENABLE_AUDIO_RECORDER=true). Production
 * builds keep the microphone entry points hidden.
 */
export function isAudioRecorderEnabled(env) {
  const envObj = env || {
    PUBLIC_URL: process.env.PUBLIC_URL,
    REACT_APP_ENABLE_AUDIO_RECORDER: process.env.REACT_APP_ENABLE_AUDIO_RECORDER,
  };
  if (envObj.REACT_APP_ENABLE_AUDIO_RECORDER === 'true') return true;
  if (envObj.REACT_APP_ENABLE_AUDIO_RECORDER === 'false') return false;
  const publicUrl = envObj.PUBLIC_URL || '';
  return /(^|\/)test\/?$/.test(publicUrl);
}
