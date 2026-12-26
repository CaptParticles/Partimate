/*
 * Tests for the imperative MediaRecorder engine using fake browser APIs.
 */
import RecorderEngine from './AudioRecorderEngine';
import { RECORDER_STATUS } from './audioRecorderCore';

function makeTrack(overrides = {}) {
  return {
    stopped: false,
    listeners: {},
    stop() { this.stopped = true; },
    addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
    ...overrides,
  };
}

function makeStream(tracks) {
  const list = tracks || [makeTrack()];
  return {
    tracks: list,
    getTracks() { return list; },
    getAudioTracks() { return list; },
  };
}

function makeFakeMediaRecorder(supported = ['audio/webm'], opts = {}) {
  const instances = [];
  class FakeMediaRecorder {
    constructor(stream, options) {
      this.stream = stream;
      this.mimeType = (options && options.mimeType) || supported[0] || 'audio/webm';
      this.state = 'inactive';
      this.ondataavailable = null;
      this.onerror = null;
      this.onstop = null;
      this.chunkSize = opts.chunkSize || 20;
      this.failStart = opts.failStart || false;
      instances.push(this);
    }
    static isTypeSupported(t) { return supported.indexOf(t) !== -1; }
    start() {
      if (this.failStart) throw new Error('start failed');
      this.state = 'recording';
      this._timer = setInterval(() => {
        if (this.state === 'recording' && this.ondataavailable) {
          this.ondataavailable({ data: new Blob([new Uint8Array(this.chunkSize)], { type: this.mimeType }) });
        }
      }, 10);
    }
    pause() { this.state = 'paused'; }
    resume() { this.state = 'recording'; }
    requestData() {
      if (this.ondataavailable && this.state !== 'inactive') {
        this.ondataavailable({ data: new Blob([new Uint8Array(this.chunkSize)], { type: this.mimeType }) });
      }
    }
    stop() {
      clearInterval(this._timer);
      this.state = 'inactive';
      if (this.onstop) this.onstop();
    }
  }
  FakeMediaRecorder.instances = instances;
  return FakeMediaRecorder;
}

const flush = () => new Promise(r => setTimeout(r, 30));

