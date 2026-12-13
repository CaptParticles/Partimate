describe('Wick.Boiling', function() {
    // The suites run in the page (like the mocha browser runner), where the engine lives on window.
    var Wick = window.Wick;
    var TestUtils = window.TestUtils;
    /**
     * Helper: extract every point of a paper.js exported json.
     */
    function pointsOf(json) {
        var points = [];
        var walk = (node) => {
            if (!Array.isArray(node)) return;
            var props = node[1];
            if (node[0] === 'Path') {
                var flat = props.segments;
                if (Array.isArray(flat[0])) {
                    flat.forEach(segment => points.push([segment[0], segment[1]]));
                }
            } else if (node[0] === 'CompoundPath') {
                props.children.forEach(child => walk(child));
            }
        };
        walk(json);
        return points;
    }

    function distance(a, b) {
        return Math.sqrt(Math.pow(a[0] - b[0], 2) + Math.pow(a[1] - b[1], 2));
    }

    var OPEN_PENCIL_JSON = [
        "Path",
        {
            "applyMatrix": true,
            "segments": [
                [0, 0, 0, 0, 10, 10],
                [30, 10, -5, 5, 5, -5],
                [60, 0, 10, -10, 0, 0],
            ],
            "strokeColor": [0, 0, 0],
            "strokeWidth": 2,
            "closed": false,
        }
    ];

    describe('#deformJSON()', function() {
        it('should shift individual vector points', function () {
            var json = TestUtils.TEST_PATH_JSON_RED_SQUARE;
            var pose = Wick.Boiling.poseAt(1.0, 24);
            var deformed = Wick.Boiling.deformJSON(json, { amount: 5, smoothing: 0, seed: 1 }, pose);

            var originalPoints = pointsOf(json);
            var deformedPoints = pointsOf(deformed);

            expect(deformedPoints.length).to.equal(originalPoints.length);

            var moved = 0;
            for (var i = 0; i < originalPoints.length; i++) {
                if (distance(originalPoints[i], deformedPoints[i]) > 0.0001) moved++;
            }

            expect(moved).to.be.greaterThan(0);
        });

        it('should never modify the source geometry', function () {
            var json = JSON.parse(JSON.stringify(TestUtils.TEST_PATH_JSON_RED_SQUARE));
            var before = JSON.stringify(json);

            for (var i = 0; i < 100; i++) {
                Wick.Boiling.deformJSON(json, { amount: 10, smoothing: 0, seed: 5 }, Wick.Boiling.poseAt(i / 12, 24));
            }

            expect(JSON.stringify(json)).to.equal(before);
        });

        it('should not drift when the same pose is evaluated many times', function () {
            var json = TestUtils.TEST_PATH_JSON_RED_SQUARE;
            var pose = Wick.Boiling.poseAt(2.0, 24);
            var first = Wick.Boiling.deformJSON(json, { amount: 4, smoothing: 20, seed: 3 }, pose);

            for (var i = 0; i < 50; i++) {
                var again = Wick.Boiling.deformJSON(json, { amount: 4, smoothing: 20, seed: 3 }, pose);
                expect(JSON.stringify(again)).to.equal(JSON.stringify(first));
            }
        });

        it('should be deterministic across poses and settings', function () {
            var json = OPEN_PENCIL_JSON;
            var a = Wick.Boiling.deformJSON(json, { amount: 2, smoothing: 10, seed: 42 }, Wick.Boiling.poseAt(0.5, 24));
            var b = Wick.Boiling.deformJSON(json, { amount: 2, smoothing: 10, seed: 42 }, Wick.Boiling.poseAt(0.5, 24));
            expect(JSON.stringify(a)).to.equal(JSON.stringify(b));
        });

        it('should animate over time', function () {
            var json = TestUtils.TEST_PATH_JSON_RED_SQUARE;
            var first = Wick.Boiling.deformJSON(json, { amount: 3, smoothing: 10, seed: 1 }, Wick.Boiling.poseAt(0, 24));
            var second = Wick.Boiling.deformJSON(json, { amount: 3, smoothing: 10, seed: 1 }, Wick.Boiling.poseAt(0.5, 24));
            expect(JSON.stringify(first)).to.not.equal(JSON.stringify(second));
        });

        it('should not move anything when the amount is 0', function () {
            var json = TestUtils.TEST_PATH_JSON_RED_SQUARE;
            var deformed = Wick.Boiling.deformJSON(json, { amount: 0, smoothing: 10, seed: 1 }, Wick.Boiling.poseAt(1, 24));
            expect(JSON.stringify(pointsOf(deformed))).to.equal(JSON.stringify(pointsOf(json)));
        });

        it('should support closed paths (compound paths), and keep shared points together', function () {
            var compound = [
                "CompoundPath",
                {
                    "applyMatrix": true,
                    "children": [
                        [
                            "Path",
                            {
                                "segments": [[0, 0], [50, 0], [50, 50], [0, 50]],
                                "closed": true
                            }
                        ],
                        [
                            "Path",
                            {
                                "segments": [[10, 10], [40, 10], [40, 40], [10, 40]],
                                "closed": true
                            }
                        ]
                    ],
                    "fillColor": [0, 0, 0],
                }
            ];

            var deformed = Wick.Boiling.deformJSON(compound, { amount: 5, smoothing: 0, seed: 7 }, Wick.Boiling.poseAt(0.75, 24));
            expect(deformed[1].children.length).to.equal(2);
            expect(pointsOf(deformed).length).to.equal(8);
        });

        it('should keep shared points of adjacent contours connected', function () {
            // Two sub paths that share a corner point (0,0).
            var compound = [
                "CompoundPath",
                {
                    "applyMatrix": true,
                    "children": [
                        ["Path", { "segments": [[0, 0], [20, 0], [20, 20]], "closed": true }],
                        ["Path", { "segments": [[0, 0], [-20, 0], [-20, -20]], "closed": true }]
                    ],
                }
            ];

            var deformed = Wick.Boiling.deformJSON(compound, { amount: 8, smoothing: 0, seed: 2 }, Wick.Boiling.poseAt(0.3, 24));
            var firstChild = deformed[1].children[0][1].segments[0];
            var secondChild = deformed[1].children[1][1].segments[0];

            expect(firstChild[0]).to.equal(secondChild[0]);
            expect(firstChild[1]).to.equal(secondChild[1]);
        });

        it('should move handles along with their points', function () {
            var deformed = Wick.Boiling.deformJSON(OPEN_PENCIL_JSON, { amount: 6, smoothing: 0, seed: 4 }, Wick.Boiling.poseAt(0.4, 24));
            var original = OPEN_PENCIL_JSON[1].segments;
            var result = deformed[1].segments;

            for (var i = 0; i < result.length; i++) {
                var pointMoved = distance([original[i][0], original[i][1]], [result[i][0], result[i][1]]);
                if (pointMoved > 0.0001) {
                    // The handles must have moved with the point, not stayed behind.
                    var handleMovedIn = Math.abs(result[i][2] - original[i][2]) + Math.abs(result[i][3] - original[i][3]);
                    var handleMovedOut = Math.abs(result[i][4] - original[i][4]) + Math.abs(result[i][5] - original[i][5]);
                    expect(handleMovedIn + handleMovedOut).to.be.greaterThan(0);
                }
            }
        });

        it('should leave styles untouched', function () {
            var json = TestUtils.TEST_PATH_JSON_RED_SQUARE;
            var deformed = Wick.Boiling.deformJSON(json, { amount: 4, smoothing: 0, seed: 1 }, Wick.Boiling.poseAt(1, 24));
            expect(JSON.stringify(deformed[1].fillColor)).to.equal(JSON.stringify(json[1].fillColor));
            expect(deformed[1].closed).to.equal(json[1].closed);
        });

        it('should not move points further than the diagonal of the configured amount', function () {
            var json = TestUtils.TEST_PATH_JSON_RED_SQUARE;
            var deformed = Wick.Boiling.deformJSON(json, { amount: 1, smoothing: 0, seed: 1 }, Wick.Boiling.poseAt(3, 24));
            var originalPoints = pointsOf(json);
            var deformedPoints = pointsOf(deformed);
            // Both channels are independent, so a point may move up to sqrt(2) * MAX_OFFSET.
            var maxDistance = Math.sqrt(2) * Wick.Boiling.MAX_OFFSET + 0.0001;
            for (var i = 0; i < originalPoints.length; i++) {
                expect(distance(originalPoints[i], deformedPoints[i])).to.be.at.most(maxDistance);
            }
        });

        it('should be more irregular with lower smoothing', function () {
            var json = [
                "Path",
                {
                    "applyMatrix": true,
                    "segments": new Array(60).fill([0, 0]).map((p, i) => [i * 2, 0]),
                    "strokeColor": [0, 0, 0],
                    "strokeWidth": 1,
                    "closed": false,
                }
            ];

            var pose = Wick.Boiling.poseAt(0.5, 24);

            let roughness = (smoothing) => {
                var deformed = Wick.Boiling.deformJSON(json, { amount: 3, smoothing: smoothing, seed: 9 }, pose);
                var flat = deformed[1].segments;
                var total = 0;
                for (var i = 1; i < flat.length - 1; i++) {
                    total += Math.abs(flat[i][0] - (flat[i - 1][0] + flat[i + 1][0]) / 2);
                    total += Math.abs(flat[i][1] - (flat[i - 1][1] + flat[i + 1][1]) / 2);
                }
                return total;
            }

            expect(roughness(0)).to.be.greaterThan(roughness(100));
        });
    });

    describe('#isPreviewable()', function() {
        it('should only be compatible with vector paths', function () {
            var project = new Wick.Project();
            var path = new Wick.Path({ json: OPEN_PENCIL_JSON });
            project.activeFrame.addPath(path);

            expect(path.isBoilable).to.equal(true);
            expect(Wick.Boiling.isPreviewable(path)).to.equal(true);

            // Text and rasters have no vector points to move.
            var text = new Wick.Path({ json: ["PointText", { "point": [0, 0], "content": "hi" }] });
            project.activeFrame.addPath(text);
            expect(text.isBoilable).to.equal(false);
            expect(Wick.Boiling.isPreviewable(text)).to.equal(false);
        });

        it('should keep its settings on the path', function () {
            var path = new Wick.Path({ json: OPEN_PENCIL_JSON });

            path.boiled = true;
            path.boilAmount = 6.5;
            path.boilSmoothing = 12;

            expect(path.boiled).to.equal(true);
            expect(path.boilAmount).to.equal(6.5);
            expect(path.boilSmoothing).to.equal(12);
            expect(path.boilSettings).to.eql({ enabled: true, amount: 6.5, smoothing: 12 });

            // Out of range values are clamped instead of breaking the render.
            path.boilAmount = 1000;
            path.boilSmoothing = -50;
            expect(path.boilAmount).to.equal(Wick.Boiling.MAX_AMOUNT);
            expect(path.boilSmoothing).to.equal(Wick.Boiling.MIN_SMOOTHING);
        });
    });

    /*
     * Boiling is a manual operation. The tests below cover everything the editor relies on:
     * nothing but Wick.Path.boil() changes geometry, a boil is always calculated from the original
     * drawing (so boiling again never stacks), and boiling is a single undoable action.
     */
    function makeBoiledProject() {
        var project = new Wick.Project();
        var path = new Wick.Path({ json: OPEN_PENCIL_JSON });
        project.activeFrame.addPath(path);
        path.boilAmount = 5;
        path.boilSmoothing = 20;
        return { project: project, path: path };
    }

    function renderedPoints(path) {
        return path.view.item.segments.map(segment => [segment.point.x, segment.point.y]);
    }

    describe('#boil()', function() {
        it('should not change geometry when the settings change', function () {
            var project = new Wick.Project();
            var path = new Wick.Path({ json: OPEN_PENCIL_JSON });
            project.activeFrame.addPath(path);
            var source = JSON.stringify(path.json);

            path.boilAmount = 9;
            path.boilSmoothing = 0;
            path.boiled = true;
            project.view.render();
            project.view.render();

            expect(JSON.stringify(path.json)).to.equal(source);
            expect(JSON.stringify(renderedPoints(path))).to.equal(JSON.stringify(pointsOf(JSON.parse(source))));
        });

        it('should not change geometry when the path is selected or deselected', function () {
            var project = new Wick.Project();
            var path = new Wick.Path({ json: OPEN_PENCIL_JSON });
            project.activeFrame.addPath(path);
            path.boilAmount = 4;
            var source = JSON.stringify(path.json);

            for (var i = 0; i < 3; i++) {
                project.selection.select(path);
                project.view.render();
                project.selection.clear();
                project.view.render();
            }

            expect(JSON.stringify(path.json)).to.equal(source);
            expect(JSON.stringify(renderedPoints(path))).to.equal(JSON.stringify(pointsOf(JSON.parse(source))));
        });

        it('should bake the boiled geometry into the path once', function () {
            var project = new Wick.Project();
            var path = new Wick.Path({ json: OPEN_PENCIL_JSON });
            project.activeFrame.addPath(path);
            path.boilAmount = 5;
            path.boilSmoothing = 20;
            var source = JSON.stringify(pointsOf(path.json));

            var boiled = path.boil();

            expect(boiled.length).to.equal(1);
            expect(path.isBoiled).to.equal(true);
            expect(JSON.stringify(pointsOf(path.json))).to.not.equal(source);

            // What is drawn is what is stored.
            expect(JSON.stringify(renderedPoints(path))).to.equal(JSON.stringify(pointsOf(path.json)));

            // Every point moved on its own, and no further than the amount allows.
            var original = JSON.parse(source);
            var points = pointsOf(path.json);
            var maxDistance = Math.sqrt(2) * Wick.Boiling.MAX_OFFSET * 5;
            points.forEach((point, i) => {
                var moved = distance(point, original[i]);
                expect(moved).to.be.at.most(maxDistance);
                expect(moved).to.be.greaterThan(0);
            });
        });

        it('should keep the boil when the canvas is rendered again', function () {
            var project = new Wick.Project();
            var path = new Wick.Path({ json: OPEN_PENCIL_JSON });
            project.activeFrame.addPath(path);
            path.boilAmount = 5;
            path.boil();
            var boiled = JSON.stringify(pointsOf(path.json));
            var rendered = JSON.stringify(renderedPoints(path));

            for (var i = 0; i < 5; i++) {
                project.view.render();
                project.selection.select(path);
                project.view.render();
                project.selection.clear();
            }

            expect(JSON.stringify(pointsOf(path.json))).to.equal(boiled);
            expect(JSON.stringify(renderedPoints(path))).to.equal(rendered);
            expect(path.isBoiled).to.equal(true);
        });

        it('should boil from the original geometry when boiled again, never cumulatively', function () {
            var project = new Wick.Project();
            var path = new Wick.Path({ json: Wick.Boiling._cloneJSON(OPEN_PENCIL_JSON) });
            project.activeFrame.addPath(path);
            path.boilAmount = 5;
            path.boilSmoothing = 20;
            var original = JSON.stringify(pointsOf(path.json));
            // What a single boil with a stronger amount has to produce: the original drawing boiled
            // once with these settings (every path has its own boil seed, so this path is boiled).
            var expectedStronger = JSON.stringify(pointsOf(Wick.Boiling._roundJSON(Wick.Boiling.deformJSON(
                Wick.Boiling._cloneJSON(OPEN_PENCIL_JSON),
                { amount: 8, smoothing: 20, seed: path.boilSeed },
                Wick.Boiling.poseFor(project)
            ))));
            expect(expectedStronger).to.not.equal(original);

            path.boil();
            var first = JSON.stringify(pointsOf(path.json));

            // Boiling again with the same settings gives exactly the same geometry.
            path.boil();
            path.boil();
            expect(JSON.stringify(pointsOf(path.json))).to.equal(first);

            // Boiling with a different amount gives the same result as boiling the same unboiled
            // drawing once (i.e. the second boil never stacks on top of the first one).
            path.boilAmount = 8;
            path.boil();
            var stronger = JSON.stringify(pointsOf(path.json));
            expect(stronger).to.not.equal(first);
            expect(stronger).to.equal(expectedStronger);

            // And the original drawing is never lost on the way.
            expect(stronger).to.not.equal(original);

            // And the original drawing is never lost on the way.
            expect(stronger).to.not.equal(original);

            // Turning the amount down gives back the original drawing.
            path.boilAmount = 0;
            path.boil();
            expect(path.isBoiled).to.equal(false);
            expect(JSON.stringify(pointsOf(path.json))).to.equal(original);
            expect(JSON.stringify(renderedPoints(path))).to.equal(original);
        });

        it('should be a single undoable action', function () {
            var project = new Wick.Project();
            var path = new Wick.Path({ json: OPEN_PENCIL_JSON });
            project.activeFrame.addPath(path);
            path.boilAmount = 5;
            var source = JSON.stringify(path.json);
            project.history.pushState(Wick.History.StateType.ONLY_VISIBLE_OBJECTS, 'draw');

            path.boil();
            var boiled = JSON.stringify(path.json);

            expect((project.history._undoStack.length > 1)).to.equal(true);
            project.history.popState();
            expect(JSON.stringify(path.json)).to.equal(source);
            expect(path.isBoiled).to.equal(false);

            project.history.recoverState();
            expect(JSON.stringify(path.json)).to.equal(boiled);
            expect(path.isBoiled).to.equal(true);
        });

        it('should keep the boil through saving and reopening', function () {
            var project = new Wick.Project();
            var path = new Wick.Path({ json: Wick.Boiling._cloneJSON(OPEN_PENCIL_JSON) });
            project.activeFrame.addPath(path);
            path.boilAmount = 5;
            path.boilSmoothing = 20;
            path.boil();
            var boiled = JSON.stringify(pointsOf(path.json));

            var reopened = Wick.Project.fromData(JSON.parse(JSON.stringify(project.serialize())));
            var reopenedPath = reopened.activeFrame.paths[0];

            // What boiling the reopened drawing once with these settings has to produce.
            var expected = JSON.stringify(pointsOf(Wick.Boiling._roundJSON(Wick.Boiling.deformJSON(
                Wick.Boiling._cloneJSON(OPEN_PENCIL_JSON),
                { amount: 3, smoothing: 60, seed: reopenedPath.boilSeed },
                Wick.Boiling.poseFor(reopened)
            ))));

            expect(reopenedPath.boilSettings.amount).to.equal(5);
            expect(reopenedPath.isBoiled).to.equal(true);
            expect(JSON.stringify(pointsOf(reopenedPath.json))).to.equal(boiled);

            // Rendering the reopened project does not boil anything again.
            reopened.view.render();
            reopened.view.render();
            expect(JSON.stringify(pointsOf(reopenedPath.json))).to.equal(boiled);
            expect(JSON.stringify(renderedPoints(reopenedPath))).to.equal(boiled);

            // Boiling the reopened path again is calculated from the original geometry, never from
            // the reopened (already boiled) geometry.
            reopenedPath.boilAmount = 3;
            reopenedPath.boilSmoothing = 60;
            reopenedPath.boil();
            var reboiled = JSON.stringify(pointsOf(reopenedPath.json));
            expect(reboiled).to.not.equal(boiled);
            expect(reboiled).to.equal(expected);

            // ...and turning the boil all the way down brings back the untouched drawing.
            reopenedPath.boilAmount = 0;
            reopenedPath.boil();
            expect(JSON.stringify(pointsOf(reopenedPath.json))).to.equal(JSON.stringify(pointsOf(Wick.Boiling._cloneJSON(OPEN_PENCIL_JSON))));
        });

        it('should not bake the boil into the source when a tool edits a boiled path', function () {
            var project = new Wick.Project();
            var path = new Wick.Path({ json: Wick.Boiling._cloneJSON(OPEN_PENCIL_JSON) });
            project.activeFrame.addPath(path);
            path.boilAmount = 5;
            path.boil();
            var boiledPoints = pointsOf(path.json);

            // A tool drags the middle point of the item that is on screen.
            var moved = path.view.item.segments[1].point;
            path.view.item.segments[1].point = new window.paper.Point(moved.x + 10, moved.y);
            path.updateJSON();

            // The edited drawing is the original drawing with the drag applied: the boil that was on
            // screen must not be baked into it.
            var edited = pointsOf(path.json);
            var original = pointsOf(Wick.Boiling._cloneJSON(OPEN_PENCIL_JSON));
            expect(edited[0]).to.eql(original[0]);
            expect(edited[2]).to.eql(original[2]);
            expect(edited[1][0] - original[1][0]).to.be.closeTo(10, 0.11);
            expect(edited[1][1] - original[1][1]).to.be.closeTo(0, 0.11);

            // The edit is the new original geometry, boiling again starts from it.
            path.boil();
            var reboiled = pointsOf(path.json);
            expect(distance(reboiled[1], edited[1])).to.be.at.most(Math.sqrt(2) * Wick.Boiling.MAX_OFFSET * 5);
            expect(reboiled[0]).to.not.eql(edited[0]);
        });

        it('should boil every selected path', function () {
            var project = new Wick.Project();
            var a = new Wick.Path({ json: OPEN_PENCIL_JSON });
            var b = new Wick.Path({ json: OPEN_PENCIL_JSON });
            project.activeFrame.addPath(a);
            project.activeFrame.addPath(b);
            a.boilAmount = 4;
            b.boilAmount = 7;

            project.selection.select(a);
            project.selection.select(b);
            var source = JSON.stringify(pointsOf(a.json));
            var selectionBoiled = project.selection.boil();

            expect(selectionBoiled.length).to.equal(2);
            expect(a.isBoiled).to.equal(true);
            expect(b.isBoiled).to.equal(true);
            expect(JSON.stringify(pointsOf(a.json))).to.not.equal(source);
            expect(JSON.stringify(pointsOf(b.json))).to.not.equal(JSON.stringify(pointsOf(a.json)));
        });

        it('should leave text and images alone', function () {
            var project = new Wick.Project();
            var text = new Wick.Path({ json: ["PointText", { "point": [0, 0], "content": "hi" }] });
            project.activeFrame.addPath(text);
            var before = JSON.stringify(text.json);

            expect(text.boil()).to.eql([]);
            expect(JSON.stringify(text.json)).to.equal(before);
            expect(text.isBoiled).to.equal(false);
        });
    });

    describe('#poseFor()', function() {
        it('should bake a stable pose in the editor', function () {
            var project = new Wick.Project();
            var path = new Wick.Path({ json: OPEN_PENCIL_JSON });
            project.activeFrame.addPath(path);
            path.boilAmount = 4;

            project.activeTimeline.playheadPosition = 7;
            expect(Wick.Boiling.poseFor(project).pose).to.equal(Wick.Boiling.EDITOR_POSE);

            // While an export is running, the boil follows the playhead instead.
            project._boilNow = true;
            expect(Wick.Boiling.poseFor(project).pose).to.equal(Wick.Boiling.currentPose(project).pose);
            expect(Wick.Boiling.poseFor(project).pose).to.not.equal(Wick.Boiling.EDITOR_POSE);
            project._boilNow = false;
        });
    });

    describe('#serialization', function() {
        it('should persist boil settings', function () {
            var project = new Wick.Project();
            var path = new Wick.Path({ json: OPEN_PENCIL_JSON });
            project.activeFrame.addPath(path);
            path.boilSettings = { enabled: true, amount: 7, smoothing: 12 };

            var data = path.serialize();
            expect(data.boilSettings.enabled).to.equal(true);
            expect(data.boilSettings.amount).to.equal(7);
            expect(data.boilSettings.smoothing).to.equal(12);

            var restored = Wick.Base.fromData(JSON.parse(JSON.stringify(data)), project);
            expect(restored.boilSettings.enabled).to.equal(true);
            expect(restored.boilSettings.amount).to.equal(7);
            expect(restored.boilSettings.smoothing).to.equal(12);
        });

        it('should restore defaults for old projects without boil settings', function () {
            var project = new Wick.Project();
            var path = new Wick.Path({ json: OPEN_PENCIL_JSON });
            project.activeFrame.addPath(path);

            var data = path.serialize();
            delete data.boilSettings;

            var restored = Wick.Base.fromData(data, project);
            expect(restored.boilSettings.enabled).to.equal(false);
            expect(JSON.stringify(restored.json)).to.equal(JSON.stringify(path.json));
        });

        it('should survive copying a path', function () {
            var project = new Wick.Project();
            var path = new Wick.Path({ json: OPEN_PENCIL_JSON });
            project.activeFrame.addPath(path);
            path.boilSettings = { enabled: true, amount: 3, smoothing: 45 };

            var copy = path.copy();
            expect(copy.boilSettings.enabled).to.equal(true);
            expect(copy.boilSettings.amount).to.equal(3);
            expect(copy.boilSettings.smoothing).to.equal(45);
        });
    });
});
