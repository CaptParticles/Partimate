/*
 * Unit tests for the audio recorder core logic (no DOM / microphone required).
 */

import {
  RECORDER_STATES,
  RECORDER_STATUS,
  PREFERRED_AUDIO_MIME_TYPES,
  pickPreferredMimeType,
  normalizeAudioMimeType,
  classifyMicrophoneError,
  getStatusMessage,
  createRecordingClock,
  formatElapsedTime,
  generateRecordingName,
  generateRecordingFileName,
  isUsableRecording,
  encodeWav,
  concatFloat32Arrays,
  combineBlobs,
  isAudioRecorderEnabled,
} from './audioRecorderCore';

describe('pickPreferredMimeType', () => {
  // Helper: build a fake MediaRecorder constructor whose static isTypeSupported
  // accepts exactly the provided types.
  const makeMediaRecorder = (supported) => {
    function FakeMediaRecorder() {}
    FakeMediaRecorder.isTypeSupported = (t) => supported.indexOf(t) !== -1;
    return FakeMediaRecorder;
  };

  test('returns the first supported candidate in preference order', () => {
    const supported = ['audio/webm;codecs=opus', 'audio/webm'];
    expect(pickPreferredMimeType(makeMediaRecorder(supported))).toBe('audio/webm');
  });

  test('selects codec-suffixed candidates when the browser only supports that form', () => {
    const supported = ['audio/webm;codecs=opus'];
    expect(pickPreferredMimeType(makeMediaRecorder(supported))).toBe('audio/webm;codecs=opus');
  });

  test('prefers audio/wav when the browser can record it', () => {
    const supported = ['audio/wav', 'audio/webm'];
    expect(pickPreferredMimeType(makeMediaRecorder(supported))).toBe('audio/wav');
  });

  test('prefers audio/mp4 for Safari before falling back to webm', () => {
    const supported = ['audio/mp4', 'audio/webm'];
    expect(pickPreferredMimeType(makeMediaRecorder(supported))).toBe('audio/mp4');
  });

  test('prefers plain audio/webm over codec-suffixed audio/webm (base type first)', () => {
    const supported = ['audio/webm', 'audio/webm;codecs=opus'];
    expect(pickPreferredMimeType(makeMediaRecorder(supported))).toBe('audio/webm');
  });

  test('returns empty string when nothing is supported', () => {
    expect(pickPreferredMimeType(makeMediaRecorder([]))).toBe('');
  });

  test('returns empty string for missing constructor or missing static', () => {
    expect(pickPreferredMimeType(null)).toBe('');
    expect(pickPreferredMimeType(undefined)).toBe('');
    expect(pickPreferredMimeType(function MediaRecorder() {})).toBe('');
  });

  test('survives isTypeSupported throwing', () => {
    function ThrowingMediaRecorder() {}
    ThrowingMediaRecorder.isTypeSupported = (t) => {
      if (t === 'audio/wav') throw new Error('bad type');
      return t === 'audio/ogg;codecs=opus';
    };
    expect(pickPreferredMimeType(ThrowingMediaRecorder)).toBe('audio/ogg;codecs=opus');
  });

  test('all preferred types are real audio MIME types', () => {
    PREFERRED_AUDIO_MIME_TYPES.forEach(t => expect(t.startsWith('audio/')).toBe(true));
  });
});

describe('normalizeAudioMimeType', () => {
  test.each([
    ['audio/wav', 'audio/wav', 'wav'],
    ['audio/wave', 'audio/wav', 'wav'],
    ['audio/x-wav', 'audio/wav', 'wav'],
    ['audio/mp4', 'audio/mp4', 'm4a'],
    ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'm4a'],
    ['audio/webm', 'audio/webm', 'webm'],
    ['audio/webm;codecs=opus', 'audio/webm', 'webm'],
    ['audio/ogg', 'audio/ogg', 'ogg'],
    ['audio/ogg;codecs=opus', 'audio/ogg', 'ogg'],
    ['audio/mpeg', 'audio/mpeg', 'mp3'],
    ['audio/x-caf', 'audio/x-caf', 'caf'],
  ])('normalizes %s -> %s (.%s)', (raw, mimeType, ext) => {
    const normalized = normalizeAudioMimeType(raw);
    expect(normalized.mimeType).toBe(mimeType);
    expect(normalized.fileExtension).toBe(ext);
  });

  test('empty type defaults to wav', () => {
    expect(normalizeAudioMimeType('')).toEqual({ mimeType: 'audio/wav', fileExtension: 'wav' });
    expect(normalizeAudioMimeType(undefined)).toEqual({ mimeType: 'audio/wav', fileExtension: 'wav' });
  });

  test('case is normalized', () => {
    expect(normalizeAudioMimeType('AUDIO/MP4').mimeType).toBe('audio/mp4');
  });

  test('unknown audio subtype keeps the raw mime but still yields an extension', () => {
    const n = normalizeAudioMimeType('audio/opus');
    expect(n.mimeType).toBe('audio/opus');
    expect(n.fileExtension).toBe('opus');
  });
});

