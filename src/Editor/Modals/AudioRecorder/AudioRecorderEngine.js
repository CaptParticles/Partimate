/*
 * Partimate built-in microphone recorder — imperative MediaRecorder engine.
 *
 * Wraps getUserMedia + MediaRecorder + an optional WebAudio fallback (for browsers
 * that cannot record a usable container) behind a small, defensive API:
 *
 *   const engine = new RecorderEngine();
 *   await engine.start();        // requests mic, starts recording
 *   engine.pause();              // pauses (preserves audio recorded so far)
 *   engine.resume();             // resumes appending chunks
 *   const result = await engine.finish(); // stops mic, returns { blob, mimeType, fileExtension }
 *   engine.cancel();             // discards everything and releases the mic
 *
 * The mic stream is ALWAYS stopped on finish/cancel/error. Tracks are also released
 * on pagehide so the microphone indicator never lingers after the editor closes.
 */

import {
  RECORDER_STATUS,
  pickPreferredMimeType,
  normalizeAudioMimeType,
  classifyMicrophoneError,
  encodeWav,
  concatFloat32Arrays,
  combineBlobs,
  isUsableRecording,
} from './audioRecorderCore';

export default class RecorderEngine {
  constructor(options = {}) {
    // Injectable browser APIs make the engine unit testable without a real microphone.
    const nav = options.navigator || (typeof navigator !== 'undefined' ? navigator : undefined);
    this._navigator = nav;
    // Read the constructors lazily from the global object at call time instead of capturing
    // them in a closure: some browsers/webviews expose MediaRecorder late, tests replace it,
    // and CRA's webpack bundle can wrap `window.X` reads in a module closure.
    const globalMR = RecorderEngine._readGlobal('MediaRecorder');
    const globalAC = RecorderEngine._readGlobal('AudioContext') || RecorderEngine._readGlobal('webkitAudioContext');
    this._mediaRecorderCtor = options.MediaRecorder !== undefined ? options.MediaRecorder : globalMR;
    this._audioContextCtor = options.AudioContext !== undefined ? options.AudioContext : globalAC;
    this._Blob = options.Blob || (typeof Blob !== 'undefined' ? Blob : undefined);
    // (status) => void — invoked when the microphone is lost mid-recording.
    this._onError = options.onError || null;

    this._stream = null;
    this._recorder = null;
    this._chunks = [];
    this._state = 'idle'; // idle | recording | paused | finished | error
    this._fallback = null; // { audioContext, source, processor, mute, chunks, sampleRate }
    this._listeners = [];
    this._pendingStopResolvers = [];

    this._handlePageHide = () => {
      // Release the microphone when the page goes away. Unconfirmed data is discarded
      // because the UI is gone and the user can no longer press OK.
      this.cancel();
    };

    this._bindGlobalListeners();
  }

  /**
   * Resolves a browser global (e.g. MediaRecorder) at the moment it is needed.
   * Uses indirect eval so the lookup always goes through the live global object, even when
   * a bundler has rewritten direct `window.X` access into a stale module closure.
   */
  static _readGlobal(name) {
    try {
      // eslint-disable-next-line no-eval
      const value = (0, eval)('typeof ' + name + ' !== "undefined" ? ' + name + ' : undefined');
      if (value !== undefined) return value;
    } catch (_) {}
    try {
      if (typeof window !== 'undefined' && window) return window[name];
    } catch (_) {}
    return undefined;
  }

  get isRecording() { return this._state === 'recording'; }
  get isPaused() { return this._state === 'paused'; }
  get isActive() { return this._state === 'recording' || this._state === 'paused'; }
  get hasStream() { return !!this._stream; }
  get isFallback() { return !!this._fallback; }

  /**
   * Recording is possible when the browser exposes microphone capture (getUserMedia) AND at
   * least one encoder path: MediaRecorder or the WebAudio ScriptProcessor fallback.
   */
  static isSupported(nav, MediaRecorderCtor, AudioContextCtor) {
    if (!nav || !nav.mediaDevices || typeof nav.mediaDevices.getUserMedia !== 'function') return false;
    if (typeof MediaRecorderCtor === 'function') return true;
    return typeof AudioContextCtor === 'function';
  }

