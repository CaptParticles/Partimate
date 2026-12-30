import React from 'react';
import ReactDOM from 'react-dom';
import { act } from 'react-dom/test-utils';
import Inspector from '../Inspector';

function createFakeCanvasContext(canvas) {
  const noop = () => {};
  return {
    canvas,
    save: noop,
    restore: noop,
    scale: noop,
    rotate: noop,
    translate: noop,
    transform: noop,
    setTransform: noop,
    resetTransform: noop,
    clearRect: noop,
    fillRect: noop,
    strokeRect: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    bezierCurveTo: noop,
    quadraticCurveTo: noop,
    arc: noop,
    arcTo: noop,
    ellipse: noop,
    rect: noop,
    fill: noop,
    stroke: noop,
    clip: noop,
    drawImage: noop,
    putImageData: noop,
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
    createPattern: () => ({}),
    measureText: text => ({ width: String(text || '').length * 8 }),
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
    isPointInPath: () => false,
    isPointInStroke: () => false,
    fillText: noop,
    strokeText: noop,
    setLineDash: noop,
    getLineDash: () => [],
    createImageData: (width, height) => ({ data: new Uint8ClampedArray(4 * width * height) }),
    toDataURL: () => 'data:image/png;base64,',
    set fillStyle(value) { this._fillStyle = value; },
    get fillStyle() { return this._fillStyle; },
    set strokeStyle(value) { this._strokeStyle = value; },
    get strokeStyle() { return this._strokeStyle; },
    set lineWidth(value) { this._lineWidth = value; },
    get lineWidth() { return this._lineWidth; },
    set lineCap(value) { this._lineCap = value; },
    get lineCap() { return this._lineCap; },
    set lineJoin(value) { this._lineJoin = value; },
    get lineJoin() { return this._lineJoin; },
    set globalAlpha(value) { this._globalAlpha = value; },
    get globalAlpha() { return this._globalAlpha; },
    set globalCompositeOperation(value) { this._globalCompositeOperation = value; },
    get globalCompositeOperation() { return this._globalCompositeOperation; },
  };
}

function loadEngine() {
  if (window.Wick && window.Wick.Project) return;
  const fs = require('fs');
  const path = require('path');
  const candidatePaths = [
    path.resolve(__dirname, '../../../../../engine/dist/wickengine.js'),
    path.resolve(__dirname, '../../src/corelibs/wick-engine/wickengine.js'),
    path.resolve(__dirname, '../../lib/corelibs/wick-engine/wickengine.js'),
    path.resolve(__dirname, '../../../../../public/corelibs/wick-engine/wickengine.js'),
    path.resolve(process.cwd(), 'engine/dist/wickengine.js'),
  ];
  const enginePath = candidatePaths.find(candidate => fs.existsSync(candidate));
  if (!enginePath) {
    throw new Error('Unable to locate wickengine.js from ' + __dirname);
  }
  const engineSrc = fs.readFileSync(enginePath, 'utf8');
  window.require = id => {
    if (id === './node/self.js') return window;
    return function() {};
  };
  window.process = { platform: 'browser', env: {}, versions: {} };
  global.CanvasRenderingContext2D = window.CanvasRenderingContext2D || function CanvasRenderingContext2D() {};
  global.requestAnimationFrame = window.requestAnimationFrame || (fn => setTimeout(() => fn(Date.now()), 16));
  global.cancelAnimationFrame = window.cancelAnimationFrame || (id => clearTimeout(id));
  window.requestAnimationFrame = global.requestAnimationFrame;
  window.cancelAnimationFrame = global.cancelAnimationFrame;
  global.Image = window.Image || function Image() {};
  window.Image = global.Image;
  if (!window.performance) window.performance = { now: () => Date.now() };
  const audioParamStub = () => ({
    value: 1,
    setValueAtTime() { return this; },
    linearRampToValueAtTime() { return this; },
    exponentialRampToValueAtTime() { return this; },
    cancelScheduledValues() { return this; },
  });
  const FakeAudioContext = function AudioContext() {
    this.sampleRate = 44100;
    this.currentTime = 0;
    this.state = 'running';
  };
  FakeAudioContext.prototype.createBuffer = () => ({ getChannelData: () => new Float32Array(1024) });
  FakeAudioContext.prototype.createBufferSource = () => ({ connect() {}, start() {}, stop() {} });
  FakeAudioContext.prototype.createGain = () => ({ connect() {}, gain: audioParamStub() });
  FakeAudioContext.prototype.createAnalyser = () => ({ connect() {}, fftSize: 1024, frequencyBinCount: 512, getByteFrequencyData() {} });
  FakeAudioContext.prototype.createDynamicsCompressor = () => ({ connect() {} });
  FakeAudioContext.prototype.createMediaElementSource = () => ({ connect() {} });
  FakeAudioContext.prototype.createScriptProcessor = () => ({ connect() {} });
  FakeAudioContext.prototype.close = () => Promise.resolve();
  FakeAudioContext.prototype.resume = () => Promise.resolve();
  window.AudioContext = FakeAudioContext;
  window.webkitAudioContext = FakeAudioContext;
  global.AudioContext = FakeAudioContext;
  window.HTMLMediaElement.prototype.load = () => {};
  window.HTMLMediaElement.prototype.play = () => Promise.resolve();
  window.HTMLMediaElement.prototype.pause = () => {};
  const originalGetContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function(type) {
    if (!this.__fakeContext) this.__fakeContext = createFakeCanvasContext(this);
    return this.__fakeContext;
  };
  window.eval(engineSrc);
  HTMLCanvasElement.prototype.getContext = originalGetContext;
  process.env.__FRAME_PICKER_FAKE_CONTEXT__ = '1';
}