describe('RecorderEngine', () => {
  test('reports unsupported browsers without touching getUserMedia', async () => {
    const engine = new RecorderEngine({
      navigator: { mediaDevices: undefined },
      MediaRecorder: undefined,
      AudioContext: undefined,
    });
    await expect(engine.start()).rejects.toMatchObject({ status: RECORDER_STATUS.NO_SUPPORT });
  });

  test('throws permission-denied when getUserMedia rejects with NotAllowedError', async () => {
    const navigatorFake = {
      mediaDevices: { getUserMedia: () => Promise.reject(Object.assign(new Error('nope'), { name: 'NotAllowedError' })) },
    };
    const engine = new RecorderEngine({
      navigator: navigatorFake,
      MediaRecorder: makeFakeMediaRecorder(),
    });
    await expect(engine.start()).rejects.toMatchObject({ status: RECORDER_STATUS.PERMISSION_DENIED });
    expect(engine.hasStream).toBe(false);
  });

  test('throws no-device when getUserMedia rejects with NotFoundError', async () => {
    const navigatorFake = {
      mediaDevices: { getUserMedia: () => Promise.reject(Object.assign(new Error('none'), { name: 'NotFoundError' })) },
    };
    const engine = new RecorderEngine({ navigator: navigatorFake, MediaRecorder: makeFakeMediaRecorder() });
    await expect(engine.start()).rejects.toMatchObject({ status: RECORDER_STATUS.NO_DEVICE });
  });

  test('throws device-busy for NotReadableError', async () => {
    const navigatorFake = {
      mediaDevices: { getUserMedia: () => Promise.reject(Object.assign(new Error('busy'), { name: 'NotReadableError' })) },
    };
    const engine = new RecorderEngine({ navigator: navigatorFake, MediaRecorder: makeFakeMediaRecorder() });
    await expect(engine.start()).rejects.toMatchObject({ status: RECORDER_STATUS.DEVICE_BUSY });
  });

  test('requests audio-only constraints and records chunks', async () => {
    const stream = makeStream();
    const constraints = [];
    const navigatorFake = {
      mediaDevices: { getUserMedia: (c) => { constraints.push(c); return Promise.resolve(stream); } },
    };
    const FakeMediaRecorder = makeFakeMediaRecorder(['audio/webm']);
    const engine = new RecorderEngine({ navigator: navigatorFake, MediaRecorder: FakeMediaRecorder });

    await engine.start();
    expect(constraints.length).toBe(1);
    expect(constraints[0].audio).toBe(true);
    expect(constraints[0].video).toBe(false);
    expect(engine.isRecording).toBe(true);
    expect(engine.hasStream).toBe(true);

    await flush();
    const result = await engine.finish();

    expect(result.mimeType).toBe('audio/webm');
    expect(result.fileExtension).toBe('webm');
    expect(result.empty).toBe(false);
    expect(result.blob.size > 10).toBe(true);
    expect(result.blob.type).toBe('audio/webm');

    // The microphone must be released when finished.
    expect(engine.hasStream).toBe(false);
    expect(stream.getTracks().every(t => t.stopped)).toBe(true);
  });

  test('pause/resume stops chunk accumulation while paused and preserves earlier chunks', async () => {
    const stream = makeStream();
    const navigatorFake = { mediaDevices: { getUserMedia: () => Promise.resolve(stream) } };
    const FakeMediaRecorder = makeFakeMediaRecorder(['audio/webm'], { chunkSize: 100 });
    const engine = new RecorderEngine({ navigator: navigatorFake, MediaRecorder: FakeMediaRecorder });

    await engine.start();
    await flush();
    expect(engine.isRecording).toBe(true);

    engine.pause();
    expect(engine.isPaused).toBe(true);
    expect(engine.isRecording).toBe(false);

    const pausedRecorder = FakeMediaRecorder.instances[FakeMediaRecorder.instances.length - 1];
    const chunksAtPause = engine._chunks.length;
    await flush();
    // No new chunks should be recorded while paused.
    expect(engine._chunks.length).toBe(chunksAtPause);
    expect(pausedRecorder.state).toBe('paused');

    engine.resume();
    expect(engine.isRecording).toBe(true);
    await flush();
    expect(engine._chunks.length > chunksAtPause).toBe(true);

    const result = await engine.finish();
    expect(result.blob.size > 100).toBe(true);
    expect(stream.getTracks().every(t => t.stopped)).toBe(true);
  });

  test('finish() while paused resumes and flushes the final chunk', async () => {
    const stream = makeStream();
    const navigatorFake = { mediaDevices: { getUserMedia: () => Promise.resolve(stream) } };
    const FakeMediaRecorder = makeFakeMediaRecorder(['audio/wav']);
    const engine = new RecorderEngine({ navigator: navigatorFake, MediaRecorder: FakeMediaRecorder });

    await engine.start();
    await flush();
    engine.pause();
    const result = await engine.finish();
    expect(result.mimeType).toBe('audio/wav');
    expect(result.fileExtension).toBe('wav');
    expect(result.empty).toBe(false);
    expect(stream.getTracks().every(t => t.stopped)).toBe(true);
  });

  test('cancel() releases the microphone and discards chunks', async () => {
    const stream = makeStream();
    const navigatorFake = { mediaDevices: { getUserMedia: () => Promise.resolve(stream) } };
    const engine = new RecorderEngine({ navigator: navigatorFake, MediaRecorder: makeFakeMediaRecorder(['audio/webm']) });

    await engine.start();
    await flush();
    expect(engine._chunks.length > 0).toBe(true);
    engine.cancel();
    expect(engine.hasStream).toBe(false);
    expect(engine.isActive).toBe(false);
    expect(stream.getTracks().every(t => t.stopped)).toBe(true);
    expect(engine._chunks.length).toBe(0);
  });

  test('mic disconnection mid-recording reports an error and releases the mic', async () => {
    const track = makeTrack();
    const stream = makeStream([track]);
    const navigatorFake = { mediaDevices: { getUserMedia: () => Promise.resolve(stream) } };
    const errors = [];
    const engine = new RecorderEngine({
      navigator: navigatorFake,
      MediaRecorder: makeFakeMediaRecorder(['audio/webm']),
      onError: (status) => errors.push(status),
    });

    await engine.start();
    // Simulate the user unplugging the microphone.
    track.listeners.ended.forEach(fn => fn());
    expect(errors).toEqual([RECORDER_STATUS.RECORD_FAILED]);
    expect(engine.isActive).toBe(false);
    expect(engine.hasStream).toBe(false);
  });

  test('falls back to a default MediaRecorder constructor when no mimeType is supported', async () => {
    const stream = makeStream();
    const navigatorFake = { mediaDevices: { getUserMedia: () => Promise.resolve(stream) } };
    // No supported types, but the constructor itself still works with its default type.
    const FakeMediaRecorder = makeFakeMediaRecorder([]);
    FakeMediaRecorder.isTypeSupported = () => false;
    const engine = new RecorderEngine({ navigator: navigatorFake, MediaRecorder: FakeMediaRecorder });

    await engine.start();
    expect(engine.isRecording).toBe(true);
    await flush();
    const result = await engine.finish();
    expect(result.blob.size > 0).toBe(true);
    expect(result.fileExtension).toBe('webm');
  });

  test('falls back to WebAudio WAV encoding when MediaRecorder cannot be constructed', async () => {
    const stream = makeStream();
    const navigatorFake = { mediaDevices: { getUserMedia: () => Promise.resolve(stream) } };
    function BrokenMediaRecorder() { throw new Error('unsupported'); }
    BrokenMediaRecorder.isTypeSupported = () => false;

    function FakeAudioContext() {
      this.sampleRate = 8000;
      this.destination = {};
      this.closed = false;
      this._processor = null;
      this._source = null;
    }
    FakeAudioContext.prototype.createMediaStreamSource = function () {
      this._source = { connect() {}, disconnect() {}, connectedTo: null };
      return this._source;
    };
    FakeAudioContext.prototype.createScriptProcessor = function () {
      this._processor = { connect() {}, disconnect() {}, onaudioprocess: null };
      return this._processor;
    };
    FakeAudioContext.prototype.createGain = function () { return { connect() {}, disconnect() {}, gain: { value: 1 } }; };
    FakeAudioContext.prototype.close = function () { this.closed = true; };

    const engine = new RecorderEngine({
      navigator: navigatorFake,
      MediaRecorder: BrokenMediaRecorder,
      AudioContext: FakeAudioContext,
    });

    await engine.start();
    expect(engine.isFallback).toBe(true);
    expect(engine.isRecording).toBe(true);

    // Feed samples through the ScriptProcessor as the browser would.
    const fakeContext = engine._fallback.audioContext;
    const processor = engine._fallback.processor;
    const buffer = {
      getChannelData: () => new Float32Array(1024).fill(0.1),
    };
    processor.onaudioprocess({ inputBuffer: buffer });
    processor.onaudioprocess({ inputBuffer: buffer });
    expect(engine._fallback.chunks.length).toBe(2);

    const result = await engine.finish();
    expect(result.mimeType).toBe('audio/wav');
    expect(result.fileExtension).toBe('wav');
    expect(fakeContext.closed).toBe(true);
    expect(stream.getTracks().every(t => t.stopped)).toBe(true);
    // RIFF header
    const header = await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String.fromCharCode(...new Uint8Array(reader.result).slice(0, 4)));
      reader.readAsArrayBuffer(result.blob);
    });
    expect(header).toBe('RIFF');
  });

  test('stop() releases a microphone stream that has ended', async () => {
    const track = makeTrack();
    const stream = makeStream([track]);
    const navigatorFake = { mediaDevices: { getUserMedia: () => Promise.resolve(stream) } };
    const engine = new RecorderEngine({ navigator: navigatorFake, MediaRecorder: makeFakeMediaRecorder(['audio/webm']) });
    await engine.start();
    expect(track.stopped).toBe(false);
    engine.releaseMicrophoneOnly();
    expect(track.stopped).toBe(true);
    expect(engine.hasStream).toBe(false);
  });

  test('empty stream (no audio tracks) is rejected and cleaned up', async () => {
    const stream = makeStream([]);
    const navigatorFake = { mediaDevices: { getUserMedia: () => Promise.resolve(stream) } };
    const engine = new RecorderEngine({ navigator: navigatorFake, MediaRecorder: makeFakeMediaRecorder(['audio/webm']) });
    await expect(engine.start()).rejects.toMatchObject({ status: RECORDER_STATUS.NO_DEVICE });
    expect(engine.hasStream).toBe(false);
  });
});