  /**
   * WebAudio fallback can only capture when the browser provides both an AudioContext and
   * a constructor for the stream graph (createMediaStreamSource / createScriptProcessor).
   * Returns the usable constructor, or null when unavailable.
   */
  _getAudioContextCtor() {
    const ctor = this._audioContextCtor;
    if (typeof ctor !== 'function') return null;
    try {
      const proto = ctor.prototype;
      if (proto && typeof proto.createMediaStreamSource === 'function' &&
          typeof proto.createScriptProcessor === 'function') {
        return ctor;
      }
    } catch (_) {}
    return null;
  }

  _addListener(target, type, handler) {
    if (!target || typeof target.addEventListener !== 'function') return;
    try {
      target.addEventListener(type, handler);
      this._listeners.push([target, type, handler]);
    } catch (_) {}
  }

  _bindGlobalListeners() {
    if (this._listeners.length > 0) return;
    if (typeof window !== 'undefined') this._addListener(window, 'pagehide', this._handlePageHide);
  }

  _unbindGlobalListeners() {
    const list = this._listeners;
    this._listeners = [];
    list.forEach(([target, type, handler]) => {
      try { target.removeEventListener(type, handler); } catch (_) {}
    });
  }

  /**
   * Requests the microphone and begins capturing audio.
   * @throws {Error} with .status set to a RECORDER_STATUS code
   */
  async start() {
    if (this._state === 'recording') return;
    if (this._state === 'paused') {
      this.resume();
      return;
    }

    if (!RecorderEngine.isSupported(this._navigator, this._mediaRecorderCtor, this._audioContextCtor)) {
      const err = new Error('Audio recording is not supported in this browser.');
      err.status = RECORDER_STATUS.NO_SUPPORT;
      throw err;
    }

    // Reset per-session state. A previous finished/cancelled session may still have a recorder.
    this._hardCleanup();
    this._chunks = [];

    let stream;
    try {
      stream = await this._navigator.mediaDevices.getUserMedia({
        audio: true,
        video: false,
      });
    } catch (error) {
      const status = classifyMicrophoneError(error);
      const err = new Error(error && error.message ? error.message : 'Could not access the microphone.');
      err.status = status;
      err.cause = error;
      throw err;
    }

    if (!stream || typeof stream.getTracks !== 'function' || stream.getAudioTracks().length === 0) {
      try { stream && stream.getTracks().forEach(t => t.stop()); } catch (_) {}
      const err = new Error('No microphone was found on this device.');
      err.status = RECORDER_STATUS.NO_DEVICE;
      throw err;
    }

    this._stream = stream;
    this._bindGlobalListeners();

    // If the mic is unplugged / revoked mid-session, stop cleanly and report it.
    stream.getAudioTracks().forEach(track => {
      if (typeof track.addEventListener !== 'function') return;
      const onEnded = () => {
        if (this._stream !== stream) return;
        this.releaseMicrophoneOnly();
        this._state = 'error';
        if (this._onError) this._onError(RECORDER_STATUS.RECORD_FAILED);
      };
      try {
        track.addEventListener('ended', onEnded);
        this._listeners.push([track, 'ended', onEnded]);
      } catch (_) {}
    });

    // Prefer MediaRecorder whenever it can produce a container Partimate can play back.
    // If no recorder can be constructed/started, fall back to the WebAudio WAV encoder.
    const preferredType = pickPreferredMimeType(this._mediaRecorderCtor);
    const started = this._startMediaRecorder(preferredType);
    if (!started) {
      this._startWebAudioFallback();
    }
  }

