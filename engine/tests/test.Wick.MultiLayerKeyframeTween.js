describe('Multi-layer Add Keyframe / Add Tween', function () {
    // Regression suite for timeline operations that span multiple layers.
    //
    // Both Add Keyframe and Add Tween must use the playhead as their destination
    // and must touch every selected layer, never just the active layer.

    var square = function (x, y) {
        return TestUtils.paperToWickPath(new paper.Path.Rectangle({
            from: new paper.Point(x || 50, y || 50),
            to: new paper.Point((x || 50) + 50, (y || 50) + 50),
            fillColor: 'red',
        }));
    };

    var makeLayers = function (count) {
        var project = new Wick.Project();
        for (var i = 1; i < count; i++) {
            project.activeTimeline.addLayer(new Wick.Layer());
        }
        return project;
    };

    var addFrame = function (layer, start, end, withArtwork) {
        var frame = new Wick.Frame({ start: start, end: end });
        layer.addFrame(frame);
        if (withArtwork) frame.addPath(square(10, 10));
        return frame;
    };

    var layerState = function (layer) {
        return layer.frames.slice().sort(function (a, b) {
            return a.start - b.start;
        }).map(function (frame) {
            return {
                start: frame.start,
                end: frame.end,
                paths: frame.paths.length,
                clips: frame.clips.length,
                tweens: frame.tweens.map(function (tween) { return tween.playheadPosition; }),
                pathTypes: frame.paths.map(function (path) { return path.pathType; }),
            };
        });
    };

    var pushHistory = function (project, name) {
        project.history.pushState(Wick.History.StateType.ONLY_VISIBLE_OBJECTS, name || 'Test');
    };

    describe('Add Keyframe across multiple layers', function () {
        it('creates one keyframe on a layer with multiple selected frames (no duplicates)', function () {
            var project = makeLayers(1);
            var layer = project.activeTimeline.layers[0];
            layer.frames.forEach(function (frame) { layer.removeFrame(frame); });

            var frame = addFrame(layer, 1, 10, true);
            project.selection.select(frame);

            project.activeTimeline.playheadPosition = 5;
            var created = project.insertKeyframesAtPlayhead(project.activeTimeline.playheadPosition);

            expect(created.length).to.equal(1);
            expect(layer.frames.length).to.equal(2);
            expect(layer.getFrameAtPlayheadPosition(1).end).to.equal(4);
            expect(layer.getFrameAtPlayheadPosition(5).start).to.equal(5);
            expect(layer.getFrameAtPlayheadPosition(5).end).to.equal(10);
            expect(layer.getFrameAtPlayheadPosition(5).paths.length).to.equal(1);
        });

        it('creates keyframes on two selected layers at the playhead (not at selected source positions)', function () {
            var project = makeLayers(2);
            var layerA = project.activeTimeline.layers[0];
            var layerB = project.activeTimeline.layers[1];
            layerA.frames.forEach(function (frame) { layerA.removeFrame(frame); });
            layerB.frames.forEach(function (frame) { layerB.removeFrame(frame); });

            var frameA = addFrame(layerA, 1, 10, true);
            var frameB = addFrame(layerB, 1, 10, true);

            // Select frames from both layers.
            project.selection.select(frameA);
            project.selection.select(frameB);

            // Active layer stays A. Playhead is far from the frames' starts.
            project.activeTimeline.activeLayerIndex = 0;
            project.activeTimeline.playheadPosition = 7;

            var created = project.insertKeyframesAtPlayhead();

            expect(created.length).to.equal(2);
            expect(layerA.getFrameAtPlayheadPosition(7).start).to.equal(7);
            expect(layerA.getFrameAtPlayheadPosition(7).end).to.equal(10);
            expect(layerA.getFrameAtPlayheadPosition(1).end).to.equal(6);
            expect(layerB.getFrameAtPlayheadPosition(7).start).to.equal(7);
            expect(layerB.getFrameAtPlayheadPosition(7).end).to.equal(10);
            expect(layerB.getFrameAtPlayheadPosition(1).end).to.equal(6);
            // Both layers got their own artwork copy and no object type change.
            expect(layerA.getFrameAtPlayheadPosition(7).paths.length).to.equal(1);
            expect(layerB.getFrameAtPlayheadPosition(7).paths.length).to.equal(1);
            expect(layerA.getFrameAtPlayheadPosition(7).clips.length).to.equal(0);
            expect(layerB.getFrameAtPlayheadPosition(7).clips.length).to.equal(0);
        });

        it('creates keyframes across three or more selected layers', function () {
            var project = makeLayers(3);
            var layers = project.activeTimeline.layers;

            layers.forEach(function (layer) {
                layer.frames.forEach(function (frame) { layer.removeFrame(frame); });
            });

            var frames = layers.map(function (layer) { return addFrame(layer, 1, 12, true); });

            frames.forEach(function (frame) { project.selection.select(frame); });

            project.activeTimeline.activeLayerIndex = 1;
            project.activeTimeline.playheadPosition = 9;
            project.insertKeyframesAtPlayhead();

            layers.forEach(function (layer) {
                expect(layer.getFrameAtPlayheadPosition(9).start).to.equal(9);
                expect(layer.getFrameAtPlayheadPosition(9).paths.length).to.equal(1);
                expect(layer.getFrameAtPlayheadPosition(1).end).to.equal(8);
            });
        });

        it('handles selected frames at different positions and different layer lengths', function () {
            var project = makeLayers(3);
            var layerA = project.activeTimeline.layers[0];
            var layerB = project.activeTimeline.layers[1];
            var layerC = project.activeTimeline.layers[2];
            [layerA, layerB, layerC].forEach(function (layer) {
                layer.frames.forEach(function (frame) { layer.removeFrame(frame); });
            });

            // A: 1..4, B: 1..9, C: 1..2 (plus its default frame)
            var frameA = addFrame(layerA, 1, 4, true);
            var frameB = addFrame(layerB, 1, 9, true);
            var frameC = addFrame(layerC, 1, 2, false);

            project.selection.select(frameA);
            project.selection.select(frameB);
            project.selection.select(frameC);

            project.activeTimeline.playheadPosition = 3;
            project.insertKeyframesAtPlayhead();

            // A was 1..4, split at 3 into 1..2 and 3..4.
            expect(layerA.getFrameAtPlayheadPosition(3).start).to.equal(3);
            expect(layerA.getFrameAtPlayheadPosition(3).end).to.equal(4);
            // B was 1..9, split at 3 into 1..2 and 3..9.
            expect(layerB.getFrameAtPlayheadPosition(3).start).to.equal(3);
            expect(layerB.getFrameAtPlayheadPosition(3).end).to.equal(9);
            // C has no frame at 3: a blank keyframe is created there.
            expect(layerC.getFrameAtPlayheadPosition(3)).to.not.equal(null);
            expect(layerC.getFrameAtPlayheadPosition(3).paths.length).to.equal(0);
        });

        it('does not duplicate an existing keyframe at the playhead', function () {
            var project = makeLayers(2);
            var layerA = project.activeTimeline.layers[0];
            var layerB = project.activeTimeline.layers[1];
            [layerA, layerB].forEach(function (layer) {
                layer.frames.forEach(function (frame) { layer.removeFrame(frame); });
            });

            var frameA = addFrame(layerA, 1, 10, true);
            var frameB = addFrame(layerB, 1, 10, true);

            project.selection.select(frameA);
            project.selection.select(frameB);
            project.activeTimeline.playheadPosition = 1;
            project.insertKeyframesAtPlayhead();

            expect(layerA.frames.length).to.equal(1);
            expect(layerB.frames.length).to.equal(1);
            expect(layerA.getFrameAtPlayheadPosition(1)).to.equal(frameA);
            expect(layerB.getFrameAtPlayheadPosition(1)).to.equal(frameB);
        });

        it('preserves object types (Path/Text/Image/Clip) and never wraps in a Clip', function () {
            var project = makeLayers(2);
            var layerA = project.activeTimeline.layers[0];
            var layerB = project.activeTimeline.layers[1];
            [layerA, layerB].forEach(function (layer) {
                layer.frames.forEach(function (frame) { layer.removeFrame(frame); });
            });

            var imageAsset = new Wick.ImageAsset({
                filename: 'foo.png',
                src: TestUtils.TEST_IMG_SRC_PNG,
            });
            project.addAsset(imageAsset);

            var frameA = addFrame(layerA, 1, 10, true);
            frameA.addPath(TestUtils.paperToWickPath(new paper.PointText({ content: 'foo' })));
            frameA.addPath(Wick.Path.createImagePathSync(imageAsset));
            var clipA = new Wick.Clip();
            clipA.addObjects([new Wick.Path({ json: TestUtils.TEST_PATH_JSON_RED_SQUARE })]);
            frameA.addClip(clipA);

            var frameB = addFrame(layerB, 1, 10, true);

            project.selection.select(frameA);
            project.selection.select(frameB);
            project.activeTimeline.playheadPosition = 5;
            project.insertKeyframesAtPlayhead();

            var newA = layerA.getFrameAtPlayheadPosition(5);
            var newB = layerB.getFrameAtPlayheadPosition(5);

            // The original frameA keeps its types and the new keyframe has an
            // independent copy with the same types, no extra Clip wrapping.
            expect(frameA.clips.length).to.equal(1);
            expect(frameA.paths.length).to.equal(3);
            expect(newA.clips.length).to.equal(1);
            expect(newA.paths.length).to.equal(3);
            expect(newA.paths.map(function (p) { return p.pathType; }).sort().join(','))
                .to.equal('image,path,text');
            expect(frameB.clips.length).to.equal(0);
            expect(newB.clips.length).to.equal(0);
            expect(newB.paths.length).to.equal(1);
        });

        it('handles empty frames and held exposures without changing unrelated frames', function () {
            var project = makeLayers(2);
            var layerA = project.activeTimeline.layers[0];
            var layerB = project.activeTimeline.layers[1];
            [layerA, layerB].forEach(function (layer) {
                layer.frames.forEach(function (frame) { layer.removeFrame(frame); });
            });

            // Empty layer A (a blank frame), held layer B.
            var emptyA = addFrame(layerA, 1, 10, false);
            var heldB = addFrame(layerB, 1, 10, true);

            project.selection.select(emptyA);
            project.selection.select(heldB);
            project.activeTimeline.playheadPosition = 6;
            project.insertKeyframesAtPlayhead();

            var newA = layerA.getFrameAtPlayheadPosition(6);
            var newB = layerB.getFrameAtPlayheadPosition(6);
            expect(newA.start).to.equal(6);
            expect(newA.paths.length).to.equal(0);
            expect(newB.start).to.equal(6);
            expect(newB.paths.length).to.equal(1);
            // Held exposure split exactly at the playhead.
            expect(layerB.getFrameAtPlayheadPosition(1).end).to.equal(5);
        });

        it('leaves unselected layers and unrelated frames untouched', function () {
            var project = makeLayers(3);
            var layerA = project.activeTimeline.layers[0];
            var layerB = project.activeTimeline.layers[1];
            var layerC = project.activeTimeline.layers[2];
            [layerA, layerB, layerC].forEach(function (layer) {
                layer.frames.forEach(function (frame) { layer.removeFrame(frame); });
            });

            var frameA = addFrame(layerA, 1, 10, true);
            var frameB = addFrame(layerB, 1, 10, true);
            var unrelated = addFrame(layerC, 1, 10, true);
            var before = layerState(layerC);

            project.selection.select(frameA);
            project.selection.select(frameB);
            project.activeTimeline.playheadPosition = 4;
            project.insertKeyframesAtPlayhead();

            expect(layerState(layerC)).to.eql(before);
        });

        it('keeps the single-layer workflow when only one layer is selected', function () {
            var project = makeLayers(2);
            var layerA = project.activeTimeline.layers[0];
            var layerB = project.activeTimeline.layers[1];
            [layerA, layerB].forEach(function (layer) {
                layer.frames.forEach(function (frame) { layer.removeFrame(frame); });
            });

            var frameA = addFrame(layerA, 1, 10, true);
            var frameB = addFrame(layerB, 1, 10, true);
            var beforeB = layerState(layerB);

            project.selection.select(frameA);
            project.activeTimeline.playheadPosition = 3;
            project.insertKeyframesAtPlayhead();

            expect(layerA.getFrameAtPlayheadPosition(3).start).to.equal(3);
            expect(layerState(layerB)).to.eql(beforeB);
            // Existing frame references are preserved.
            expect(frameB.parentLayer).to.equal(layerB);
        });
    });

    // Round-trip a project through the same serialized format used to save and
    // reopen a project (project + all active objects).
    var saveAndReopen = function (project) {
        var data = Wick.AutoSave.generateAutosaveData(project);
        Wick.ObjectCache.clear();

        data.objectsData.forEach(function (objectData) {
            Wick.Base.fromData(objectData);
        });
        var reopened = Wick.Base.fromData(data.projectData);

        // Force lazy child resolution after load.
        reopened.activeTimeline.layers.forEach(function (layer) {
            layer.frames.forEach(function (frame) { frame.getChildren(); });
        });

        return reopened;
    };

    describe('Add Keyframe undo/redo and persistence', function () {
        it('undoes and redoes a multi-layer keyframe operation as one action', function () {
            Wick.ObjectCache.clear();
            var project = makeLayers(3);
            var layers = project.activeTimeline.layers;
            layers.forEach(function (layer) {
                layer.frames.forEach(function (frame) { layer.removeFrame(frame); });
            });
            var frames = layers.map(function (layer) { return addFrame(layer, 1, 10, true); });

            project.selection.select(frames[0]);
            project.selection.select(frames[1]);
            project.selection.select(frames[2]);
            project.activeTimeline.playheadPosition = 5;
            pushHistory(project, 'Before keyframes');

            project.insertKeyframesAtPlayhead();
            pushHistory(project, 'Add Keyframe');

            expect(layers[0].frames.length).to.equal(2);
            expect(layers[1].frames.length).to.equal(2);
            expect(layers[2].frames.length).to.equal(2);

            expect(project.undo()).to.equal(true);
            layers.forEach(function (layer) {
                expect(layer.frames.length).to.equal(1);
                expect(layer.frames[0].start).to.equal(1);
                expect(layer.frames[0].end).to.equal(10);
            });

            expect(project.redo()).to.equal(true);
            layers.forEach(function (layer) {
                expect(layer.frames.length).to.equal(2);
                expect(layer.getFrameAtPlayheadPosition(5).start).to.equal(5);
                expect(layer.getFrameAtPlayheadPosition(1).end).to.equal(4);
                expect(layer.getFrameAtPlayheadPosition(5).paths.length).to.equal(1);
            });
        });

        it('preserves keyframes across save and reopen', function () {
            Wick.ObjectCache.clear();
            var project = makeLayers(2);
            var layerA = project.activeTimeline.layers[0];
            var layerB = project.activeTimeline.layers[1];
            [layerA, layerB].forEach(function (layer) {
                layer.frames.forEach(function (frame) { layer.removeFrame(frame); });
            });
            var frameA = addFrame(layerA, 1, 10, true);
            var frameB = addFrame(layerB, 1, 10, true);

            project.selection.select(frameA);
            project.selection.select(frameB);
            project.activeTimeline.playheadPosition = 6;
            project.insertKeyframesAtPlayhead();

            var reopened = saveAndReopen(project);
            var reopenedLayers = reopened.activeTimeline.layers;
            expect(reopenedLayers[0].frames.length).to.equal(2);
            expect(reopenedLayers[1].frames.length).to.equal(2);
            expect(reopenedLayers[0].getFrameAtPlayheadPosition(6).start).to.equal(6);
            expect(reopenedLayers[1].getFrameAtPlayheadPosition(6).start).to.equal(6);
            expect(reopenedLayers[0].getFrameAtPlayheadPosition(6).paths.length).to.equal(1);
            expect(reopenedLayers[1].getFrameAtPlayheadPosition(6).paths.length).to.equal(1);
        });

        it('does not leave partial state when one layer cannot complete the operation', function () {
            Wick.ObjectCache.clear();
            var project = makeLayers(2);
            var layerA = project.activeTimeline.layers[0];
            var layerB = project.activeTimeline.layers[1];
            [layerA, layerB].forEach(function (layer) {
                layer.frames.forEach(function (frame) { layer.removeFrame(frame); });
            });
            var frameA = addFrame(layerA, 1, 10, true);
            var frameB = addFrame(layerB, 1, 10, true);
            project.selection.select(frameA);
            project.selection.select(frameB);
            project.activeTimeline.playheadPosition = 5;

            var original = layerB.insertKeyframe;
            layerB.insertKeyframe = function () { throw new Error('boom'); };

            var threw = false;
            try {
                project.insertKeyframesAtPlayhead();
            } catch (err) {
                threw = true;
            }
            layerB.insertKeyframe = original;

            expect(threw).to.equal(true);
            expect(layerA.frames.length).to.equal(1);
            expect(layerA.getFrameAtPlayheadPosition(1).end).to.equal(10);
            expect(layerB.frames.length).to.equal(1);
            expect(layerB.getFrameAtPlayheadPosition(1).end).to.equal(10);
        });
    });

    describe('Add Tween across multiple layers', function () {
        it('creates a tween on every selected layer at the playhead', function () {
            var project = makeLayers(3);
            var layers = project.activeTimeline.layers;
            layers.forEach(function (layer) {
                layer.frames.forEach(function (frame) { layer.removeFrame(frame); });
            });
            var frames = layers.map(function (layer) { return addFrame(layer, 1, 8, true); });
            frames.forEach(function (frame) { project.selection.select(frame); });

            project.activeTimeline.activeLayerIndex = 0;
            project.activeTimeline.playheadPosition = 4;
            project.createTween();

            layers.forEach(function (layer) {
                expect(layer.getFrameAtPlayheadPosition(4).tweens.length).to.equal(1);
            });
        });

        it('uses each layer\'s own source and destination keyframes', function () {
            var project = makeLayers(2);
            var layerA = project.activeTimeline.layers[0];
            var layerB = project.activeTimeline.layers[1];
            [layerA, layerB].forEach(function (layer) {
                layer.frames.forEach(function (frame) { layer.removeFrame(frame); });
            });

            // Layer A: keyframe at 1..5 then a keyframe at 6..8.
            var a1 = addFrame(layerA, 1, 5, true);
            var a2 = addFrame(layerA, 6, 8, true);
            // Layer B: keyframe at 1..3 then a keyframe at 4..10 (different length).
            var b1 = addFrame(layerB, 1, 3, true);
            var b2 = addFrame(layerB, 4, 10, true);

            project.selection.select(a1);
            project.selection.select(a2);
            project.selection.select(b1);
            project.selection.select(b2);
            project.activeTimeline.playheadPosition = 1;
            project.createTween();

            expect(layerA.getFrameAtPlayheadPosition(1).tweens.length).to.be.at.least(1);
            expect(layerB.getFrameAtPlayheadPosition(1).tweens.length).to.be.at.least(1);

            // Destination keyframe on each layer is preserved.
            expect(layerA.getFrameAtPlayheadPosition(6).paths.length).to.equal(1);
            expect(layerB.getFrameAtPlayheadPosition(4).paths.length).to.equal(1);
        });

        it('does not create tweens on unselected layers', function () {
            var project = makeLayers(3);
            var layerA = project.activeTimeline.layers[0];
            var layerB = project.activeTimeline.layers[1];
            var layerC = project.activeTimeline.layers[2];
            [layerA, layerB, layerC].forEach(function (layer) {
                layer.frames.forEach(function (frame) { layer.removeFrame(frame); });
            });

            var frameA = addFrame(layerA, 1, 8, true);
            var frameB = addFrame(layerB, 1, 8, true);
            var frameC = addFrame(layerC, 1, 8, true);
            var beforeC = layerState(layerC);

            project.selection.select(frameA);
            project.selection.select(frameB);
            project.activeTimeline.playheadPosition = 1;
            project.createTween();

            expect(layerA.getFrameAtPlayheadPosition(1).tweens.length).to.equal(1);
            expect(layerB.getFrameAtPlayheadPosition(1).tweens.length).to.equal(1);
            expect(layerState(layerC)).to.eql(beforeC);
        });

        it('handles empty layers in a multi-layer selection without breaking other layers', function () {
            var project = makeLayers(2);
            var layerA = project.activeTimeline.layers[0];
            var layerB = project.activeTimeline.layers[1];
            [layerA, layerB].forEach(function (layer) {
                layer.frames.forEach(function (frame) { layer.removeFrame(frame); });
            });
            var emptyA = addFrame(layerA, 1, 8, false);
            var contentB = addFrame(layerB, 1, 8, true);

            project.selection.select(emptyA);
            project.selection.select(contentB);
            project.activeTimeline.playheadPosition = 3;
            project.createTween();

            // The contentful layer still got its tween at the playhead.
            expect(layerB.getFrameAtPlayheadPosition(3).tweens.length).to.equal(1);
            // The empty layer got a blank tween, matching single-frame createTween behavior.
            expect(layerA.getFrameAtPlayheadPosition(3).tweens.length).to.equal(1);
        });
    });

    describe('Add Tween undo/redo and persistence', function () {
        it('undoes and redoes a multi-layer tween operation as one action', function () {
            Wick.ObjectCache.clear();
            var project = makeLayers(2);
            var layerA = project.activeTimeline.layers[0];
            var layerB = project.activeTimeline.layers[1];
            [layerA, layerB].forEach(function (layer) {
                layer.frames.forEach(function (frame) { layer.removeFrame(frame); });
            });
            var frameA = addFrame(layerA, 1, 8, true);
            var frameB = addFrame(layerB, 1, 8, true);

            project.selection.select(frameA);
            project.selection.select(frameB);
            project.activeTimeline.playheadPosition = 4;
            pushHistory(project, 'Before tween');
            project.createTween();
            pushHistory(project, 'Add Tween');

            expect(layerA.getFrameAtPlayheadPosition(4).tweens.length).to.equal(1);
            expect(layerB.getFrameAtPlayheadPosition(4).tweens.length).to.equal(1);

            expect(project.undo()).to.equal(true);
            expect(layerA.getFrameAtPlayheadPosition(4)).to.equal(frameA);
            expect(layerA.frames.length).to.equal(1);
            expect(layerA.frames[0].tweens.length).to.equal(0);
            expect(layerB.frames.length).to.equal(1);
            expect(layerB.frames[0].tweens.length).to.equal(0);

            expect(project.redo()).to.equal(true);
            expect(layerA.getFrameAtPlayheadPosition(4).tweens.length).to.equal(1);
            expect(layerB.getFrameAtPlayheadPosition(4).tweens.length).to.equal(1);
        });

        it('preserves tweens across save and reopen', function () {
            Wick.ObjectCache.clear();
            var project = makeLayers(2);
            var layerA = project.activeTimeline.layers[0];
            var layerB = project.activeTimeline.layers[1];
            [layerA, layerB].forEach(function (layer) {
                layer.frames.forEach(function (frame) { layer.removeFrame(frame); });
            });
            var frameA = addFrame(layerA, 1, 8, true);
            var frameB = addFrame(layerB, 1, 8, true);

            project.selection.select(frameA);
            project.selection.select(frameB);
            project.activeTimeline.playheadPosition = 4;
            project.createTween();

            var reopened = saveAndReopen(project);
            var reopenedLayers = reopened.activeTimeline.layers;
            expect(reopenedLayers[0].getFrameAtPlayheadPosition(4).tweens.length).to.equal(1);
            expect(reopenedLayers[1].getFrameAtPlayheadPosition(4).tweens.length).to.equal(1);
        });
    });

    describe('Single-layer behavior remains unchanged', function () {
        it('creates a tween on a single selected frame exactly as before', function () {
            var project = new Wick.Project();
            var frame = project.activeFrame;
            frame.addPath(square(50, 50));
            frame.addPath(square(100, 100));
            frame.end = 8;

            project.selection.select(frame);
            project.createTween();

            expect(frame.clips.length).to.equal(1);
            expect(frame.paths.length).to.equal(0);
            expect(frame.tweens.length).to.equal(1);
        });

        it('creates a tween on the active layer frame when nothing is selected', function () {
            var project = makeLayers(2);
            var layerA = project.activeTimeline.layers[0];
            var layerB = project.activeTimeline.layers[1];
            [layerA, layerB].forEach(function (layer) {
                layer.frames.forEach(function (frame) { layer.removeFrame(frame); });
            });
            var frameA = addFrame(layerA, 1, 8, true);
            var frameB = addFrame(layerB, 1, 8, true);

            project.selection.clear();
            project.activeTimeline.activeLayerIndex = 0;
            project.activeTimeline.playheadPosition = 2;
            project.createTween();

            expect(layerA.getFrameAtPlayheadPosition(2).tweens.length).to.equal(1);
            // Layer B is not active and not selected: untouched.
            expect(layerB.frames.length).to.equal(1);
            expect(layerB.frames[0].tweens.length).to.equal(0);
        });
    });
});
