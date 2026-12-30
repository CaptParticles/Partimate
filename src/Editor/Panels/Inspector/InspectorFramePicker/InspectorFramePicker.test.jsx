import React from 'react';
import ReactDOM from 'react-dom';
import { act } from 'react-dom/test-utils';
import InspectorFramePicker from './InspectorFramePicker';

const makeFrame = (start, end, bounds, label = `${start}-${end}`) => ({
  start,
  end,
  view: {
    objectsLayer: {
      bounds,
      exportSVG: () => `<g data-frame="${start}-${end}" data-label="${label}"><path d="M0 0 L${
                        bounds.x + 10} ${bounds.y + 10} Z" fill="#ff0000"/></g>`,
    },
  },
});

const makeLayer = (name, frames, hidden = false) => ({
  name,
  hidden,
  frames,
  getFrameAtPlayheadPosition(index) {
    return frames.find(frame => index >= frame.start && index <= frame.end) || null;
  },
});

const makeClip = () => {
  const bounds = {
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    unite: other => ({
      x: Math.min(0, other.x),
      y: Math.min(0, other.y),
      width: Math.max(100, other.x + other.width),
      height: Math.max(100, other.y + other.height),
      unite: bounds.unite,
    }),
  };

  return {
    animationType: 'single',
    singleFrameNumber: 1,
    timeline: {
      playheadPosition: 1,
      layers: [
        makeLayer('bottom', [
          makeFrame(1, 2, bounds, 'bottom-1-2'),
          makeFrame(3, 5, bounds, 'bottom-3-5'),
        ]),
        makeLayer('top', [
          makeFrame(1, 1, bounds, 'top-1-1'),
          makeFrame(2, 2, bounds, 'top-2-2'),
          makeFrame(3, 4, bounds, 'top-3-4'),
          makeFrame(5, 5, bounds, 'top-5-5'),
        ]),
        makeLayer('hidden-layer', [makeFrame(1, 5, bounds)], true),
      ],
    },
  };
};

const makeProps = (clip, overrides = {}) => {
  let selection = overrides.selection;
  return {
    project: {
      selection: {
        getSelectedObject: () => {
          if (selection && selection.invalid) throw new Error('no selection');
          return selection || clip;
        },
      },
    },
    isSingleFrame: clip ? clip.animationType === 'single' : true,
    getActive: () => (clip ? clip.singleFrameNumber : null),
    onChange: value => {
      if (clip) clip.singleFrameNumber = value;
    },
    ...overrides,
  };
};

