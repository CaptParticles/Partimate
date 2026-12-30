/*
 * Copyright I don't know
 */

import React, { Component } from 'react';

import './_inspectorframepicker.scss';

import WickInput from 'Editor/Util/WickInput/WickInput';
import InspectorFrameButton from './InspectorFrameButton/InspectorFrameButton';

class InspectorFramePicker extends Component {
    constructor(props) {
        super(props);
        this.state = {
            showFramePicker: false
        };
        this.project = this.props.project;
        this.getActive = this.props.getActive;
        this.onChange = this.props.onChange;
    }

    getSelectedClip() {
        try {
            let project = this.project || this.props.project;
            if (!project || !project.selection || typeof project.selection.getSelectedObject !== 'function') {
                return null;
            }
            let selectedObject = project.selection.getSelectedObject();
            if (!selectedObject || !selectedObject.timeline || !Array.isArray(selectedObject.timeline.layers)) {
                return null;
            }
            return selectedObject;
        } catch (error) {
            return null;
        }
    }

    getVisibleLayers(selectClip) {
        let layers = selectClip && selectClip.timeline && selectClip.timeline.layers;
        if (!Array.isArray(layers)) return [];
        let visibleLayers = layers.filter(layer => layer && !layer.hidden && Array.isArray(layer.frames));
        visibleLayers.reverse();
        return visibleLayers;
    }

    getSvgBounds(paths) {
        let bounds;
        paths.forEach(path => {
            if (!path || !path.bounds) return;
            if (!bounds) bounds = path.bounds;
            else if (typeof bounds.unite === 'function') bounds = bounds.unite(path.bounds);
        });
        return bounds;
    }

    sanitizeFrameData(item, seen) {
        if (!item || typeof item !== 'object') return;
        if (!seen) seen = new WeakSet();
        if (seen.has(item)) return;
        seen.add(item);
        if (item._data && typeof item._data === 'object') {
            delete item._data.wickBoiledFrom;
            delete item._data.originalStyle;
            delete item._data.wickBoilSource;
            delete item._data.wickBoilSourcePose;
            delete item._data.wickBoilBakedSettings;
        }
        if (Array.isArray(item._children)) {
            item._children.forEach(child => this.sanitizeFrameData(child, seen));
        }
    }

    ensureFrameRender(frame) {
        if (!frame || !frame.view || typeof frame.view.render !== 'function') return;
        let framePath = frame.view.objectsLayer;
        if (!framePath) return;
        if (!framePath.children || framePath.children.length === 0) {
            try {
                frame.view.render();
            } catch (error) {
                return;
            }
        }
    }

    exportFrameSVG(framePath) {
        let originalData;
        let sanitized = false;
        if (framePath._data && typeof framePath._data === 'object') {
            originalData = framePath._data;
            framePath._data = {};
            sanitized = true;
        }
        this.sanitizeFrameData(framePath);
        try {
            return framePath.exportSVG({ asString: true });
        } catch (error) {
            return null;
        } finally {
            if (sanitized) {
                framePath._data = originalData;
            }
        }
    }

    encodeSVG(svg) {
        try {
            let bytes = new Uint8Array(svg.length);
            for (let i = 0; i < svg.length; i++) {
                let code = svg.charCodeAt(i);
                bytes[i] = code <= 0xff ? code : 63;
            }
            let binary = '';
            let chunkSize = 0x8000;
            for (let i = 0; i < bytes.length; i += chunkSize) {
                binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
            }
            return window.btoa(binary);
        } catch (error) {
            try {
                return window.btoa(svg);
            } catch (fallbackError) {
                return '';
            }
        }
    }

    fetchSVGs() {
        let selectClip = this.getSelectedClip();
        let visibleLayers = this.getVisibleLayers(selectClip);
        if (!visibleLayers.length) return [];

        let firstFrame = null;
        let lastFrame = 0;
        visibleLayers.forEach(layer => {
            layer.frames.forEach(frame => {
                if (!frame || !Number.isFinite(frame.start) || !Number.isFinite(frame.end)) return;
                let start = Math.max(1, Math.floor(frame.start));
                let end = Math.floor(frame.end);
                if (end < start) return;
                if (!firstFrame || start < firstFrame) firstFrame = start;
                if (end > lastFrame) lastFrame = end;
            });
        });
        if (!firstFrame || lastFrame < firstFrame) return [];

        let clipFrameImages = [];
        for (let index = firstFrame; index <= lastFrame; index++) {
            let layerFrameSVGContent = '';
            let framePaths = [];
            visibleLayers.forEach(layer => {
                if (typeof layer.getFrameAtPlayheadPosition !== 'function') return;
                let frame = layer.getFrameAtPlayheadPosition(index);
                if (!frame) return;
                this.ensureFrameRender(frame);
                let framePath = frame.view && frame.view.objectsLayer;
                if (!framePath) return;
                if (typeof framePath.exportSVG !== 'function') return;
                framePaths.push(framePath);
                let frameSVG = this.exportFrameSVG(framePath);
                if (frameSVG) layerFrameSVGContent += frameSVG;
            });
            if (!layerFrameSVGContent) continue;
            let svgBounds = this.getSvgBounds(framePaths);
            if (!svgBounds) continue;
            let viewBox = `viewBox="${svgBounds.x} ${svgBounds.y} ${svgBounds.width} ${svgBounds.height}"`;
            let layerFrameSVG = `<svg version="1.1" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ${viewBox}>${layerFrameSVGContent}</svg>`;

            let encodedFrame = this.encodeSVG(layerFrameSVG);
            if (!encodedFrame) continue;
            clipFrameImages.push([`data:image/svg+xml;base64,${encodedFrame}`, index]);
        }

        return clipFrameImages.map(item => [(<img src={item[0]} alt="" />), item[1]]);
    }

    render() {
        let switchFramePicker = previous => {
            return {showFramePicker: !previous.showFramePicker};
        }

        let frameButtons = this.fetchSVGs().map((item) => {
            return (<InspectorFrameButton label={item[1]} key={item[1]} onClick={() => this.onChange(item[1])} isActive={this.getActive() === item[1]}>{item[0]}</InspectorFrameButton>);
        });

        return (
            <div className="inspector-item">
                <WickInput type="button" className="wick-frame-picker-switch"
                onClick={
                    () => this.setState(switchFramePicker)
                }>
                    Toggle Frame Picker
                </WickInput>
                {this.state.showFramePicker &&
                <div className="wick-frame-picker-button-container">
                    {frameButtons}
                    <div className="wick-frame-picker-disabled"
                        style={{display: this.props.isSingleFrame ? "none" : ""}}>
                        Requires Animation set to "Single Frame"
                    </div>
                </div>
                }
            </div>
        );
    }
}

export default InspectorFramePicker