describe('classifyMicrophoneError', () => {
  test('permission errors map to permission denied', () => {
    expect(classifyMicrophoneError({ name: 'NotAllowedError' })).toBe(RECORDER_STATUS.PERMISSION_DENIED);
    expect(classifyMicrophoneError({ name: 'PermissionDeniedError' })).toBe(RECORDER_STATUS.PERMISSION_DENIED);
    expect(classifyMicrophoneError({ name: 'SecurityError' })).toBe(RECORDER_STATUS.PERMISSION_DENIED);
  });

  test('missing device maps to no device', () => {
    expect(classifyMicrophoneError({ name: 'NotFoundError' })).toBe(RECORDER_STATUS.NO_DEVICE);
    expect(classifyMicrophoneError({ name: 'OverconstrainedError' })).toBe(RECORDER_STATUS.NO_DEVICE);
  });

  test('busy device maps to device busy', () => {
    expect(classifyMicrophoneError({ name: 'NotReadableError' })).toBe(RECORDER_STATUS.DEVICE_BUSY);
    expect(classifyMicrophoneError({ name: 'TrackStartError' })).toBe(RECORDER_STATUS.DEVICE_BUSY);
    expect(classifyMicrophoneError({ name: 'AbortError' })).toBe(RECORDER_STATUS.DEVICE_BUSY);
  });

  test('unknown errors map to generic failure', () => {
    expect(classifyMicrophoneError({ name: 'WeirdError' })).toBe(RECORDER_STATUS.RECORD_FAILED);
    expect(classifyMicrophoneError(null)).toBe(RECORDER_STATUS.RECORD_FAILED);
  });
});

describe('getStatusMessage', () => {
  test('produces a readable message for every status', () => {
    Object.keys(RECORDER_STATUS).forEach(key => {
      const msg = getStatusMessage(RECORDER_STATUS[key], RECORDER_STATES.IDLE);
      expect(typeof msg === 'string' && msg.length > 0).toBe(true);
    });
  });

  test('permission status message mentions microphone access', () => {
    const msg = getStatusMessage(RECORDER_STATUS.PERMISSION_DENIED, RECORDER_STATES.ERROR);
    expect(msg.toLowerCase().includes('microphone')).toBe(true);
  });
});

describe('createRecordingClock', () => {
  let now;
  const clock = createRecordingClock(() => now);

  beforeEach(() => {
    now = 1000;
  });

  test('starts at zero', () => {
    clock.reset();
    expect(clock.elapsed()).toBe(0);
    expect(clock.hasTime()).toBe(false);
  });

  test('accumulates time while running', () => {
    clock.reset();
    clock.start();
    now += 2500;
    expect(clock.elapsed()).toBe(2500);
    expect(clock.hasTime()).toBe(true);
  });

  test('freezes while stopped and resumes accumulating', () => {
    clock.reset();
    clock.start();
    now += 1500;
    const first = clock.stop();
    expect(first).toBe(1500);

    // Time passes while paused — must not count.
    now += 100000;
    expect(clock.elapsed()).toBe(1500);

    clock.start();
    now += 500;
    expect(clock.elapsed()).toBe(2000);
    expect(clock.stop()).toBe(2000);
  });

  test('start is idempotent while already running', () => {
    clock.reset();
    clock.start();
    now += 100;
    clock.start();
    now += 100;
    expect(clock.elapsed()).toBe(200);
  });

  test('stop is idempotent while already stopped', () => {
    clock.reset();
    clock.start();
    now += 300;
    expect(clock.stop()).toBe(300);
    now += 300;
    expect(clock.stop()).toBe(300);
  });

  test('cancelSegment discards the in-progress segment', () => {
    clock.reset();
    clock.start();
    now += 400;
    clock.cancelSegment();
    now += 1000;
    expect(clock.elapsed()).toBe(0);
    expect(clock.hasTime()).toBe(false);
  });

  test('reset clears accumulated and running state', () => {
    clock.reset();
    clock.start();
    now += 500;
    clock.reset();
    expect(clock.elapsed()).toBe(0);
  });

  test('multiple segments accumulate', () => {
    clock.reset();
    clock.start();
    now += 1000;
    clock.stop();
    clock.start();
    now += 2000;
    clock.stop();
    clock.start();
    now += 3000;
    expect(clock.stop()).toBe(6000);
  });
});

