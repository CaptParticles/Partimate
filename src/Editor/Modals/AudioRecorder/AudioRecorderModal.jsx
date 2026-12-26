/*
 * Partimate built-in microphone recorder — UI.
 *
 * A compact modal opened from the Asset Library microphone button. It drives the
 * imperative RecorderEngine (MediaRecorder + WebAudio fallback) and, when the user
 * presses OK, imports the finished audio as a regular SoundAsset through the
 * editor's existing importFileAsAsset pipeline.
 */

import React, { Component } from 'react';
import Modal from 'react-modal';

import ToolIcon from 'Editor/Util/ToolIcon/ToolIcon';
import RecorderEngine from './AudioRecorderEngine';
import {
  RECORDER_STATES,
  RECORDER_STATUS,
  createRecordingClock,
  formatElapsedTime,
  getStatusMessage,
  generateRecordingFileName,
} from './audioRecorderCore';

import './_audiorecorder.scss';

const { IDLE, STARTING, RECORDING, PAUSED, FINISHED, ERROR } = RECORDER_STATES;
const {
  IDLE: STATUS_IDLE,
  REQUESTING,
  RECORDING: STATUS_RECORDING,
  PAUSED: STATUS_PAUSED,
  RECORDED,
  SAVING,
  NO_SUPPORT,
  NO_DEVICE,
  PERMISSION_DENIED,
  DEVICE_BUSY,
  RECORD_FAILED,
  EMPTY,
  IMPORT_FAILED,
} = RECORDER_STATUS;

const ERROR_STATUSES = [NO_SUPPORT, NO_DEVICE, PERMISSION_DENIED, DEVICE_BUSY, RECORD_FAILED, EMPTY];

class AudioRecorderModal extends Component {
  constructor(props) {
    super(props);

    this.state = {
      status: STATUS_IDLE,
      elapsedMs: 0,
      recordedMs: 0,
      fallback: false,
      saving: false,
    };

    this.engine = null;
    this.clock = createRecordingClock();
    this.timerId = null;
    this._mounted = false;
    this._operationInFlight = false;
    this._importToken = 0;
    this._importTimeout = null;
    // The finished recording kept while an import fails, so pressing OK can retry saving
    // without losing the audio.
    this._pendingImport = null;
  }

  componentDidMount() {
    this._mounted = true;
    if (this.props.open) this.prepareSession();
  }

  componentDidUpdate(prevProps) {
    if (this.props.open && !prevProps.open) {
      this.prepareSession();
    } else if (!this.props.open && prevProps.open) {
      // The modal was closed externally (e.g. another modal was queued by the editor).
      this.releaseAll();
    }
  }

  /**
   * Creates the engine for a fresh session. The engine is constructed when the recorder is
   * opened (not at editor start) so it picks up the browser's current microphone APIs.
   */
  ensureEngine() {
    if (!this.engine) {
      this.engine = new RecorderEngine({
        onError: (status) => this.handleRecorderError(status),
      });
    }
    return this.engine;
  }

  destroyEngine() {
    if (this.engine) {
      try { this.engine.cancel(); } catch (_) {}
      this.engine = null;
    }
  }

  componentWillUnmount() {
    this._mounted = false;
    this.releaseAll();
    this.destroyEngine();
  }

  // ---------------------------------------------------------------------------
  // Session lifecycle
  // ---------------------------------------------------------------------------

  prepareSession() {
    this.releaseAll();
    // Start each opened session with a fresh engine built against the current browser state.
    this.destroyEngine();
    this.clock.reset();
    this.setState({
      status: STATUS_IDLE,
      elapsedMs: 0,
      recordedMs: 0,
      fallback: false,
      saving: false,
    });
  }

  releaseAll() {
    this.stopTimer();
    this._operationInFlight = false;
    this._importToken += 1;
    this._pendingImport = null;
    if (this._importTimeout) {
      clearTimeout(this._importTimeout);
      this._importTimeout = null;
    }
    if (this.engine) {
      try { this.engine.cancel(); } catch (_) {}
    }
  }

  startTimer() {
    this.stopTimer();
    this.timerId = setInterval(() => {
      if (!this._mounted) return;
      this.setState({ elapsedMs: this.clock.elapsed() });
    }, 100);
  }