function withFakeCanvas(action) {
  const originalWindowGetContext = window.HTMLCanvasElement.prototype.getContext;
  const originalGlobalCanvasGetContext = HTMLCanvasElement.prototype.getContext;
  const fakeGetContext = function(type) {
    if (!this.__fakeContext) this.__fakeContext = createFakeCanvasContext(this);
    return this.__fakeContext;
  };
  window.HTMLCanvasElement.prototype.getContext = fakeGetContext;
  HTMLCanvasElement.prototype.getContext = fakeGetContext;
  try {
    return action();
  } finally {
    window.HTMLCanvasElement.prototype.getContext = originalWindowGetContext;
    HTMLCanvasElement.prototype.getContext = originalGlobalCanvasGetContext;
  }
}

function addSquare(frame, json, offsetX = 0, offsetY = 0) {
  const copy = JSON.parse(JSON.stringify(json));
  copy[1].segments = copy[1].segments.map(([x, y]) => [x + offsetX, y + offsetY]);
  const path = new window.Wick.Path({ json: copy });
  frame.addPath(path);
  return path;
}

function makeProjectClip() {
  const Wick = window.Wick;
  const project = new Wick.Project();
  const clip = new Wick.Clip({ identifier: 'frame-picker-clip' });
  project.activeFrame.addClip(clip);

  const shapes = [
    ['#ff0000', 0, 0],
    ['#00ff00', 60, 0],
    ['#0000ff', 120, 0],
    ['#ffff00', 0, 60],
    ['#ff00ff', 60, 60],
  ];
  const layer = clip.timeline.activeLayer;
  layer.frames[0].start = 1;
  layer.frames[0].end = 1;

  [2, 3, 4, 5].forEach(start => {
    const frame = new Wick.Frame({ start, end: start });
    layer.addFrame(frame);
  });

  shapes.forEach(([color, x, y], i) => {
    const frame = layer.getFrameAtPlayheadPosition(i + 1);
    const json = JSON.parse(JSON.stringify([
      'Path',
      {
        applyMatrix: true,
        segments: [[x, y], [x + 50, y], [x + 50, y + 50], [x, y + 50]],
        closed: true,
        fillColor: color,
      },
    ]));
    addSquare(frame, json);
  });

  project.initialize();
  project.prepareProjectForEditor();
  project.selection.select(clip);
  return { project, clip };
}

function makeInspectorProps(project) {
  return {
    project,
    getSelectionType: () => project.selection.selectionType,
    getAllSelectionAttributes: () => {
      const attrs = {};
      project.selection.allAttributeNames.forEach(name => {
        attrs[name] = project.selection[name];
      });
      return attrs;
    },
    setSelectionAttribute: (name, value) => {
      project.selection[name] = value;
      project.view.render();
    },
    editorActions: {
      breakApart: { action: () => {}, icon: '', color: '', tooltip: '' },
      editTimeline: { action: () => {}, icon: '', color: '', tooltip: '' },
    },
    getClipAnimationTypes: () => [
      { label: 'Loop', value: 'loop' },
      { label: 'Play Once', value: 'playOnce' },
      { label: 'Single Frame', value: 'single' },
    ],
    selectionIsScriptable: () => false,
  };
}

function renderInspector(project) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const inspectorProps = makeInspectorProps(project);
  ReactDOM.render(<Inspector {...inspectorProps} />, container);
  return {
    container,
    update: () => ReactDOM.render(<Inspector {...makeInspectorProps(project)} />, container),
    unmount: () => {
      ReactDOM.unmountComponentAtNode(container);
      container.remove();
    },
  };
}

function patchPaperExportCycle() {
  if (!window.paper || window.paper.__framePickerCyclePatch) return;
  const originalExportSVG = window.paper.Item && window.paper.Item.prototype.exportSVG;
  if (!originalExportSVG) return;
  const sanitizeItem = item => {
    if (!item) return;
    if (item._data && typeof item._data === 'object') {
      delete item._data.wickBoiledFrom;
      delete item._data.originalStyle;
      if (item._data.wickBoilSource) delete item._data.wickBoilSource;
      if (item._data.wickBoilSourcePose) delete item._data.wickBoilSourcePose;
    }
    if (Array.isArray(item._children)) item._children.forEach(sanitizeItem);
  };
  window.paper.Item.prototype.exportSVG = function(options) {
    sanitizeItem(this);
    return originalExportSVG.call(this, options);
  };
  window.paper.__framePickerCyclePatch = true;
}