  _startMediaRecorder(preferredType) {
    if (this._fallback) return false;
    const options = preferredType ? { mimeType: preferredType } : {};
    let recorder;
    try {
      recorder = new this._mediaRecorderCtor(this._stream, options);
    } catch (e) {
      // Try again without any explicit mimeType so the browser can pick its default.
      try {
        recorder = new this._mediaRecorderCtor(this._stream);
      } catch (e2) {
        return false;
      }
    }

    recorder.ondataavailable = (event) => {
      // Some browsers emit a small first chunk with size 0; skip empty chunks.
      if (event && event.data && event.data.size > 0) {
        this._chunks.push(event.data);
      }
    };
    recorder.onerror = (event) => {
      const name = event && event.error && event.error.name;
      this._hardCleanup();
      this._state = 'error';
      if (this._onError) {
        let status = classifyMicrophoneError({ name });
        if (status === RECORDER_STATUS.PERMISSION_DENIED || status === RECORDER_STATUS.NO_DEVICE) {
          status = RECORDER_STATUS.RECORD_FAILED;
        }
        this._onError(status);
      }
    };
    recorder.onstop = () => {
      this._flushStopResolvers();
    };

    try {
      recorder.start(250);
    } catch (e) {
      try { recorder.stop && recorder.stop(); } catch (_) {}
      try { recorder.ondataavailable = null; recorder.onerror = null; recorder.onstop = null; } catch (_) {}
      return false;
    }

    this._recorder = recorder;
    this._state = 'recording';
    return true;
  }

  _startWebAudioFallback() {
    const AudioContextCtor = this._getAudioContextCtor();
    if (!AudioContextCtor) {
      const err = new Error('This browser cannot record audio.');
      err.status = RECORDER_STATUS.NO_SUPPORT;
      this._hardCleanup();
      throw err;
    }
    let audioContext;
    try {
      audioContext = new AudioContextCtor();
    } catch (_) {
      const err = new Error('This browser cannot record audio.');
      err.status = RECORDER_STATUS.NO_SUPPORT;
      this._hardCleanup();
      throw err;
    }
    const sampleRate = audioContext.sampleRate || 44100;
    let source, processor, mute;
    try {
      source = audioContext.createMediaStreamSource(this._stream);
      // ScriptProcessor is deprecated but has the widest support (Safari/Firefox).
      processor = audioContext.createScriptProcessor(1024, 1, 1);
      mute = audioContext.createGain();
      mute.gain.value = 0;
    } catch (_) {
      try { audioContext.close(); } catch (__) {}
      const err = new Error('This browser cannot record audio.');
      err.status = RECORDER_STATUS.NO_SUPPORT;
      this._hardCleanup();
      throw err;
    }

    const chunks = [];
    processor.onaudioprocess = (e) => {
      if (this._state !== 'recording') return;
      const input = e.inputBuffer.getChannelData(0);
      // Copy, because the browser reuses the same Float32Array each callback.
      chunks.push(new Float32Array(input));
    };
    source.connect(processor);
    // A processor must connect to the destination to run. Use a zero-gain node to avoid feedback.
    processor.connect(mute);
    mute.connect(audioContext.destination);

    this._fallback = { audioContext, source, processor, mute, chunks, sampleRate };
    this._state = 'recording';
  }

  pause() {
    if (this._state !== 'recording') return;
    if (this._recorder && typeof this._recorder.pause === 'function') {
      try { this._recorder.pause(); } catch (_) {}
    }
    this._state = 'paused';
  }

  resume() {
    if (this._state !== 'paused') return;
    if (this._recorder && typeof this._recorder.resume === 'function') {
      try { this._recorder.resume(); } catch (_) {}
    }
    this._state = 'recording';
  }

