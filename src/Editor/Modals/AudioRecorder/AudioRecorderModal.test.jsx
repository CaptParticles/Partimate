/*
 * Integration tests for the AudioRecorderModal React component.
 *
 * Uses react-dom/test-utils directly (no testing-library dependency) with a mocked
 * RecorderEngine module so the full UI state machine and the OK → import → close flow can
 * be verified without any audio hardware.
 */
import React from 'react';
import ReactDOM from 'react-dom';
import { act } from 'react-dom/test-utils';
import Modal from 'react-modal';

import { resetRecorderEngineMockState } from './audioRecorderModalTestMocks';

jest.mock('./AudioRecorderEngine', () => require('./audioRecorderModalTestMocks').createMockEngineModule());

import AudioRecorderModal from './AudioRecorderModal';

/** Wait for async chains (engine.finish → FileReader import → success callback) to settle. */
const settle = (ms = 60) => act(async () => {
  await new Promise(r => setTimeout(r, ms));
});

// jsdom's FileReader (used by the editor's importFileAsAsset pipeline) is async; tests pass a
// mock importFileAsAsset that responds asynchronously like the real pipeline.
// Blob polyfill guard: jsdom Blobs always report size via arrayBuffer()/text(); some jsdom
// versions under-report `size` for Blob constructed from typed arrays. Verify and patch if needed.
if (typeof Blob !== 'undefined') {
  const probe = new Blob([new Uint8Array(64).fill(1)], { type: 'audio/webm' });
  if (probe.size < 10) {
    const OrigBlob = Blob;
    // Wrap Blob so `size` is computed from its parts (jsdom Blob.prototype.size returns 0).
    // eslint-disable-next-line no-global-assign
    Blob = function PatchedBlob(parts, opts) {
      const inner = new OrigBlob(parts, opts);
      const bytes = (parts || []).reduce((n, p) => n + (p && p.byteLength ? p.byteLength : 0), 0);
      Object.defineProperty(inner, 'size', { value: bytes, configurable: true });
      return inner;
    };
    Blob.prototype = OrigBlob.prototype;
  }
}

const makeImportMock = () => jest.fn((file, cb) => {
  setTimeout(() => cb({ name: file.name, filename: file.name }), 5);
});

// In jsdom + Jest 27, Blob/File `size` reflects Blob support and may read 0; the modal's
// validity check uses `result.blob.size < 10`, so the tests create a real Blob via a big
// enough array and verify the import path.
const makeBlob = (type, bytes = 512) => new Blob([new Uint8Array(bytes).fill(1)], { type });
function mount(props) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  act(() => {
    ReactDOM.render(<AudioRecorderModal {...props} />, container);
  });
  return {
    container,
    rerender(newProps) {
      act(() => {
        ReactDOM.render(<AudioRecorderModal {...newProps} />, container);
      });
    },
    unmount() {
      return act(async () => {
        // Close the modal first so react-modal runs its exit animation while still mounted.
        ReactDOM.render(<AudioRecorderModal {...props} open={false} />, container);
        await new Promise(r => setTimeout(r, 30));
        ReactDOM.unmountComponentAtNode(container);
        container.remove();
      });
    },
  };
}

// react-modal portals its content into document.body, so query the document.
const query = (container, sel) => document.querySelector(sel);
const click = (el) => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

// react-modal requires an app element.
beforeAll(() => {
  const app = document.createElement('div');
  app.id = 'modal-root';
  document.body.appendChild(app);
  Modal.setAppElement('#modal-root');
});

beforeEach(() => {
  resetRecorderEngineMockState();
});