describe('Inspector Frame Picker integration', () => {
  beforeAll(() => {
    loadEngine();
    patchPaperExportCycle();
  });

  it('keeps frame selection separate from clip timeline, playhead, loop mode and selection identity', () => {
    withFakeCanvas(() => {
    const { project, clip } = makeProjectClip();
    window.project = project;
    const originalTimeline = clip.timeline;
    const originalFrameIds = originalTimeline.layers[0].frames.map(frame => frame.uuid);
    originalTimeline.playheadPosition = 1;
    clip.animationType = 'loop';
    project.selection.clear();
    project.selection.select(clip);

    const renderCountBefore = project.view.render;
    let renderCount = 0;
    project.view.render = function() {
      renderCount += 1;
      return renderCountBefore.call(this);
    };

    const rendered = renderInspector(project);
    renderCount = 0;
    act(() => {
      rendered.container.querySelector('.wick-frame-picker-switch').click();
    });
    expect(rendered.container.querySelectorAll('.frameButton')).toHaveLength(5);

    act(() => {
      rendered.container.querySelectorAll('.frameButton')[2].click();
    });

    expect(clip.singleFrameNumber).toBe(null);
    expect(clip.animationType).toBe('loop');
    expect(clip.timeline).toBe(originalTimeline);
    expect(clip.timeline.playheadPosition).toBe(1);
    expect(clip.timeline.layers[0].frames.map(frame => frame.uuid)).toEqual(originalFrameIds);
    expect(project.selection.getSelectedObject()).toBe(clip);
    expect(renderCount).toBe(1);

    renderCount = 0;
    clip.animationType = 'single';
    clip.singleFrameNumber = 1;
    clip.timeline.playheadPosition = 1;
    rendered.update();
    renderCount = 0;
    act(() => {
      const toggle = rendered.container.querySelector('.wick-frame-picker-switch');
      if (!rendered.container.querySelector('.frameButton')) toggle.click();
    });
    act(() => {
      rendered.container.querySelectorAll('.frameButton')[2].click();
    });

    expect(clip.singleFrameNumber).toBe(3);
    expect(clip.timeline.playheadPosition).toBe(3);
    expect(clip.timeline).toBe(originalTimeline);
    expect(clip.animationType).toBe('single');
    expect(clip.timeline.layers[0].frames.map(frame => frame.uuid)).toEqual(originalFrameIds);
    expect(project.selection.getSelectedObject()).toBe(clip);
    expect(renderCount).toBe(1);
    rendered.update();
    const buttons = rendered.container.querySelectorAll('.frameButton');
    expect(buttons).toHaveLength(5);
    expect(Array.from(buttons).every(button => button.classList.contains('frameButton-active'))).toBe(false);
    expect(buttons[2].classList.contains('frameButton-active')).toBe(true);

    rendered.unmount();
    });
  });

  it('supports undo/redo and preserves a selected frame through save and reopen', () => {
    withFakeCanvas(() => {
      const { project, clip } = makeProjectClip();
      const originalFrameIds = clip.timeline.layers[0].frames.map(frame => frame.uuid);
      window.project = project;
      project.history.pushState(window.Wick.History.StateType.ONLY_VISIBLE_OBJECTS, 'setup');
      clip.animationType = 'single';
      clip.singleFrameNumber = 1;
      clip.timeline.playheadPosition = 1;
      project.selection.clear();
      project.selection.select(clip);
      project.history.pushState(window.Wick.History.StateType.ONLY_VISIBLE_OBJECTS, 'single frame setup');

      project.selection.singleFrameNumber = 4;
      project.history.pushState(window.Wick.History.StateType.ONLY_VISIBLE_OBJECTS, 'Set Selection Attribute: singleFrameNumber:4');
      expect(clip.singleFrameNumber).toBe(4);
      expect(clip.timeline.playheadPosition).toBe(4);

      expect(project.undo()).toBe(true);
      expect(project.selection.getSelectedObject().singleFrameNumber).toBe(1);

      expect(project.redo()).toBe(true);
      expect(project.selection.getSelectedObject().singleFrameNumber).toBe(4);

      const savedData = JSON.parse(JSON.stringify(clip.serialize()));
      expect(savedData.animationType).toBe('single');
      expect(savedData.singleFrameNumber).toBe(4);
      const reopenedClip = new window.Wick.Clip();
      reopenedClip.deserialize(savedData);
      expect(reopenedClip.animationType).toBe('single');
      expect(reopenedClip.singleFrameNumber).toBe(4);

      const selectedClip = project.selection.getSelectedObject();
      expect(selectedClip.singleFrameNumber).toBe(4);
      expect(selectedClip.timeline.layers[0].frames.map(frame => frame.uuid)).toEqual(
        originalFrameIds
      );
    });
  });
});
