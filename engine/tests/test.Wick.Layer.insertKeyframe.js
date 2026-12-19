describe('Wick.Layer#insertKeyframe', function() {
    // Regression suite for the keyframe -> Clip bug.
    //
    // insertKeyframe() must split a frame WITHOUT changing the type of any
    // object on it. Wrapping artwork into a Wick.Clip is the job of
    // createTween() / Make Clip, never of creating a keyframe.

    var squareJSON = function() {
        return TestUtils.TEST_PATH_JSON_RED_SQUARE;
    };

    var addSquare = function(frame) {
        var path = new Wick.Path({ json: squareJSON() });
        frame.addPath(path);
        return path;
    };

    var addClipWithSquare = function(frame) {
        var clip = new Wick.Clip();
        var path = new Wick.Path({ json: squareJSON() });
        clip.addObjects([path]);
        frame.addClip(clip);
        return clip;
    };

    var typesOf = function(frame) {
        return {
            paths: frame.paths.map(function(path) { return path.classname; }),
            clips: frame.clips.map(function(clip) { return clip.classname; })
        };
    };

    describe('#insertKeyframe preserves object types', function () {
        it('should keep a single Path a Path (not convert it to a Clip)', function() {
            var layer = new Wick.Layer();
            var frame = new Wick.Frame({ start: 1, end: 10 });
            layer.addFrame(frame);
            addSquare(frame);

            var newFrame = layer.insertKeyframe(5);

            expect(layer.frames.length).to.equal(2);
            expect(frame.paths.length).to.equal(1);
            expect(frame.clips.length).to.equal(0);
            expect(newFrame.paths.length).to.equal(1);
            expect(newFrame.clips.length).to.equal(0);
            expect(frame.paths[0].classname).to.equal('Path');
            expect(newFrame.paths[0].classname).to.equal('Path');
        });

        it('should keep multiple Paths on the same frame as Paths', function() {
            var layer = new Wick.Layer();
            var frame = new Wick.Frame({ start: 1, end: 10 });
            layer.addFrame(frame);
            addSquare(frame);
            addSquare(frame);
            addSquare(frame);

            var newFrame = layer.insertKeyframe(4);

            expect(frame.paths.length).to.equal(3);
            expect(frame.clips.length).to.equal(0);
            expect(newFrame.paths.length).to.equal(3);
            expect(newFrame.clips.length).to.equal(0);
        });

        it('should keep an existing Clip a Clip', function() {
            var layer = new Wick.Layer();
            var frame = new Wick.Frame({ start: 1, end: 10 });
            layer.addFrame(frame);
            var clip = addClipWithSquare(frame);

            var newFrame = layer.insertKeyframe(6);

            expect(frame.clips.length).to.equal(1);
            expect(newFrame.clips.length).to.equal(1);
            expect(frame.clips[0].classname).to.equal('Clip');
            expect(newFrame.clips[0].classname).to.equal('Clip');
            expect(frame.clips[0]).to.equal(clip);
        });

        it('should not nest existing Clips inside a new Clip', function() {
            var layer = new Wick.Layer();
            var frame = new Wick.Frame({ start: 1, end: 10 });
            layer.addFrame(frame);
            addClipWithSquare(frame);
            addSquare(frame);

            var newFrame = layer.insertKeyframe(5);

            // One clip and one path, and the clip must not have swallowed the path.
            expect(frame.clips.length).to.equal(1);
            expect(frame.paths.length).to.equal(1);
            expect(newFrame.clips.length).to.equal(1);
            expect(newFrame.paths.length).to.equal(1);
            expect(frame.clips[0].activeFrame.paths.length).to.equal(1);
            expect(newFrame.clips[0].activeFrame.paths.length).to.equal(1);
        });

        it('should produce independent copies (not shared references)', function() {
            var layer = new Wick.Layer();
            var frame = new Wick.Frame({ start: 1, end: 10 });
            layer.addFrame(frame);
            addSquare(frame);

            var newFrame = layer.insertKeyframe(5);

            expect(frame.paths[0]).not.to.equal(newFrame.paths[0]);
            expect(frame.paths[0].uuid).not.to.equal(newFrame.paths[0].uuid);
        });

        it('should not silently drop artwork when the frame cannot be split', function() {
            var project = new Wick.Project();
            var frame = project.activeFrame;
            frame.addPath(TestUtils.paperToWickPath(new paper.PointText({ content: 'foo' })));
            expect(frame.start).to.equal(1);
            expect(frame.end).to.equal(1);

            // A single-frame exposure has nothing on the far side of the playhead.
            project.activeLayer.insertKeyframe(5);

            // The exposure is left exactly as it was. Artwork must never be dropped.
            var totalPaths = 0;
            var totalClips = 0;
            project.activeLayer.frames.forEach(function(f) {
                totalPaths += f.paths.length;
                totalClips += f.clips.length;
            });
            expect(totalPaths).to.equal(1);
            expect(totalClips).to.equal(0);
        });

        it('should keep an Image path an Image path', function() {
            // A real project, so image paths can resolve their asset.
            var project = new Wick.Project();

            var imageAsset = new Wick.ImageAsset({
                filename: 'foo.png',
                src: TestUtils.TEST_IMG_SRC_PNG,
            });
            project.addAsset(imageAsset);

            var frame = project.activeFrame;
            frame.addPath(Wick.Path.createImagePathSync(imageAsset));
            frame.end = 10;

            var newFrame = project.activeLayer.insertKeyframe(2);

            expect(newFrame.clips.length).to.equal(0);
            expect(newFrame.paths.length).to.equal(1);
            expect(newFrame.paths[0].pathType).to.equal('image');
            // The copy must not have turned into a Clip either.
            expect(frame.clips.length).to.equal(0);
            expect(frame.paths[0].pathType).to.equal('image');
        });

        it('should keep a temporarily "grouped" set of paths as separate paths', function() {
            // Wick has no Group class: a group is several objects on one frame,
            // selected together. Creating a keyframe must not merge them into a Clip.
            var layer = new Wick.Layer();
            var frame = new Wick.Frame({ start: 1, end: 10 });
            layer.addFrame(frame);
            addSquare(frame);
            addSquare(frame);

            var newFrame = layer.insertKeyframe(5);

            expect(frame.paths.length).to.equal(2);
            expect(newFrame.paths.length).to.equal(2);
            expect(frame.clips.length).to.equal(0);
            expect(newFrame.clips.length).to.equal(0);
            expect(frame.paths[0].classname).to.equal('Path');
            expect(newFrame.paths[1].classname).to.equal('Path');
        });

        it('should leave a Path, a Text, an Image and a Clip all intact on one frame', function() {
            var project = new Wick.Project();

            var imageAsset = new Wick.ImageAsset({
                filename: 'foo.png',
                src: TestUtils.TEST_IMG_SRC_PNG,
            });
            project.addAsset(imageAsset);

            var frame = project.activeFrame;
            frame.addPath(new Wick.Path({ json: squareJSON() }));
            frame.addPath(TestUtils.paperToWickPath(new paper.PointText({ content: 'foo' })));
            frame.addPath(Wick.Path.createImagePathSync(imageAsset));

            var clip = new Wick.Clip();
            clip.addObjects([new Wick.Path({ json: squareJSON() })]);
            frame.addClip(clip);
            frame.end = 10;

            var before = typesOf(frame);
            expect(before.paths.length).to.equal(3);
            expect(before.clips.length).to.equal(1);

            // Insert inside the frame that now holds the artwork.
            var newFrame = project.activeLayer.insertKeyframe(2);

            var after = typesOf(newFrame);
            expect(after.paths.length).to.equal(3);
            expect(after.clips.length).to.equal(1);
            expect(newFrame.paths.map(function(p) { return p.pathType; }).sort().join(','))
                .to.equal('image,path,text');
            expect(newFrame.clips[0].classname).to.equal('Clip');

            // The original frame is untouched too.
            var original = typesOf(frame);
            expect(original.paths.length).to.equal(3);
            expect(original.clips.length).to.equal(1);
        });

        it('should keep a Text object a Text object', function() {
            var layer = new Wick.Layer();
            var frame = new Wick.Frame({ start: 1, end: 10 });
            layer.addFrame(frame);

            var text = TestUtils.paperToWickPath(new paper.PointText({
                content: 'foo'
            }));
            frame.addPath(text);

            var newFrame = layer.insertKeyframe(5);

            expect(frame.paths.length).to.equal(1);
            expect(frame.clips.length).to.equal(0);
            expect(newFrame.paths.length).to.equal(1);
            expect(newFrame.clips.length).to.equal(0);
            expect(newFrame.paths[0].pathType).to.equal('text');
        });
    });

    describe('#insertKeyframe preserves timing and data', function () {
        it('should split the frame at the playhead position', function() {
            var layer = new Wick.Layer();
            var frame = new Wick.Frame({ start: 1, end: 10 });
            layer.addFrame(frame);
            addSquare(frame);

            var newFrame = layer.insertKeyframe(6);

            expect(frame.start).to.equal(1);
            expect(frame.end).to.equal(5);
            expect(newFrame.start).to.equal(6);
            expect(newFrame.end).to.equal(10);
        });

        it('should not duplicate a keyframe that already starts at the playhead', function() {
            var layer = new Wick.Layer();
            var frame = new Wick.Frame({ start: 1, end: 10 });
            layer.addFrame(frame);
            addSquare(frame);

            var newFrame = layer.insertKeyframe(1);

            expect(layer.frames.length).to.equal(1);
            expect(newFrame).to.equal(frame);
            expect(frame.end).to.equal(10);
        });

        it('should create a blank keyframe when no frame exists at the position', function() {
            var layer = new Wick.Layer();
            var frame = new Wick.Frame({ start: 1, end: 3 });
            layer.addFrame(frame);
            addSquare(frame);

            var blankFrame = layer.insertKeyframe(8);

            expect(blankFrame.start).to.equal(8);
            expect(blankFrame.end).to.equal(8);
            expect(blankFrame.paths.length).to.equal(0);
            expect(blankFrame.clips.length).to.equal(0);
        });

        it('should keep artwork editable after the keyframe is created', function() {
            var layer = new Wick.Layer();
            var frame = new Wick.Frame({ start: 1, end: 10 });
            layer.addFrame(frame);
            var path = addSquare(frame);

            var newFrame = layer.insertKeyframe(5);

            // Editing after the split must not convert the objects either.
            newFrame.paths[0].identifier = 'edited';
            expect(newFrame.paths[0].identifier).to.equal('edited');
            expect(newFrame.paths.length).to.equal(1);
            expect(newFrame.clips.length).to.equal(0);
            expect(frame.paths.length).to.equal(1);
            expect(path.classname).to.equal('Path');
        });
    });

    describe('#createTween still wraps when a tween is actually requested', function () {
        it('should only convert to a Clip when createTween is called', function() {
            var project = new Wick.Project();
            var frame = project.activeFrame;

            frame.addPath(TestUtils.paperToWickPath(new paper.Path.Rectangle({
                from: new paper.Point(50, 50),
                to: new paper.Point(100, 100),
                fillColor: 'red',
            })));
            frame.addPath(TestUtils.paperToWickPath(new paper.Path.Rectangle({
                from: new paper.Point(100, 50),
                to: new paper.Point(150, 100),
                fillColor: 'blue',
            })));
            frame.end = 10;

            // Creating a keyframe first must leave the two paths alone.
            project.activeLayer.insertKeyframe(2);
            expect(frame.paths.length).to.equal(2);
            expect(frame.clips.length).to.equal(0);

            // Asking for a tween is the step that wraps the artwork.
            frame.createTween();

            expect(frame.clips.length).to.equal(1);
            expect(frame.paths.length).to.equal(0);
            expect(frame.tweens.length).to.equal(1);
        });
    });
});