describe('formatElapsedTime', () => {
  test.each([
    [0, '00:00'],
    [999, '00:00'],
    [1000, '00:01'],
    [59000, '00:59'],
    [60000, '01:00'],
    [61000, '01:01'],
    [600000, '10:00'],
    [3599000, '59:59'],
    [3600000, '60:00'],
    [3661000, '61:01'],
  ])('formats %d as %s', (ms, expected) => {
    expect(formatElapsedTime(ms)).toBe(expected);
  });

  test('handles negative / invalid input safely', () => {
    expect(formatElapsedTime(-5000)).toBe('00:00');
    expect(formatElapsedTime(NaN)).toBe('00:00');
    expect(formatElapsedTime(undefined)).toBe('00:00');
  });
});

describe('generateRecordingName / generateRecordingFileName', () => {
  test('starts at Recording 1 with no assets', () => {
    expect(generateRecordingName([])).toBe('Recording 1');
    expect(generateRecordingFileName([], 'wav')).toBe('Recording 1.wav');
  });

  test('increments past existing recordings', () => {
    const assets = [{ name: 'Recording 1.wav' }, { name: 'Recording 2.wav' }];
    expect(generateRecordingName(assets)).toBe('Recording 3');
  });

  test('uses the highest existing number even with gaps and other assets', () => {
    const assets = [
      { name: 'boom.mp3' },
      { name: 'Recording 4.webm' },
      { name: 'Recording 2.wav' },
      { name: 'Wrong Song' },
    ];
    expect(generateRecordingName(assets)).toBe('Recording 5');
  });

  test('does not confuse other names that merely contain Recording', () => {
    const assets = [{ name: 'Recording Session' }, { name: 'My Recording 9' }];
    expect(generateRecordingName(assets)).toBe('Recording 1');
  });

  test('handles null / undefined asset lists', () => {
    expect(generateRecordingName(undefined)).toBe('Recording 1');
    expect(generateRecordingName(null)).toBe('Recording 1');
    expect(generateRecordingName([null, undefined, {}])).toBe('Recording 1');
  });

  test('uses custom prefix and extension', () => {
    expect(generateRecordingFileName([{ name: 'Voice 1.m4a' }], 'm4a', 'Voice')).toBe('Voice 2.m4a');
  });
});

describe('isUsableRecording', () => {
  test('rejects empty or tiny blobs', () => {
    expect(isUsableRecording(null, 1000)).toBe(false);
    expect(isUsableRecording(new Blob([]), 1000)).toBe(false);
    expect(isUsableRecording(new Blob(['short']), 1000)).toBe(false);
  });

  test('rejects recordings shorter than 50ms regardless of blob size', () => {
    expect(isUsableRecording(new Blob([new Uint8Array(1000)]), 10)).toBe(false);
    expect(isUsableRecording(new Blob([new Uint8Array(1000)]), 49)).toBe(false);
  });

  test('accepts a real recording with content and duration', () => {
    expect(isUsableRecording(new Blob([new Uint8Array(1000)]), 50)).toBe(true);
    expect(isUsableRecording(new Blob([new Uint8Array(1000)]), 3000)).toBe(true);
  });
});

