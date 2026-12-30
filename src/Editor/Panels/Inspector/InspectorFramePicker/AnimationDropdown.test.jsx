import fs from 'fs';
import path from 'path';
import React from 'react';
import ReactDOM from 'react-dom';
import { act, Simulate } from 'react-dom/test-utils';
import Inspector from '../Inspector';
import InspectorSelector from '../InspectorRow/InspectorRowTypes/InspectorSelector';

describe('Inspector Clip Animation dropdown and Frame Picker regression', () => {
  function makeProps(state, rerender) {
    window.project = { playing: false };
    const project = {
      selection: {
        getSelectedObject: () => state.clip,
      },
      view: { render: () => {} },
      guiElement: { draw: () => {} },
      playing: false,
    };
    return {
      project,
      getSelectionType: () => 'clip',
      getAllSelectionAttributes: () => state.attributes,
      setSelectionAttribute: (attribute, value) => {
        state.history.push([attribute, value]);
        state.attributes[attribute] = value;
        if (attribute === 'animationType') {
          state.clip.animationType = value;
          state.attributes.singleFrameNumber = value === 'single' ? state.clip.singleFrameNumber : null;
        }
        if (attribute === 'singleFrameNumber') state.clip.singleFrameNumber = value;
        state.undoHistory.push({
          animationType: state.clip.animationType,
          singleFrameNumber: state.clip.singleFrameNumber,
        });
        rerender();
      },
      editorActions: {
        breakApart: { action() {}, icon: '', color: '', tooltip: '' },
        editTimeline: { action() {}, icon: '', color: '', tooltip: '' },
      },
      getClipAnimationTypes: () => [
        { label: 'Loop', value: 'loop' },
        { label: 'Single Frame', value: 'single' },
        { label: 'Play Once', value: 'playOnce' },
      ],
      selectionIsScriptable: () => false,
    };
  }

  it('opens the real Animation selector, changes modes, and syncs Frame Picker state', () => {
    const state = {
      attributes: {
        animationType: 'loop', singleFrameNumber: null, isGraphic: false,
        isSynced: false, name: 'clip', identifier: '', x: 0, y: 0, width: 100,
        height: 100, originX: 0, originY: 0, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1,
      },
      clip: {
        animationType: 'loop', singleFrameNumber: 1,
        timeline: {
          layers: [{
            hidden: false,
            frames: [{
              start: 1,
              end: 1,
              view: {
                objectsLayer: {
                  bounds: { x: 0, y: 0, width: 10, height: 10 },
                  exportSVG: () => '<g><path d="M0 0h1v1z"/></g>',
                },
              },
            }],
            getFrameAtPlayheadPosition: () => ({
              view: {
                objectsLayer: {
                  bounds: { x: 0, y: 0, width: 10, height: 10 },
                  exportSVG: () => '<g><path d="M0 0h1v1z"/></g>',
                },
              },
            }),
          }],
        },
      },
      history: [],
      undoHistory: [{ animationType: 'loop', singleFrameNumber: 1 }],
    };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const renderInspector = () => {
      ReactDOM.render(<Inspector {...makeProps(state, renderInspector)} />, container);
    };
    act(() => {
      renderInspector();
    });

    const openSelector = () => {
      const input = container.querySelector('#animation-input');
      act(() => {
        input.focus();
        Simulate.keyDown(input, { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40, which: 40 });
      });
      return input;
    };
    const chooseOption = label => {
      const opts = Array.from(document.querySelectorAll('.wick-input-select__option'));
      expect(opts.map(option => option.textContent)).toEqual(['Loop', 'Single Frame', 'Play Once']);
      const option = opts.find(item => item.textContent === label);
      expect(option).toBeDefined();
      act(() => { option.click(); });
      act(() => {
        renderInspector();
      });
    };

    openSelector();
    expect(container.querySelector('#animation-input').getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelector('.wick-input-select__menu')).toBeNull();
    expect(document.body.querySelector('.wick-input-select__menu')).not.toBeNull();
    expect(Array.from(document.querySelectorAll('.wick-input-select__option')).map(x => x.textContent))
      .toEqual(['Loop', 'Single Frame', 'Play Once']);
    expect(document.querySelector('.wick-input-select__option--is-selected').textContent).toBe('Loop');
    const undo = () => {
      state.undoHistory.pop();
      const previous = state.undoHistory[state.undoHistory.length - 1];
      expect(previous).toBeDefined();
      const attributes = {
        animationType: previous.animationType,
        singleFrameNumber: previous.singleFrameNumber,
      };
      state.clip.animationType = previous.animationType;
      state.clip.singleFrameNumber = previous.singleFrameNumber;
      state.attributes = { ...state.attributes, ...attributes };
      act(() => { renderInspector(); });
    };

    chooseOption('Single Frame');
    expect(state.clip.animationType).toBe('single');
    expect(container.querySelector('label[for="frame-input"]')).not.toBeNull();
    expect(container.querySelector('.wick-input-select__single-value').textContent).toBe('Single Frame');
    expect(container.querySelector('.frameButton')).toBeNull();
    expect(container.querySelector('.wick-frame-picker-disabled')).toBeNull();

    const toggle = container.querySelector('.wick-frame-picker-switch');
    act(() => { toggle.click(); });
    expect(container.querySelector('.wick-frame-picker-disabled').style.display).toBe('none');
    expect(container.querySelector('.wick-frame-picker-disabled').textContent).toBe('Requires Animation set to "Single Frame"');
    expect(container.querySelectorAll('.frameButton img')).toHaveLength(1);

    openSelector();
    chooseOption('Play Once');
    expect(state.clip.animationType).toBe('playOnce');
    expect(container.querySelector('.wick-input-select__single-value').textContent).toBe('Play Once');
    expect(container.querySelector('.wick-frame-picker-disabled').style.display).toBe('');

    undo();
    expect(container.querySelector('.wick-input-select__single-value').textContent).toBe('Single Frame');
    expect(container.querySelector('.wick-frame-picker-disabled').style.display).toBe('none');

    openSelector();
    chooseOption('Loop');
    expect(container.querySelector('.wick-input-select__single-value').textContent).toBe('Loop');
    expect(container.querySelector('.wick-frame-picker-disabled').style.display).toBe('');

    undo();
    expect(container.querySelector('.wick-input-select__single-value').textContent).toBe('Single Frame');
    expect(container.querySelector('.wick-frame-picker-disabled').style.display).toBe('none');

    undo();
    expect(container.querySelector('.wick-input-select__single-value').textContent).toBe('Loop');
    expect(container.querySelector('.wick-frame-picker-disabled').style.display).toBe('');
    expect(state.undoHistory).toHaveLength(1);

    openSelector();
    chooseOption('Single Frame');
    expect(state.clip.animationType).toBe('single');
    expect(container.querySelector('.wick-input-select__single-value').textContent).toBe('Single Frame');

    ReactDOM.unmountComponentAtNode(container);
    const reopenedClip = JSON.parse(JSON.stringify({
      animationType: state.clip.animationType,
      singleFrameNumber: state.clip.singleFrameNumber,
    }));
    const reopenedContainer = document.createElement('div');
    document.body.appendChild(reopenedContainer);
    state.attributes = { ...state.attributes, animationType: reopenedClip.animationType, singleFrameNumber: reopenedClip.singleFrameNumber };
    act(() => {
      ReactDOM.render(<Inspector {...makeProps(state)} />, reopenedContainer);
    });
    expect(reopenedContainer.querySelector('.wick-input-select__single-value').textContent).toBe('Single Frame');
    act(() => { reopenedContainer.querySelector('.wick-frame-picker-switch').click(); });
    expect(reopenedContainer.querySelectorAll('.frameButton img')).toHaveLength(1);
    expect(reopenedContainer.querySelector('.wick-frame-picker-disabled').style.display).toBe('none');
    ReactDOM.unmountComponentAtNode(reopenedContainer);
    reopenedContainer.remove();
    container.remove();
  });

  it('keeps the Animation selector synchronized with external selection and mode changes', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const render = (value, options) => ReactDOM.render(
      <InspectorSelector tooltip="Animation" options={options || [
        { label: 'Loop', value: 'loop' },
        { label: 'Single Frame', value: 'single' },
        { label: 'Play Once', value: 'playOnce' },
      ]} value={value} />,
      container
    );

    act(() => { render('loop'); });
    expect(container.querySelector('.wick-input-select__single-value').textContent).toBe('Loop');

    act(() => { render('single'); });
    expect(container.querySelector('.wick-input-select__single-value').textContent).toBe('Single Frame');

    act(() => { render('playOnce'); });
    expect(container.querySelector('.wick-input-select__single-value').textContent).toBe('Play Once');

    act(() => { render('single', []); });
    expect(container.querySelector('#animation-input')).not.toBeNull();
    expect(container.querySelector('.wick-input-select__single-value').textContent).toBe('single');

    ReactDOM.unmountComponentAtNode(container);
    container.remove();
  });

  it('reserves a stable Inspector scrollbar gutter for the portalled Animation menu', () => {
    const inspectorScss = fs.readFileSync(
      path.resolve(__dirname, '../_inspector.scss'),
      'utf8'
    );
    const inspectorBodyRule = inspectorScss.match(/\.inspector-body\s*\{([\s\S]*?)\n\}/);

    expect(inspectorBodyRule).not.toBeNull();
    expect(inspectorBodyRule[1]).toMatch(/overflow\s*:\s*hidden/);
    expect(inspectorBodyRule[1]).toMatch(/scrollbar-gutter\s*:\s*stable/);
    expect(inspectorScss).toMatch(/\.inspector-body:hover\s*\{\s*overflow-y\s*:\s*auto;\s*\}/);
  });

  it('keeps opening and closing the Animation dropdown stable across repeated interactions', () => {
    const state = {
      attributes: {
        animationType: 'loop', singleFrameNumber: null, isGraphic: false,
        isSynced: false, name: 'clip', identifier: '', x: 0, y: 0, width: 100,
        height: 100, originX: 0, originY: 0, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1,
      },
      clip: {
        animationType: 'loop', singleFrameNumber: 1,
        timeline: { layers: [{ hidden: false, frames: [] }] },
      },
      history: [],
      undoHistory: [],
    };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const renderInspector = () => {
      ReactDOM.render(<Inspector {...makeProps(state, renderInspector)} />, container);
    };
    act(() => { renderInspector(); });

    for (let i = 0; i < 10; i += 1) {
      const input = container.querySelector('#animation-input');
      act(() => {
        input.focus();
        Simulate.keyDown(input, { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40, which: 40 });
      });
      expect(input.getAttribute('aria-expanded')).toBe('true');
      expect(Array.from(document.querySelectorAll('.wick-input-select__option')).map(option => option.textContent))
        .toEqual(['Loop', 'Single Frame', 'Play Once']);
      expect(document.querySelector('.wick-input-select__option--is-selected').textContent).toBe('Loop');
      act(() => {
        Simulate.keyDown(input, { key: 'Escape', code: 'Escape', keyCode: 27, which: 27 });
      });
      expect(input.getAttribute('aria-expanded')).toBe('false');
    }

    ReactDOM.unmountComponentAtNode(container);
    container.remove();
  });
});







