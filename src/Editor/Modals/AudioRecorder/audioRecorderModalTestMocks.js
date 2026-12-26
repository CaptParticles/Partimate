/*
 * Test helpers for AudioRecorderModal.test.jsx.
 *
 * CRA's Jest config sets `resetMocks: true`, which wipes jest.fn() implementations between
 * tests. To keep the engine fake simple, this module exposes a plain mock state via the
 * global object and creates the mock module in `createMockEngineModule()` (called inside the
 * jest.mock factory so the module mock replaces the real RecorderEngine).
 */

const state = {
  behaviour: {},
  instances: [],
};

if (typeof window !== 'undefined') {
  window.__recorderEngineMockState = state;
}

export const RecorderEngineMockState = state;

export function resetRecorderEngineMockState() {
  state.behaviour = {};
  state.instances = [];
}

function getState() {
  if (typeof window !== 'undefined' && window.__recorderEngineMockState) {
    return window.__recorderEngineMockState;
  }
  return state;
}

export function createMockEngineModule() {
  class MockedRecorderEngine {
    constructor(options) {
      this.options = options;
      this.isRecording = false;
      this.isPaused = false;
      this.isActive = false;
      this.hasStream = false;
      this.isFallback = false;

      this.start = jest.fn(async () => {
        const b = getState().behaviour;
        if (b.startError) throw b.startError;
        this.hasStream = true;
        this.isActive = true;
        this.isRecording = true;
        this.isFallback = !!b.fallback;
      });
      this.pause = jest.fn(() => { this.isRecording = false; this.isPaused = true; });
      this.resume = jest.fn(() => { this.isRecording = true; this.isPaused = false; });
      this.finish = jest.fn(async () => {
        const b = getState().behaviour;
        if (b.finishError) throw b.finishError;
        this.hasStream = false;
        this.isActive = false;
        this.isRecording = false;
        this.isPaused = false;
        return b.finishResult || {
          blob: new Blob([new Uint8Array(512).fill(1)], { type: 'audio/webm' }),
          mimeType: 'audio/webm',
          fileExtension: 'webm',
          empty: false,
        };
      });
      this.cancel = jest.fn(() => {
        this.hasStream = false;
        this.isActive = false;
        this.isRecording = false;
        this.isPaused = false;
      });

      getState().instances.push(this);
    }
  }
  return { __esModule: true, default: MockedRecorderEngine };
}