  /**
   * Stops recording, releases the microphone, and combines all chunks into a single Blob.
   * Returns { blob, mimeType, fileExtension }.
   */
  async finish() {
    const recorder = this._recorder;
    const fallback = this._fallback;

    // If paused, resume first so the recorder can flush a complete trailing fragment on stop().
    if (recorder && recorder.state === 'paused' && typeof recorder.resume === 'function') {
      try { recorder.resume(); } catch (_) {}
    }

    // Ensure the last chunk is flushed before stopping.
    if (recorder && recorder.state === 'recording' && typeof recorder.requestData === 'function') {
      try { recorder.requestData(); } catch (_) {}
    }

    let stopPromise = null;
    if (recorder && recorder.state !== 'inactive') {
      stopPromise = new Promise(resolve => {
        this._pendingStopResolvers.push(resolve);
        try {
          recorder.stop();
        } catch (_) {
          this._flushStopResolvers();
        }
      });
    }

    // Release the microphone immediately; the recorder still has its buffered data.
    this.releaseMicrophoneOnly();

    if (stopPromise) {
      await new Promise(resolve => {
        let done = false;
        const finish = () => { if (!done) { done = true; resolve(); } };
        stopPromise.then(finish);
        // Never hang forever if onstop does not fire (some older Safari builds).
        setTimeout(finish, 2000);
      });
    }

    this._unbindGlobalListeners();

    // Fallback path: encode PCM to WAV.
    if (fallback) {
      try { fallback.processor.onaudioprocess = null; } catch (_) {}
      try { fallback.processor.disconnect(); } catch (_) {}
      try { fallback.source.disconnect(); } catch (_) {}
      try { fallback.mute.disconnect(); } catch (_) {}
      try { fallback.audioContext.close(); } catch (_) {}

      const samples = concatFloat32Arrays(fallback.chunks);
      const wav = encodeWav([samples], fallback.sampleRate);
      const blob = new this._Blob([wav], { type: 'audio/wav' });
      const mime = normalizeAudioMimeType('audio/wav');
      this._recorder = null;
      this._fallback = null;
      this._state = 'finished';
      return { blob, mimeType: mime.mimeType, fileExtension: mime.fileExtension, empty: !isUsableRecording(blob) };
    }

    const rawType =
      (recorder && recorder.mimeType) ||
      (this._chunks[0] && this._chunks[0].type) ||
      pickPreferredMimeType(this._mediaRecorderCtor);
    const mime = normalizeAudioMimeType(rawType);

    const parts = this._chunks.filter(c => c && c.size > 0);
    const blob = combineBlobs(parts, mime.mimeType);

    if (recorder) {
      try { recorder.ondataavailable = null; } catch (_) {}
      try { recorder.onerror = null; } catch (_) {}
      try { recorder.onstop = null; } catch (_) {}
    }
    this._chunks = [];
    this._recorder = null;
    this._fallback = null;
    this._state = 'finished';

    return { blob, mimeType: mime.mimeType, fileExtension: mime.fileExtension, empty: parts.length === 0 };
  }

  /**
   * Stops the microphone and discards any captured audio. Safe to call at any time.
   */
  cancel() {
    this._hardCleanup();
    this._state = 'idle';
  }

  /**
   * Stops every microphone track and marks the stream gone, but leaves any captured chunks.
   * Used when the mic is lost mid-recording or the page goes away.
   */
  releaseMicrophoneOnly() {
    const stream = this._stream;
    this._stream = null;
    if (stream) {
      try {
        stream.getTracks().forEach(track => {
          try { track.stop(); } catch (_) {}
        });
      } catch (_) {}
    }
  }

  _flushStopResolvers() {
    const resolvers = this._pendingStopResolvers;
    this._pendingStopResolvers = [];
    resolvers.forEach(resolve => {
      try { resolve(); } catch (_) {}
    });
  }

  _hardCleanup() {
    const recorder = this._recorder;
    const fallback = this._fallback;
    this._recorder = null;
    this._fallback = null;
    this._chunks = [];
    this._unbindGlobalListeners();

    if (recorder) {
      try { recorder.ondataavailable = null; } catch (_) {}
      try { recorder.onerror = null; } catch (_) {}
      try { recorder.onstop = null; } catch (_) {}
      try {
        if (recorder.state !== 'inactive') recorder.stop();
      } catch (_) {}
    }
    if (fallback) {
      try { fallback.processor.onaudioprocess = null; } catch (_) {}
      try { fallback.processor.disconnect(); } catch (_) {}
      try { fallback.source.disconnect(); } catch (_) {}
      try { fallback.mute.disconnect(); } catch (_) {}
      try { fallback.audioContext.close(); } catch (_) {}
    }
    this.releaseMicrophoneOnly();
    this._flushStopResolvers();
  }
}