describe('AudioRecorderModal', () => {
  test('opens in idle state with OK disabled and timer 00:00', async () => {
    const toggle = jest.fn();
    const view = mount({ open: true, toggle });
    expect(query(view.container, '.audio-recorder').getAttribute('data-state')).toBe('idle');
    expect(query(view.container, '.audio-recorder-timer').textContent).toBe('00:00');
    expect(query(view.container, '.audio-recorder-button-ok').disabled).toBe(true);
    expect(window.__recorderEngineMockState.instances.length).toBe(0);
    await view.unmount();
  });

  test('pressing record starts the engine and enters recording state', async () => {
    const toggle = jest.fn();
    const view = mount({ open: true, toggle });
    await act(async () => {
      click(query(view.container, '.audio-recorder-record-button'));
      await Promise.resolve();
    });
    expect(query(view.container, '.audio-recorder').getAttribute('data-state')).toBe('recording');
    const engine = window.__recorderEngineMockState.instances[window.__recorderEngineMockState.instances.length - 1];
    expect(engine.start).toHaveBeenCalledTimes(1);
    expect(query(view.container, '.audio-recorder-button-ok').disabled).toBe(false);
    await view.unmount();
  });

  test('OK while recording finishes, imports a File named Recording 1.<ext>, and closes', async () => {
    const toggle = jest.fn();
    const importFileAsAsset = makeImportMock();
    const getExistingAssets = jest.fn(() => []);
    const onImported = jest.fn();
    const view = mount({ open: true, toggle, importFileAsAsset, getExistingAssets, onImported });

    await act(async () => {
      click(query(view.container, '.audio-recorder-record-button'));
      await Promise.resolve();
    });
    await act(async () => { await new Promise(r => setTimeout(r, 80)); });
    await act(async () => {
      click(query(view.container, '.audio-recorder-button-ok'));
      await Promise.resolve();
    });
    await settle();

    const engine = window.__recorderEngineMockState.instances[window.__recorderEngineMockState.instances.length - 1];
    expect(engine.finish).toHaveBeenCalledTimes(1);
    expect(importFileAsAsset).toHaveBeenCalledTimes(1);
    const file = importFileAsAsset.mock.calls[0][0];
    expect(file.name).toBe('Recording 1.webm');
    expect(file.type).toBe('audio/webm');
    expect(getExistingAssets).toHaveBeenCalled();
    expect(onImported).toHaveBeenCalledWith({ name: 'Recording 1.webm', filename: 'Recording 1.webm' });
    expect(toggle).toHaveBeenCalledTimes(1);
    await view.unmount();
  });

  test('uses the next recording number from existing assets and the detected extension', async () => {
    const toggle = jest.fn();
    const importFileAsAsset = makeImportMock();
    window.__recorderEngineMockState.behaviour.finishResult = {
      blob: makeBlob('audio/mp4', 300),
      mimeType: 'audio/mp4',
      fileExtension: 'm4a',
      empty: false,
    };
    const view = mount({
      open: true,
      toggle,
      importFileAsAsset,
      getExistingAssets: () => [{ name: 'Recording 1.m4a' }, { name: 'Recording 2.m4a' }],
    });
    await act(async () => {
      click(query(view.container, '.audio-recorder-record-button'));
      await Promise.resolve();
    });
    await act(async () => { await new Promise(r => setTimeout(r, 80)); });
    await act(async () => {
      click(query(view.container, '.audio-recorder-button-ok'));
      await Promise.resolve();
    });
    await settle();
    expect(importFileAsAsset.mock.calls[0][0].name).toBe('Recording 3.m4a');
    expect(importFileAsAsset.mock.calls[0][0].type).toBe('audio/mp4');
    await view.unmount();
  });

  test('pause and resume update the UI and engine without discarding audio', async () => {
    const view = mount({ open: true, toggle: jest.fn() });
    await act(async () => {
      click(query(view.container, '.audio-recorder-record-button'));
      await Promise.resolve();
    });
    await act(async () => { await new Promise(r => setTimeout(r, 120)); });
    const recordButton = query(view.container, '.audio-recorder-record-button');
    expect(recordButton.getAttribute('aria-label')).toBe('Pause recording');
    click(recordButton);
    expect(query(view.container, '.audio-recorder').getAttribute('data-state')).toBe('paused');
    expect(query(view.container, '.audio-recorder-button-ok').disabled).toBe(false);
    expect(query(view.container, '.audio-recorder-button-cancel').textContent).toBe('DISCARD');
    expect(query(view.container, '.audio-recorder-record-button').getAttribute('aria-label')).toBe('Resume recording');
    click(query(view.container, '.audio-recorder-record-button'));
    expect(query(view.container, '.audio-recorder').getAttribute('data-state')).toBe('recording');
    await view.unmount();
  });

  test('resuming after the microphone stream vanished fails gracefully instead of recursing', async () => {
    const view = mount({ open: true, toggle: jest.fn() });
    await act(async () => {
      click(query(view.container, '.audio-recorder-record-button'));
      await Promise.resolve();
    });
    await act(async () => { await new Promise(r => setTimeout(r, 60)); });
    await act(async () => {
      click(query(view.container, '.audio-recorder-record-button'));
      await Promise.resolve();
    });
    expect(query(view.container, '.audio-recorder').getAttribute('data-state')).toBe('paused');
    const engine = window.__recorderEngineMockState.instances[0];
    engine.hasStream = false;
    await act(async () => {
      click(query(view.container, '.audio-recorder-record-button'));
      await Promise.resolve();
    });
    expect(engine.resume).not.toHaveBeenCalled();
    expect(query(view.container, '.audio-recorder').getAttribute('data-state')).toBe('error');
    await view.unmount();
  });

  test('X while recording cancels the engine, does not import anything, and closes', async () => {
    const toggle = jest.fn();
    const importFileAsAsset = jest.fn();
    const view = mount({ open: true, toggle, importFileAsAsset });
    await act(async () => {
      click(query(view.container, '.audio-recorder-record-button'));
      await Promise.resolve();
    });
    const engine = window.__recorderEngineMockState.instances[window.__recorderEngineMockState.instances.length - 1];
    click(query(view.container, '.audio-recorder-close-button'));
    expect(engine.cancel).toHaveBeenCalled();
    expect(importFileAsAsset).not.toHaveBeenCalled();
    expect(toggle).toHaveBeenCalledTimes(1);
    await view.unmount();
  });

  test('CANCEL in idle closes without requesting the microphone', async () => {
    const toggle = jest.fn();
    const view = mount({ open: true, toggle });
    click(query(view.container, '.audio-recorder-button-cancel'));
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(window.__recorderEngineMockState.instances.length).toBe(0);
    await view.unmount();
  });

  test('permission denial shows the blocked state, keeps OK disabled, and allows retry', async () => {
    const denied = new Error('Permission denied');
    denied.status = 'permission-denied';
    window.__recorderEngineMockState.behaviour.startError = denied;
    const view = mount({ open: true, toggle: jest.fn() });
    await act(async () => {
      click(query(view.container, '.audio-recorder-record-button'));
      await Promise.resolve();
    });
    expect(query(view.container, '.audio-recorder').getAttribute('data-state')).toBe('error');
    expect(query(view.container, '.audio-recorder').getAttribute('data-status')).toBe('permission-denied');
    expect(query(view.container, '.audio-recorder-status-text').textContent).toMatch(/denied/i);
    expect(query(view.container, '.audio-recorder-button-ok').disabled).toBe(true);
    expect(query(view.container, '.audio-recorder-record-button').disabled).toBe(false);

    // Retry succeeds once permission is granted.
    window.__recorderEngineMockState.behaviour = {};
    await act(async () => {
      click(query(view.container, '.audio-recorder-record-button'));
      await Promise.resolve();
    });
    expect(query(view.container, '.audio-recorder').getAttribute('data-state')).toBe('recording');
    await view.unmount();
  });

  test('no-support state shows the unsupported message and OK disabled', async () => {
    const err = new Error('unsupported');
    err.status = 'no-support';
    window.__recorderEngineMockState.behaviour.startError = err;
    const view = mount({ open: true, toggle: jest.fn() });
    await act(async () => {
      click(query(view.container, '.audio-recorder-record-button'));
      await Promise.resolve();
    });
    expect(query(view.container, '.audio-recorder').getAttribute('data-status')).toBe('no-support');
    expect(query(view.container, '.audio-recorder-status-text').textContent).toMatch(/not supported/i);
    await view.unmount();
  });

  test('a failed import keeps the finished recording, reports the failure, and OK retries', async () => {
    const toggle = jest.fn();
    const onImportFailed = jest.fn();
    const onImported = jest.fn();
    let attempt = 0;
    const importFileAsAsset = jest.fn((file, cb) => {
      attempt += 1;
      if (attempt === 1) setTimeout(() => cb(null), 5);
      else setTimeout(() => cb({ name: file.name, filename: file.name }), 5);
    });
    const view = mount({ open: true, toggle, importFileAsAsset, onImportFailed, onImported });
    await act(async () => {
      click(query(view.container, '.audio-recorder-record-button'));
      await Promise.resolve();
    });
    await act(async () => { await new Promise(r => setTimeout(r, 80)); });
    await act(async () => {
      click(query(view.container, '.audio-recorder-button-ok'));
      await Promise.resolve();
    });
    await settle();
    expect(onImportFailed).toHaveBeenCalled();
    expect(toggle).not.toHaveBeenCalled();
    // The finished recording is preserved in the Finished state with OK enabled to retry.
    expect(query(view.container, '.audio-recorder').getAttribute('data-state')).toBe('finished');
    expect(query(view.container, '.audio-recorder').getAttribute('data-status')).toBe('import-failed');
    expect(query(view.container, '.audio-recorder-status-text').textContent).toMatch(/try again/i);
    expect(query(view.container, '.audio-recorder-button-ok').disabled).toBe(false);
    expect(query(view.container, '.audio-recorder-button-cancel').textContent).toBe('DISCARD');
    expect(query(view.container, '.audio-recorder-record-button').disabled).toBe(true);

    // Pressing OK again retries the import with the preserved recording and succeeds.
    await act(async () => {
      click(query(view.container, '.audio-recorder-button-ok'));
      await Promise.resolve();
    });
    await settle();
    expect(importFileAsAsset).toHaveBeenCalledTimes(2);
    expect(onImported).toHaveBeenCalledTimes(1);
    expect(toggle).toHaveBeenCalledTimes(1);
    await view.unmount();
  });

  test('while saving, the modal is in the Finished state with saving controls disabled', async () => {
    const toggle = jest.fn();
    let finishImport;
    const importFileAsAsset = jest.fn((file, cb) => { finishImport = cb; });
    const view = mount({ open: true, toggle, importFileAsAsset });
    await act(async () => {
      click(query(view.container, '.audio-recorder-record-button'));
      await Promise.resolve();
    });
    await act(async () => { await new Promise(r => setTimeout(r, 80)); });
    await act(async () => {
      click(query(view.container, '.audio-recorder-button-ok'));
      await Promise.resolve();
    });
    await settle(10);
    expect(importFileAsAsset).toHaveBeenCalledTimes(1);
    expect(query(view.container, '.audio-recorder').getAttribute('data-state')).toBe('finished');
    expect(query(view.container, '.audio-recorder').getAttribute('data-status')).toBe('saving');
    expect(query(view.container, '.audio-recorder-button-ok').textContent).toBe('SAVING…');
    expect(query(view.container, '.audio-recorder-button-ok').disabled).toBe(true);
    expect(query(view.container, '.audio-recorder-button-cancel').disabled).toBe(true);
    expect(query(view.container, '.audio-recorder-close-button').disabled).toBe(true);

    // X cannot discard the recording while saving (disabled and ignored by its handler).
    click(query(view.container, '.audio-recorder-close-button'));
    expect(toggle).not.toHaveBeenCalled();

    await act(async () => {
      finishImport({ name: 'Recording 1.webm' });
      await Promise.resolve();
    });
    await settle(10);
    expect(toggle).toHaveBeenCalledTimes(1);
    await view.unmount();
  });

  test('opening a session creates a fresh engine (old engine cancelled)', async () => {
    const view = mount({ open: false, toggle: jest.fn() });
    expect(window.__recorderEngineMockState.instances.length).toBe(0);
    view.rerender({ open: true, toggle: jest.fn() });
    await act(async () => {
      click(query(view.container, '.audio-recorder-record-button'));
      await Promise.resolve();
    });
    expect(window.__recorderEngineMockState.instances.length).toBe(1);
    const firstEngine = window.__recorderEngineMockState.instances[0];
    view.rerender({ open: false, toggle: jest.fn() });
    expect(firstEngine.cancel).toHaveBeenCalled();
    view.rerender({ open: true, toggle: jest.fn() });
    await act(async () => {
      click(query(view.container, '.audio-recorder-record-button'));
      await Promise.resolve();
    });
    expect(window.__recorderEngineMockState.instances.length).toBe(2);
    await view.unmount();
  });

  test('unmounting stops the engine and releases the microphone', async () => {
    const view = mount({ open: true, toggle: jest.fn() });
    await act(async () => {
      click(query(view.container, '.audio-recorder-record-button'));
      await Promise.resolve();
    });
    const engine = window.__recorderEngineMockState.instances[window.__recorderEngineMockState.instances.length - 1];
    await view.unmount();
    expect(engine.cancel).toHaveBeenCalled();
  });
});