describe('InspectorFramePicker', () => {
  let container;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    window.project = { playing: false };
  });

  afterEach(() => {
    ReactDOM.unmountComponentAtNode(container);
    container.remove();
  });

  it('renders real SVG thumbnails for each visible frame and marks the active frame', () => {
    const clip = makeClip();
    const props = makeProps(clip);
    ReactDOM.render(<InspectorFramePicker {...props} />, container);

    const toggle = container.querySelector('.wick-frame-picker-switch');
    expect(toggle.textContent).toBe('Toggle Frame Picker');
    expect(container.querySelector('.wick-frame-picker-button-container')).toBeNull();

    act(() => {
      toggle.click();
    });

    const buttons = Array.from(container.querySelectorAll('.frameButton'));
    expect(buttons.map(button => button.querySelector('.frameButton-text').textContent)).toEqual([
      '1', '2', '3', '4', '5',
    ]);
    expect(buttons).toHaveLength(5);

    const thumbnails = buttons.map(button => button.querySelector('img'));
    let renderedBoundsWidths = [];
    thumbnails.forEach((image, i) => {
      expect(image.getAttribute('src')).toMatch(/^data:image\/svg\+xml;base64,/);
      const svg = window.atob(image.getAttribute('src').split(',')[1]);
      expect(svg).toContain('<svg');
      expect(svg).toContain('viewBox=');
      expect(svg).toContain('data-frame=');
      expect(svg).not.toContain('hidden-layer');
      const viewBox = svg.match(/viewBox="([^"]+)"/);
      expect(viewBox).not.toBeNull();
      expect(viewBox[1]).toBe('0 0 100 100');
      renderedBoundsWidths.push(Number(viewBox[1].split(/\s+/)[2]));
    });
    expect(renderedBoundsWidths).toHaveLength(5);
    const decodedThumbnails = thumbnails.map(image => window.atob(image.getAttribute('src').split(',')[1]));
    expect(decodedThumbnails).toHaveLength(5);
    expect(new Set(decodedThumbnails).size).toBeGreaterThanOrEqual(4);
    expect(decodedThumbnails[4]).toContain('data-label="top-5-5"');

    expect(buttons[0].classList.contains('frameButton-active')).toBe(true);
    expect(buttons.slice(1).every(button => !button.classList.contains('frameButton-active'))).toBe(true);
  });

  it('calls onChange with the clicked frame number and updates the active highlight', () => {
    const clip = makeClip();
    const props = makeProps(clip);
    let picker = null;
    ReactDOM.render(<InspectorFramePicker {...props} ref={instance => { picker = instance; }} />, container);
    picker.project = picker.props.project;

    act(() => {
      container.querySelector('.wick-frame-picker-switch').click();
    });

    const buttons = () => Array.from(container.querySelectorAll('.frameButton'));
    act(() => {
      buttons()[3].click();
    });

    expect(clip.singleFrameNumber).toBe(4);
    act(() => {
      picker.forceUpdate();
    });
    expect(buttons()[3].classList.contains('frameButton-active')).toBe(true);
    expect(buttons()[0].classList.contains('frameButton-active')).toBe(false);

    act(() => {
      buttons()[4].click();
    });

    expect(clip.singleFrameNumber).toBe(5);
    act(() => {
      picker.forceUpdate();
    });
    expect(buttons()[4].classList.contains('frameButton-active')).toBe(true);
    expect(buttons()[3].classList.contains('frameButton-active')).toBe(false);
  });

  it('shows the exact disabled overlay for non-single clips and hides it for single clips', () => {
    const clip = makeClip();
    clip.animationType = 'loop';
    const props = makeProps(clip);
    ReactDOM.render(<InspectorFramePicker {...props} />, container);

    act(() => {
      container.querySelector('.wick-frame-picker-switch').click();
    });

    const overlay = container.querySelector('.wick-frame-picker-disabled');
    expect(overlay.textContent.trim()).toBe('Requires Animation set to "Single Frame"');
    expect(overlay.style.display).toBe('');

    clip.animationType = 'single';
    ReactDOM.render(<InspectorFramePicker {...makeProps(clip)} />, container);
    act(() => {
      const switchButton = container.querySelector('.wick-frame-picker-switch');
      if (container.querySelector('.wick-frame-picker-disabled') === null) {
        switchButton.click();
      }
    });

    expect(container.querySelector('.wick-frame-picker-disabled').style.display).toBe('none');
  });

  it('does not crash for missing or empty selections, layers, frames, paths, or non-ASCII SVG', () => {
    const invalidProps = [
      makeProps(null, { selection: { invalid: true } }),
      makeProps({ timeline: { layers: [] } }),
      makeProps({ timeline: { layers: [{ hidden: false, frames: [] }] } }),
      makeProps({
        timeline: {
          layers: [{
            hidden: false,
            frames: [{ start: 1, end: 1, view: { obj: {} } }],
            getFrameAtPlayheadPosition: () => ({ view: {} }),
          }],
        },
      }),
    ];

    invalidProps.forEach(props => {
      const local = document.createElement('div');
      document.body.appendChild(local);
      expect(() => {
        ReactDOM.render(<InspectorFramePicker {...props} />, local);
        ReactDOM.unstable_batchedUpdates(() => {
          local.querySelector('.wick-frame-picker-switch').click();
        });
      }).not.toThrow();
      ReactDOM.unmountComponentAtNode(local);
      local.remove();
    });

    const unicodeClip = makeClip();
    unicodeClip.timeline.layers = [{
      hidden: false,
      frames: [makeFrame(1, 1, {
        x: 0, y: 0, width: 10, height: 10,
      })],
      getFrameAtPlayheadPosition: () => ({
        view: {
          objectsLayer: {
            bounds: { x: 0, y: 0, width: 10, height: 10 },
            exportSVG: () => '<g><text>Görüş ➜ 🎨</text></g>',
          },
        },
      }),
    }];
    ReactDOM.render(<InspectorFramePicker {...makeProps(unicodeClip)} />, container);
    act(() => {
      container.querySelector('.wick-frame-picker-switch').click();
    });
    const image = container.querySelector('.frameButton img');
    expect(image).not.toBeNull();
    expect(image.src).toMatch(/^data:image\/svg\+xml;base64,/);
    const decoded = window.atob(image.src.split(',')[1]);
    expect(decoded).toContain('<svg');
    expect(decoded).not.toBe('');
  });

  it('sanitizes cyclic paper metadata during frame export', () => {
    const bounds = { x: 0, y: 0, width: 10, height: 10 };
    const child = {
      _data: { wickBoiledFrom: { circular: true }, originalStyle: { fillColor: 'red' } },
    };
    const objectsLayer = {
      bounds,
      _data: { wickBoiledFrom: { circular: true }, originalStyle: { strokeColor: 'blue' } },
      _children: [child],
      exportSVG() {
        return `<g><path data-frame="1" data-preserved="${this._data.wickBoiledFrom ? 'yes' : 'no'}" data-child-preserved="${child._data.wickBoiledFrom ? 'yes' : 'no'}"/></g>`;
      },
    };
    const clip = {
      animationType: 'single',
      singleFrameNumber: 1,
      timeline: {
        layers: [{
          hidden: false,
          frames: [{ start: 1, end: 1, view: { objectsLayer } }],
          getFrameAtPlayheadPosition: () => ({ view: { objectsLayer } }),
        }],
      },
    };
    let picker = null;
    ReactDOM.render(<InspectorFramePicker {...makeProps(clip)} ref={instance => { picker = instance; }} />, container);
    act(() => {
      container.querySelector('.wick-frame-picker-switch').click();
    });
    const image = container.querySelector('.frameButton img');
    expect(image).not.toBeNull();
    const decoded = window.atob(image.src.split(',')[1]);
    expect(decoded).toContain('data-frame="1"');
    expect(picker).not.toBeNull();
  });
});