  stopTimer() {
    if (this.timerId) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  /** Returns the recorder state that best matches the current status. */
  getRecorderState() {
    return this.getRecorderStateFor(this.state.status, this.state.recordedMs);
  }

  getRecorderStateFor(status, recordedMs) {
    switch (status) {
      case STATUS_IDLE: return IDLE;
      case REQUESTING: return STARTING;
      case STATUS_RECORDING: return RECORDING;
      case STATUS_PAUSED: return recordedMs > 0 ? PAUSED : IDLE;
      // Once capture has stopped the recorder is Finished — both while the recording is being
      // saved and if saving failed and the finished recording is waiting for a retry.
      case SAVING:
      case RECORDED:
      case IMPORT_FAILED: return FINISHED;
      default:
        if (ERROR_STATUSES.indexOf(status) !== -1) return ERROR;
        return IDLE;
    }
  }

  // ---------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------

  handleRecord = async () => {
    if (this._operationInFlight) return;

    const status = this.state.status;
    // The circular button toggles capture: while recording it pauses, while paused it resumes.
    // It never discards recorded audio — discarding requires the explicit DISCARD button.
    if (status === STATUS_RECORDING) {
      this.handlePause();
      return;
    }
    if (status === STATUS_PAUSED) {
      this.handleResume();
      return;
    }
    // A finished recording waiting to be saved (saving or retry after a failed import) is
    // protected: only OK (save/retry) or DISCARD can resolve it.
    if (status === SAVING || status === RECORDED || status === IMPORT_FAILED) return;

    const engine = this.ensureEngine();
    if (engine.hasStream || engine.isActive) {
      try { engine.cancel(); } catch (_) {}
    }
    this.clock.reset();
    this.setState({ status: STATUS_IDLE, elapsedMs: 0, recordedMs: 0, fallback: false });

    this._operationInFlight = true;
    this.setState({ status: REQUESTING, elapsedMs: 0, recordedMs: 0 });

    try {
      await engine.start();
    } catch (error) {
      this._operationInFlight = false;
      this.handleRecorderError(error && error.status ? error.status : RECORDER_STATUS.RECORD_FAILED);
      return;
    }
    this._operationInFlight = false;

    if (!this._mounted) {
      this.releaseAll();
      return;
    }
    // The user may have closed the modal while the permission prompt was up.
    if (!this.props.open) {
      this.releaseAll();
      return;
    }

    this.clock.start();
    this.startTimer();
    this.setState({
      status: STATUS_RECORDING,
      fallback: !!(engine && engine.isFallback),
      elapsedMs: 0,
    });
  }

  handlePause = () => {
    if (this.state.status !== STATUS_RECORDING || !this.engine) return;
    const elapsed = this.clock.stop();
    this.stopTimer();
    this.engine.pause();
    this.setState({
      status: STATUS_PAUSED,
      elapsedMs: elapsed,
      recordedMs: elapsed,
    });
  }

  handleResume = () => {
    if (this.state.status !== STATUS_PAUSED || !this.engine) return;
    // If the microphone stream disappeared while paused, fail gracefully instead of
    // looping back through handleRecord (which would see PAUSED and call handleResume again).
    if (!this.engine.hasStream) {
      this.handleRecorderError(RECORD_FAILED);
      return;
    }
    this.clock.start();
    this.engine.resume();
    this.startTimer();
    this.setState({ status: STATUS_RECORDING });
  }

  handleRecorderError = (status) => {
    this.stopTimer();
    this.clock.stop();
    if (this.engine) {
      try { this.engine.cancel(); } catch (_) {}
    }
    if (!this._mounted) return;
    this.setState((prev) => ({
      status: status || RECORD_FAILED,
      saving: false,
      // Keep the elapsed time if an in-progress recording was interrupted.
      recordedMs: Math.max(prev.recordedMs || 0, this.clock.elapsed()),
      elapsedMs: this.clock.elapsed(),
    }));
  }

  /**
   * OK — finalize the recording (stopping capture if it is still running), then import
   * the finished audio into the Asset Library through the existing pipeline.
   *
   * A single OK press works in every recorded state:
   *  - RECORDING: stop capture and save everything recorded so far.
   *  - PAUSED: stop capture and save the preserved audio.
   *  - FINISHED: save the completed recording.
   * OK is disabled (and ignored here) when there is nothing recorded, so it can never
   * accidentally discard a recording.
   */
  handleOk = async () => {
    if (this._operationInFlight) return;

    const { status } = this.state;

    // Retry saving a finished recording whose previous import failed. The captured audio is
    // still in _pendingImport so nothing is lost.
    if (status === IMPORT_FAILED && this._pendingImport) {
      this._operationInFlight = true;
      const token = ++this._importToken;
      this.setState({ status: SAVING, saving: true });
      this.importRecordingWithFallback(
        this._pendingImport.result,
        this._pendingImport.fileName,
        token
      );
      return;
    }

    const isActiveSession = status === STATUS_RECORDING || status === STATUS_PAUSED;
    if (!isActiveSession && status !== RECORDED) return;

    const engine = this.ensureEngine();
    this._operationInFlight = true;
    this.stopTimer();

    // Close the clock as soon as OK is pressed so the timer freezes at the saved length.
    const elapsed = this.clock.stop();
    const token = ++this._importToken;
    this._pendingImport = null;
    this.setState({
      status: SAVING,
      saving: true,
      elapsedMs: elapsed,
      recordedMs: Math.max(elapsed, this.state.recordedMs || 0),
    });

    let result;
    try {
      result = await engine.finish();
    } catch (error) {
      if (token !== this._importToken) return;
      this._operationInFlight = false;
      this.handleRecorderError(RECORD_FAILED);
      return;
    }

    // The modal was closed or restarted while finish() was pending — do not resurrect it.
    if (token !== this._importToken) return;

    const durationMs = elapsed;
    if (result.empty || !result.blob || result.blob.size < 10 || durationMs < 50) {
      this._operationInFlight = false;
      if (this._mounted) {
        this.setState({ status: EMPTY, saving: false, recordedMs: 0 });
      }
      return;
    }

    // Generate a unique recording name based on the current project's assets.
    let existingAssets = [];
    try {
      existingAssets = (this.props.getExistingAssets && this.props.getExistingAssets()) || [];
    } catch (_) {}
    const fileName = generateRecordingFileName(existingAssets, result.fileExtension, 'Recording');

    this._pendingImport = { result, fileName };
    this.importRecordingWithFallback(result, fileName, token);
  }

  importRecordingWithFallback(result, fileName, token) {
    const makeFile = (blob, name, type) => {
      try {
        return new File([blob], name, { type });
      } catch (_) {
        // Very old Safari lacks File constructor; fall back to a Blob with a name.
        const fallbackBlob = blob.slice(0, blob.size, type);
        try { fallbackBlob.name = name; } catch (__) {}
        return fallbackBlob;
      }
    };

    let succeeded = false;
    let failureReported = false;
    const clearImportTimeout = () => {
      if (this._importTimeout) {
        clearTimeout(this._importTimeout);
        this._importTimeout = null;
      }
    };
    const once = (asset) => {
      if (succeeded) return;
      if (asset) {
        // Even a late success (after the timeout) is accepted, so the editor's imported asset
        // is selected/announced rather than leaving the modal stuck on "Not saved".
        succeeded = true;
        clearImportTimeout();
        if (token !== this._importToken) {
          // The session was closed/restarted while the editor finished importing; make sure
          // the UI still reflects the new asset.
          if (this._mounted && this.props.onImported) this.props.onImported(asset);
          return;
        }
        this._operationInFlight = false;
        if (!this._mounted) return;
        this._pendingImport = null;
        this.setState({ status: RECORDED, saving: false });
        if (this.props.onImported) this.props.onImported(asset);
        if (this.props.toggle) this.props.toggle();
        return;
      }
      if (failureReported) return;
      failureReported = true;
      clearImportTimeout();
      // Ignore failures from a session that has already been closed/restarted.
      if (token !== this._importToken) return;
      this._operationInFlight = false;
      if (!this._mounted) return;
      // Keep the finished recording in _pendingImport so OK can retry the save.
      if (this.props.onImportFailed) this.props.onImportFailed();
      this.setState({ status: IMPORT_FAILED, saving: false });
    };

    const importFile = this.props.importFileAsAsset;
    if (typeof importFile !== 'function') {
      once(null);
      return;
    }

    const file = makeFile(result.blob, fileName, result.mimeType);

    // Race a timeout so the modal can never get stuck in "Saving…" if the import callback
    // is never invoked.
    this._importTimeout = setTimeout(() => once(null), 15000);

    try {
      importFile(file, (asset) => once(asset));
    } catch (error) {
      once(null);
    }
  }

  /**
   * X — close the recording interface and return to Partimate.
   * - Before recording starts: simply closes.
   * - While recording or paused: stops the microphone, discards the unfinished recording,
   *   and returns to the editor.
   * - While saving (import in flight): ignored so the finished recording is not discarded.
   */
  handleClose = () => {
    if (this.state.saving) return;
    this.releaseAll();
    this.props.toggle && this.props.toggle();
  }

  handleRequestClose = () => {
    // React Modal calls onRequestClose for Escape, overlay click, etc. Route through the
    // same safe cleanup path as the X button. Ignore while a save is in flight.
    if (this.state.saving) return;
    this.handleClose();
  }

  // ---------------------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------------------

  renderHeader() {
    return (
      <div className="audio-recorder-header">
        <button
          type="button"
          className="audio-recorder-close-button"
          aria-label="Close audio recorder"
          title="Close"
          disabled={this.state.saving}
          onClick={this.handleClose}>
          <ToolIcon name="cancel-white" />
        </button>
        <div className="audio-recorder-title">Record Audio</div>
        <div className="audio-recorder-header-spacer" aria-hidden="true" />
      </div>
    );
  }

  renderMicIndicator(state) {
    let iconName = 'mic-gray';
    let modifier = 'idle';
    let label = 'Microphone idle';
    if (state === RECORDING) {
      iconName = 'mic-red';
      modifier = 'recording';
      label = 'Microphone recording';
    } else if (state === STARTING) {
      iconName = 'mic-gray';
      modifier = 'requesting';
      label = 'Requesting microphone';
    } else if (state === PAUSED) {
      iconName = 'mic-gray';
      modifier = 'paused';
      label = 'Microphone paused';
    } else if (state === FINISHED) {
      iconName = 'mic-red';
      modifier = 'finished';
      label = 'Microphone recording finished';
    } else if (state === ERROR) {
      iconName = 'mic-gray';
      modifier = 'idle';
      label = 'Microphone unavailable';
    }
    return (
      <div className={`audio-recorder-mic-indicator audio-recorder-mic-${modifier}`} aria-label={label} title={label}>
        <ToolIcon name={iconName} />
      </div>
    );
  }

  renderStatus(state, status) {
    const text = getStatusMessage(status, state);
    const isError = state === ERROR || status === IMPORT_FAILED;
    const isInfo = status === EMPTY;
    const modifier = isError ? ' error' : (isInfo ? ' info' : '');
    const showDot = status === STATUS_RECORDING || status === STATUS_PAUSED ||
      status === SAVING || status === RECORDED;
    const dotModifier = status === STATUS_RECORDING
      ? ' is-recording'
      : (status === STATUS_PAUSED ? ' is-paused' : ' is-done');
    return (
      <div className={`audio-recorder-status${modifier}`} role={isError || isInfo ? 'alert' : 'status'} aria-live="polite">
        {showDot && (
          <span className={`audio-recorder-status-dot${dotModifier}`} aria-hidden="true" />
        )}
        <span className="audio-recorder-status-text">{text}</span>
      </div>
    );
  }

  renderRecordButton(state, status, isBusy) {
    // The circular button toggles record / pause / resume, and doubles as the retry control in
    // the ERROR state (permission, device, support). While a finished recording is being saved
    // (or waits for an import retry) it is disabled so the recording can't be lost.
    const canPress = !isBusy && (state === IDLE || state === STARTING || state === RECORDING ||
      state === PAUSED || state === ERROR);
    let modifier = 'idle';
    let iconName = 'record';
    let label = 'Start recording';

    if (state === STARTING) {
      modifier = 'starting';
      iconName = 'record';
      label = 'Requesting microphone access';
    } else if (state === RECORDING) {
      modifier = 'recording';
      iconName = 'record';
      label = 'Pause recording';
    } else if (state === PAUSED) {
      modifier = 'paused';
      iconName = 'resume';
      label = 'Resume recording';
    } else if (state === FINISHED) {
      modifier = 'finished';
      iconName = 'record';
      label = 'Recording finished';
    } else if (state === ERROR) {
      modifier = 'idle';
      iconName = 'record';
      label = 'Try recording again';
    }

    return (
      <div className="audio-recorder-record-row">
        <button
          type="button"
          className={`audio-recorder-record-button audio-recorder-record-${modifier}`}
          aria-label={label}
          title={label}
          aria-pressed={state === RECORDING}
          disabled={!canPress}
          onClick={this.handleRecord}>
          <span className="audio-recorder-record-button-icon">
            <ToolIcon name={iconName} />
          </span>
        </button>
      </div>
    );
  }

  renderPrimaryLabel(state, status) {
    if (state === RECORDING) return 'RECORDING — TAP TO PAUSE';
    if (state === PAUSED) return 'PAUSED — TAP TO RESUME';
    if (state === FINISHED) return status === IMPORT_FAILED ? 'NOT SAVED' : 'RECORDED';
    if (state === STARTING) return 'WAITING FOR MIC…';
    if (state === ERROR) return status === PERMISSION_DENIED ? 'MICROPHONE BLOCKED' : 'UNAVAILABLE';
    return 'RECORD';
  }

  renderFooter(state, status, isBusy) {
    // OK is available whenever there is a live session (recording or paused) or a finished
    // recording. Pressing OK while recording stops capture and saves what was recorded so far
    // — it can never discard a recording. If saving failed, OK retries the save.
    const recorded = state === FINISHED || state === PAUSED || state === RECORDING;
    const okEnabled = !isBusy &&
      (state === RECORDING || state === PAUSED || state === FINISHED) &&
      status !== SAVING;
    const cancelEnabled = !isBusy && status !== SAVING;

    let okText = 'OK';
    if (this.state.saving) okText = 'SAVING…';

    return (
      <div className="audio-recorder-footer">
        <div className="audio-recorder-footer-button audio-recorder-cancel">
          <button
            type="button"
            className="audio-recorder-button audio-recorder-button-cancel"
            disabled={!cancelEnabled}
            onClick={this.handleClose}>
            {recorded ? 'DISCARD' : 'CANCEL'}
          </button>
        </div>
        <div className="audio-recorder-footer-button audio-recorder-ok">
          <button
            type="button"
            className="audio-recorder-button audio-recorder-button-ok"
            disabled={!okEnabled}
            onClick={this.handleOk}>
            {okText}
          </button>
        </div>
      </div>
    );
  }

  render() {
    const { status, elapsedMs, saving, fallback, recordedMs } = this.state;
    const state = this.getRecorderState();
    const isBusy = status === REQUESTING || saving;
    const timerText = formatElapsedTime(state === FINISHED || (state === ERROR && recordedMs > 0)
      ? (recordedMs || elapsedMs)
      : elapsedMs);

    return (
      <Modal
        isOpen={!!this.props.open}
        onRequestClose={this.handleRequestClose}
        className="modal-body audio-recorder-modal"
        overlayClassName="modal-overlay audio-recorder-overlay"
        aria={{ labelledby: 'audio-recorder-title', describedby: 'audio-recorder-status' }}
        shouldCloseOnOverlayClick={false}
        shouldCloseOnEsc={true}
        preventScroll={true}
        contentLabel="Record Audio">
        <div className={`audio-recorder audio-recorder-state-${state}`} data-state={state} data-status={status}>
          {this.renderHeader()}

          <div className="audio-recorder-body">
            <h2 id="audio-recorder-title" className="sr-only">Record Audio</h2>

            <div className="audio-recorder-timer-row">
              {this.renderMicIndicator(state)}
              <div
                className="audio-recorder-timer"
                role="timer"
                aria-live="off"
                aria-label={`Elapsed time ${timerText}`}>
                {timerText}
              </div>
              <div
                className={`audio-recorder-live-dot${state === RECORDING ? ' is-recording' : ''}`}
                aria-hidden="true" />
            </div>

            {this.renderRecordButton(state, status, isBusy)}

            <div className="audio-recorder-primary-label" aria-hidden="true">
              {this.renderPrimaryLabel(state, status)}
            </div>

            <div id="audio-recorder-status">
              {this.renderStatus(state, status)}
            </div>

            {fallback && (state === RECORDING || state === PAUSED) && (
              <div className="audio-recorder-hint">Compatibility mode: recording as WAV.</div>
            )}
            {state === PAUSED && !fallback && (
              <div className="audio-recorder-hint">
                Paused — press the button to resume, or OK to save.
              </div>
            )}
            {state === FINISHED && status === IMPORT_FAILED && (
              <div className="audio-recorder-hint">
                The recording is still here — press OK to try saving it again, or DISCARD to delete it.
              </div>
            )}
            {state === ERROR && (
              <div className="audio-recorder-hint">
                {status === PERMISSION_DENIED
                  ? 'Look for the lock icon in your browser’s address bar to reset microphone permission.'
                  : 'Check that a microphone is connected and not being used by another app, then try again.'}
              </div>
            )}

            {this.renderFooter(state, status, isBusy)}
          </div>
        </div>
      </Modal>
    );
  }
}

export default AudioRecorderModal;