describe('concatFloat32Arrays', () => {
  test('concatenates in order', () => {
    const a = new Float32Array([1, 2]);
    const b = new Float32Array([3]);
    const c = new Float32Array([4, 5, 6]);
    const merged = concatFloat32Arrays([a, b, c]);
    expect(Array.from(merged)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  test('handles empty input', () => {
    expect(concatFloat32Arrays([]).length).toBe(0);
  });
});

describe('encodeWav', () => {
  test('writes a valid RIFF/WAVE header', () => {
    const samples = new Float32Array([0, 0.5, -0.5, 1]);
    const buffer = encodeWav([samples], 44100);
    const view = new DataView(buffer);
    const str = (o) => String.fromCharCode(view.getUint8(o), view.getUint8(o + 1), view.getUint8(o + 2), view.getUint8(o + 3));

    expect(str(0)).toBe('RIFF');
    expect(str(8)).toBe('WAVE');
    expect(str(12)).toBe('fmt ');
    expect(str(36)).toBe('data');
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(44100);
    expect(view.getUint16(34, true)).toBe(16); // bits
    expect(view.getUint32(40, true)).toBe(samples.length * 2);
    expect(buffer.byteLength).toBe(44 + samples.length * 2);
  });

  test('encodes samples as signed 16-bit little endian', () => {
    const samples = new Float32Array([0, 1, -1]);
    const view = new DataView(encodeWav([samples], 8000));
    expect(view.getInt16(44, true)).toBe(0);
    expect(view.getInt16(46, true)).toBeCloseTo(32767, 0);
    expect(view.getInt16(48, true)).toBe(-32768);
  });

  test('clamps out-of-range samples', () => {
    const samples = new Float32Array([5, -5]);
    const view = new DataView(encodeWav([samples], 8000));
    expect(view.getInt16(44, true)).toBe(32767);
    expect(view.getInt16(46, true)).toBe(-32768);
  });

  test('supports stereo', () => {
    const left = new Float32Array([1, 0]);
    const right = new Float32Array([0, 1]);
    const view = new DataView(encodeWav([left, right], 48000));
    expect(view.getUint16(22, true)).toBe(2); // channels
    expect(view.getUint32(40, true)).toBe(8); // 2 frames * 2 ch * 2 bytes
    expect(view.getInt16(44, true)).toBe(32767);
    expect(view.getInt16(46, true)).toBe(0);
    expect(view.getInt16(48, true)).toBe(0);
    expect(view.getInt16(50, true)).toBe(32767);
  });

  test('produces a WAV that starts with RIFF inside a Blob', () => {
    const blob = combineBlobs([encodeWav([new Float32Array(10)], 44100)], 'audio/wav');
    expect(blob.type).toBe('audio/wav');
    expect(blob.size).toBe(44 + 20);
  });
});

describe('combineBlobs', () => {
  test('concatenates parts with the requested MIME type', () => {
    const parts = [new Blob(['ab'], { type: 'audio/webm' }), new Blob(['cd'], { type: 'audio/webm' })];
    const combined = combineBlobs(parts, 'audio/webm');
    expect(combined.type).toBe('audio/webm');
    expect(combined.size).toBe(4);
  });

  test('handles zero parts', () => {
    const combined = combineBlobs([], 'audio/webm');
    expect(combined.size).toBe(0);
    expect(combined.type).toBe('audio/webm');
  });
});

describe('isAudioRecorderEnabled', () => {
  test('is enabled on test deployments based on PUBLIC_URL', () => {
    expect(isAudioRecorderEnabled({ PUBLIC_URL: '/Partimate/test/' })).toBe(true);
    expect(isAudioRecorderEnabled({ PUBLIC_URL: '/test/' })).toBe(true);
    expect(isAudioRecorderEnabled({ PUBLIC_URL: '/Partimate/test' })).toBe(true);
  });

  test('is disabled on production and default builds', () => {
    expect(isAudioRecorderEnabled({ PUBLIC_URL: '/Partimate/' })).toBe(false);
    expect(isAudioRecorderEnabled({ PUBLIC_URL: './' })).toBe(false);
    expect(isAudioRecorderEnabled({})).toBe(false);
  });

  test('honors the explicit REACT_APP_ENABLE_AUDIO_RECORDER flag', () => {
    expect(isAudioRecorderEnabled({ PUBLIC_URL: '/Partimate/', REACT_APP_ENABLE_AUDIO_RECORDER: 'true' })).toBe(true);
    expect(isAudioRecorderEnabled({ PUBLIC_URL: '/Partimate/test/', REACT_APP_ENABLE_AUDIO_RECORDER: 'false' })).toBe(false);
  });
});
