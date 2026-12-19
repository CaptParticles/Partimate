describe('Wick.Boiling', function() {
    // The suites run in the page (like the mocha browser runner), where the engine lives on window.
    var Wick = window.Wick;
    var TestUtils = window.TestUtils;
    /**
     * Helper: extract every point of a paper.js exported json.
     * Accepts a series of json values (as returned by frame.paths), and uses the first drawing.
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

    /** Points of the first drawing on a frame. */
    function framePoints(frame) {
        return pointsOf(frame.paths[0].json);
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

        it('should displace points by different amounts (not a uniform push or a wave)', function () {
            var json = [
                "Path",
                {
                    "applyMatrix": true,
                    "segments": new Array(40).fill([0, 0]).map((p, i) => [i * 5, 0]),
                    "strokeColor": [0, 0, 0],
                    "strokeWidth": 1,
                    "closed": false,
                }
            ];

            var deformed = Wick.Boiling.deformJSON(json, { amount: 3, smoothing: 0, seed: 3, variation: 5 }, Wick.Boiling.poseAt(0.25, 12));
            var original = pointsOf(json);
            var boiled = pointsOf(deformed);

            var distances = boiled.map((p, i) => distance(p, original[i]));
            var distinct = new Set(distances.map(d => Math.round(d * 100)));

            // A rigid translation would move every point by the same distance, and a pure sine wave
            // would produce only a handful of distinct values. A hand drawn boil gives every point
            // its own amount of movement.
            expect(distinct.size).to.be.greaterThan(20);

            // No single point is pushed far past what the amount allows.
            var limit = Math.sqrt(2) * Wick.Boiling.MAX_OFFSET * 3 + 0.02;
            distances.forEach(d => expect(d).to.be.at.most(limit));

            // And the movement is not monotonic along the line (i.e. not a smooth drift or wave).
            var increasing = 0, decreasing = 0;
            for (var i = 1; i < distances.length; i++) {
                if (distances[i] > distances[i - 1] + 1e-6) increasing++;
                else if (distances[i] < distances[i - 1] - 1e-6) decreasing++;
            }
            expect(increasing).to.be.greaterThan(3);
            expect(decreasing).to.be.greaterThan(3);
        });

        it('should give neighbouring points coherent but not identical movement', function () {
            var json = [
                "Path",
                {
                    "applyMatrix": true,
                    "segments": new Array(50).fill([0, 0]).map((p, i) => [i * 4, Math.sin(i / 3) * 20]),
                    "strokeColor": [0, 0, 0],
                    "strokeWidth": 1,
                    "closed": false,
                }
            ];

            var deformed = Wick.Boiling.deformJSON(json, { amount: 3, smoothing: 70, seed: 2, variation: 3 }, Wick.Boiling.poseAt(0.5, 12));
            var original = pointsOf(json);
            var boiled = pointsOf(deformed);

            var offsets = boiled.map((p, i) => [boiled[i][0] - original[i][0], boiled[i][1] - original[i][1]]);

            // Neighbours move in a similar direction (coherent), never exactly the same (not rigid).
            var identical = 0;
            for (var i = 1; i < offsets.length; i++) {
                var delta = Math.abs(offsets[i][0] - offsets[i - 1][0]) + Math.abs(offsets[i][1] - offsets[i - 1][1]);
                if (delta < 1e-9) identical++;
            }
            expect(identical).to.equal(0);

            // Adjacent points must not jump apart: the line stays a line.
            for (var i = 1; i < boiled.length; i++) {
                var before = distance(original[i], original[i - 1]);
                var after = distance(boiled[i], boiled[i - 1]);
                expect(Math.abs(after - before)).to.be.at.most(Wick.Boiling.MAX_OFFSET * 3 * 2.1);
            }
        });

        it('should keep curves smooth (handles never collapse or explode)', function () {
            var json = [
                "Path",
                {
                    "applyMatrix": true,
                    "segments": [
                        [0, 0, 0, 0, 12, 12],
                        [30, 10, -5, 5, 5, -5],
                        [60, 0, -10, -10, 0, 0],
                        [90, 10, -5, 5, 5, -5],
                    ],
                    "strokeColor": [0, 0, 0],
                    "strokeWidth": 2,
                    "closed": false,
                }
            ];

            for (var variation = 0; variation < 12; variation++) {
                var deformed = Wick.Boiling.deformJSON(json, { amount: 5, smoothing: 20, seed: 1, variation: variation }, Wick.Boiling.poseAt(0.3, 12));
                var segments = deformed[1].segments;
                segments.forEach((segment, i) => {
                    var original = json[1].segments[i];
                    var length = Math.sqrt(segment[4] * segment[4] + segment[5] * segment[5]);
                    var originalLength = Math.sqrt(original[4] * original[4] + original[5] * original[5]);
                    // Handles stay attached to the curve instead of growing or flipping.
                    expect(length).to.be.at.most(originalLength + Wick.Boiling.MAX_OFFSET * 5 * 2);
                    expect(length).to.be.at.least(0);
                });
            }
        });

        it('should keep open paths open and closed paths closed', function () {
            var open = Wick.Boiling.deformJSON(OPEN_PENCIL_JSON, { amount: 4, smoothing: 0, seed: 1 }, Wick.Boiling.poseAt(0.2, 12));
            expect(open[1].closed).to.equal(false);
            expect(open[1].segments.length).to.equal(3);

            var closedJson = [
                "Path",
                {
                    "applyMatrix": true,
                    "segments": [[0, 0, 0, 0], [40, 0, 0, 0], [40, 40, 0, 0], [0, 40, 0, 0]],
                    "strokeColor": [0, 0, 0],
                    "closed": true,
                }
            ];
            var closed = Wick.Boiling.deformJSON(closedJson, { amount: 4, smoothing: 0, seed: 1 }, Wick.Boiling.poseAt(0.2, 12));
            expect(closed[1].closed).to.equal(true);
            expect(closed[1].segments.length).to.equal(4);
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
            // The two ends of an open stroke are the exception: they stay planted.
            var original = JSON.parse(source);
            var points = pointsOf(path.json);
            var maxDistance = Math.sqrt(2) * Wick.Boiling.MAX_OFFSET * 5;
            points.forEach((point, i) => {
                var moved = distance(point, original[i]);
                expect(moved).to.be.at.most(maxDistance);
                var isEnd = i === 0 || i === points.length - 1;
                if (isEnd) {
                    expect(moved).to.equal(0);
                } else {
                    expect(moved).to.be.greaterThan(0);
                }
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

            // Every boil stays inside the amount's bound, no matter how many times it is pressed.
            var bound = Math.sqrt(2) * Wick.Boiling.MAX_OFFSET * 5 + 0.02;
            var farthest = (from, to) => {
                var a = pointsOf(from), b = pointsOf(to);
                return a.reduce((max, p, i) => Math.max(max, distance(p, b[i])), 0);
            };

            path.boil();
            var first = JSON.stringify(pointsOf(path.json));
            expect(first).to.not.equal(original);

            // Boiling again draws a NEW variation instead of repeating the same geometry...
            path.boil();
            var second = JSON.stringify(pointsOf(path.json));
            expect(second).to.not.equal(first);

            // ...but it is still the same drawing boiled once, never the first boil with more
            // displacement stacked on top of it.
            expect(farthest(OPEN_PENCIL_JSON[1].segments, path.json[1].segments)).to.be.at.most(bound);

            // Many boils in a row never drift: every result stays within one amount of the drawing.
            var many = [first, second];
            for (var i = 0; i < 12; i++) {
                path.boil();
                expect(farthest(OPEN_PENCIL_JSON[1].segments, path.json[1].segments)).to.be.at.most(bound);
                many.push(JSON.stringify(pointsOf(path.json)));
            }

            // A stronger amount is still a single boil at that amount, not an accumulation.
            path.boilAmount = 8;
            path.boil();
            var strongerBound = Math.sqrt(2) * Wick.Boiling.MAX_OFFSET * 8 + 0.02;
            expect(farthest(OPEN_PENCIL_JSON[1].segments, path.json[1].segments)).to.be.at.most(strongerBound);
            expect(JSON.stringify(pointsOf(path.json))).to.not.equal(original);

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

            expect(reopenedPath.boilSettings.amount).to.equal(5);
            expect(reopenedPath.isBoiled).to.equal(true);
            expect(JSON.stringify(pointsOf(reopenedPath.json))).to.equal(boiled);
            expect(reopenedPath.boilVariation).to.equal(path.boilVariation);

            // Rendering the reopened project does not boil anything again.
            reopened.view.render();
            reopened.view.render();
            expect(JSON.stringify(pointsOf(reopenedPath.json))).to.equal(boiled);
            expect(JSON.stringify(renderedPoints(reopenedPath))).to.equal(boiled);

            // The drawing the boil started from survives the round trip, so the path can be boiled
            // again from it (and not from the already boiled geometry).
            expect(JSON.stringify(pointsOf(Wick.Boiling.originalJSON(reopenedPath))))
                .to.equal(JSON.stringify(pointsOf(OPEN_PENCIL_JSON)));

            // Boiling the reopened path again draws the next variation from the original geometry.
            reopenedPath.boilAmount = 3;
            reopenedPath.boilSmoothing = 60;
            reopenedPath.boil();
            var reboiled = JSON.stringify(pointsOf(reopenedPath.json));
            expect(reboiled).to.not.equal(boiled);

            // That variation is the original drawing boiled once at the new settings and variation,
            // not the reopened geometry with more displacement added to it.
            var expected = JSON.stringify(pointsOf(Wick.Boiling._roundJSON(Wick.Boiling.deformJSON(
                Wick.Boiling._cloneJSON(OPEN_PENCIL_JSON),
                { amount: 3, smoothing: 60, seed: reopenedPath.boilSeed, variation: reopenedPath.boilVariation },
                Wick.Boiling.poseForFrame(reopened, reopenedPath.parentFrame, reopenedPath.boilVariation)
            ))));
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
            // screen must not be baked into it. The stroke's ends stay planted, so only the dragged
            // point moves in y.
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
            // The interior moves, the ends do not.
            expect(reboiled[1]).to.not.eql(edited[1]);
            expect(reboiled[0]).to.eql(edited[0]);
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

    describe('#poseForFrame()', function() {
        it('should give every timeline frame its own pose', function () {
            var project = new Wick.Project();
            var frame = project.activeFrame;
            frame.end = 6;

            var poses = [];
            for (var start = 1; start <= 6; start++) {
                var f = new Wick.Frame({ start: start, end: start });
                poses.push(Wick.Boiling.poseForFrame(project, f).pose);
            }

            var unique = [];
            poses.forEach(function (pose) {
                if (unique.indexOf(pose) === -1) unique.push(pose);
            });
            expect(unique.length).to.equal(6);
        });

        it('should not depend on the playhead', function () {
            var project = new Wick.Project();
            var frame = new Wick.Frame({ start: 4, end: 4 });

            project.activeTimeline.playheadPosition = 1;
            var a = Wick.Boiling.poseForFrame(project, frame).pose;
            project.activeTimeline.playheadPosition = 9;
            var b = Wick.Boiling.poseForFrame(project, frame).pose;

            expect(a).to.equal(b);
        });
    });

    describe('animated multi frame boil', function() {
        /**
         * Build a project with several independent drawing keyframes, exactly like the user would:
         * one drawing, then "Convert to Keyframes" style copies on the following frames.
         * @param {number} count
         * @returns {{project: Wick.Project, frames: Wick.Frame[]}}
         */
        function buildFrameSeries(count) {
            var project = new Wick.Project();
            var layer = project.activeLayer;
            var first = project.activeFrame;
            first.addPath(new Wick.Path({ json: JSON.parse(JSON.stringify(OPEN_PENCIL_JSON)) }));
            first.end = 1;

            for (var i = 2; i <= count; i++) {
                var copy = first.copy();
                copy.start = i;
                copy.end = i;
                layer.addFrame(copy);
            }

            // Commit the finished, un-boiled artwork to the history so undo has a real state to
            // return to (a fresh project only has its first blank frame in history).
            project.history.pushState(Wick.History.StateType.ONLY_VISIBLE_OBJECTS, 'Draw');

            return { project: project, frames: layer.frames.slice() };
        }

        it('should give each selected frame a different variation', function () {
            var built = buildFrameSeries(4);
            var project = built.project;
            var frames = built.frames;

            expect(frames.length).to.equal(4);
            frames.forEach(function (f) {
                f.paths[0].boilAmount = 3;
                f.paths[0].boilSmoothing = 30;
            });

            // Select every frame, like dragging over the timeline.
            frames.forEach(function (f) { project.selection.select(f); });
            project.selection.boil('Line Boil: Boil!');

            var results = frames.map(function (f) {
                return JSON.stringify(pointsOf(f.paths[0].json));
            });

            // Every frame was boiled...
            frames.forEach(function (f) {
                expect(f.paths[0].isBoiled).to.equal(true);
            });

            // ...and no two frames share the same variation.
            var unique = [];
            results.forEach(function (r) {
                if (unique.indexOf(r) === -1) unique.push(r);
            });
            expect(unique.length).to.equal(results.length);
        });

        it('should keep the variations related (no frame jumps away)', function () {
            var built = buildFrameSeries(3);
            var project = built.project;
            var frames = built.frames;
            var amount = 3;

            frames.forEach(function (f) {
                f.paths[0].boilAmount = amount;
                f.paths[0].boilSmoothing = 50;
            });
            var source = pointsOf(frames[0].paths[0].json);

            frames.forEach(function (f) { project.selection.select(f); });
            project.selection.boil();

            // Every point stays close to where it was: the drawing remains recognisable.
            var limit = Math.sqrt(2) * Wick.Boiling.MAX_OFFSET * amount;
            frames.forEach(function (f) {
                var points = pointsOf(f.paths[0].json);
                expect(points.length).to.equal(source.length);
                points.forEach(function (point, i) {
                    expect(distance(point, source[i])).to.be.at.most(limit);
                });
            });
        });

        it('should not touch frames outside the selection', function () {
            var built = buildFrameSeries(5);
            var project = built.project;
            var frames = built.frames;
            frames.forEach(function (f) {
                f.paths[0].boilAmount = 3;
            });

            var untouched = JSON.stringify(pointsOf(frames[4].paths[0].json));

            // Select only the first three frames.
            frames.slice(0, 3).forEach(function (f) { project.selection.select(f); });
            var boiled = project.selection.boil();

            expect(boiled.length).to.equal(3);
            expect(frames[2].paths[0].isBoiled).to.equal(true);
            expect(frames[3].paths[0].isBoiled).to.equal(false);
            expect(frames[4].paths[0].isBoiled).to.equal(false);
            // Frames outside the selection keep their original drawing, untouched.
            expect(JSON.stringify(pointsOf(frames[4].paths[0].json))).to.equal(untouched);
            // ...and the selected ones really did change.
            expect(JSON.stringify(pointsOf(frames[2].paths[0].json))).to.not.equal(untouched);
        });

        it('should leave held exposures and empty frames alone', function () {
            var built = buildFrameSeries(2);
            var project = built.project;
            var layer = project.activeLayer;
            var frames = built.frames;
            frames[0].paths[0].boilAmount = 3;
            frames[1].paths[0].boilAmount = 3;

            // A held exposure: a frame that just extends the previous drawing.
            var held = new Wick.Frame({ start: 3, end: 6 });
            layer.addFrame(held);
            var heldBefore = JSON.stringify(pointsOf(held.paths));
            frames.forEach(function (f) { project.selection.select(f); });
            project.selection.select(held);
            var boiled = project.selection.boil();

            expect(boiled.length).to.equal(2);
            expect(held.paths.length).to.equal(0);
            expect(JSON.stringify(pointsOf(held.paths))).to.equal(heldBefore);
        });

        it('should still boil a single selected path', function () {
            var project = new Wick.Project();
            var path = new Wick.Path({ json: JSON.parse(JSON.stringify(OPEN_PENCIL_JSON)) });
            project.activeFrame.addPath(path);
            path.boilAmount = 4;
            path.boilSmoothing = 20;

            var source = JSON.stringify(pointsOf(path.json));
            project.selection.select(path);
            var boiled = project.selection.boil();

            expect(boiled.length).to.equal(1);
            expect(path.isBoiled).to.equal(true);
            expect(JSON.stringify(pointsOf(path.json))).to.not.equal(source);
        });

        it('should be one undoable operation for the whole frame selection', function () {
            var built = buildFrameSeries(3);
            var project = built.project;
            var frames = built.frames;
            frames.forEach(function (f) { f.paths[0].boilAmount = 3; });

            var starts = frames.map(function (f) { return f.start; });
            var before = frames.map(function (f) { return JSON.stringify(framePoints(f)); });

            var historyBefore = project.history.numUndoStates;
            expect(historyBefore).to.be.at.least(2);

            frames.forEach(function (f) { project.selection.select(f); });
            project.selection.boil('Line Boil: Boil!');

            var boiled = frames.map(function (f) { return JSON.stringify(framePoints(f)); });

            expect(project.history.numUndoStates).to.equal(historyBefore + 1);
            // The boil actually changed every drawing.
            starts.forEach(function (start, i) {
                expect(boiled[i]).to.not.equal(before[i]);
            });

            var frameAt = function (start) {
                return project.activeLayer.frames.filter(function (f) { return f.start === start; })[0];
            };

            // Undo puts every affected drawing back exactly where it started.
            project.history.popState();
            starts.forEach(function (start, i) {
                var f = frameAt(start);
                expect(f).to.not.equal(undefined);
                expect(JSON.stringify(framePoints(f))).to.equal(before[i]);
                expect(f.paths[0].isBoiled).to.equal(false);
            });

            // Redo brings every variation back.
            project.history.recoverState();
            starts.forEach(function (start, i) {
                var f = frameAt(start);
                expect(JSON.stringify(framePoints(f))).to.equal(boiled[i]);
                expect(f.paths[0].isBoiled).to.equal(true);
            });
        });

        it('should keep every variation through save and reopen', function () {
            var built = buildFrameSeries(3);
            var project = built.project;
            var frames = built.frames;
            frames.forEach(function (f) {
                f.paths[0].boilAmount = 3;
                f.paths[0].boilSmoothing = 25;
            });

            frames.forEach(function (f) { project.selection.select(f); });
            project.selection.boil();

            var saved = frames.map(function (f) {
                return {
                    start: f.start,
                    json: JSON.parse(JSON.stringify(f.paths[0].json)),
                };
            });

            var data = JSON.parse(JSON.stringify(project.serialize()));
            var reopened = new Wick.Project();
            reopened.deserialize(data);

            var reopenedFrames = reopened.activeLayer.frames;
            expect(reopenedFrames.length).to.equal(saved.length);

            saved.forEach(function (entry, i) {
                var match = reopenedFrames.filter(function (f) { return f.start === entry.start; })[0];
                expect(match).to.not.equal(undefined);
                expect(JSON.stringify(match.paths[0].json)).to.equal(JSON.stringify(entry.json));
            });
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

    /*
     * Repeat boiling. "Boil!" used to be usable exactly once: the pose was derived only from the
     * frame the drawing lived on, so every click after the first re-derived the identical geometry
     * and nothing appeared to happen. Each intentional click now draws a new variation from the same
     * source geometry, while playback, rendering and reopening never generate anything.
     */
    describe('#nextVariation()', function() {
        it('should stay on the default variation until something is boiled', function () {
            var path = new Wick.Path({ json: OPEN_PENCIL_JSON });
            expect(Wick.Boiling.nextVariation(path)).to.equal(Wick.Boiling.DEFAULT_VARIATION);
        });

        it('should always produce a different variation on every click', function () {
            var seen = {};
            var variation = Wick.Boiling.DEFAULT_VARIATION;
            for (var i = 0; i < 200; i++) {
                variation = Wick.Boiling.nextVariation({ isBoiled: true, boilVariation: variation });
                expect(seen[variation]).to.equal(undefined);
                seen[variation] = true;
            }
        });

        it('should keep every variation inside the supported range', function () {
            expect(Wick.Boiling.variationOf({ boilVariation: -1 })).to.be.at.least(0);
            expect(Wick.Boiling.variationOf({ boilVariation: 1e9 })).to.be.below(Wick.Boiling.VARIATIONS);
            expect(Wick.Boiling.variationOf(null)).to.equal(Wick.Boiling.DEFAULT_VARIATION);
            expect(Wick.Boiling.variationOf({})).to.equal(Wick.Boiling.DEFAULT_VARIATION);
        });
    });

    describe('repeat boiling', function() {
        function build (json) {
            var project = new Wick.Project();
            var path = new Wick.Path({ json: Wick.Boiling._cloneJSON(json || OPEN_PENCIL_JSON) });
            project.activeFrame.addPath(path);
            return { project: project, path: path };
        }

        it('should give a new variation on every click', function () {
            var built = build();
            var path = built.path;
            path.boilAmount = 4;
            path.boilSmoothing = 30;

            var results = [];
            for (var i = 0; i < 8; i++) {
                path.boil();
                results.push(JSON.stringify(pointsOf(path.json)));
            }

            // Every single click produced geometry that no earlier click produced.
            results.forEach((result, i) => {
                results.forEach((other, j) => {
                    if (i !== j) expect(result).to.not.equal(other);
                });
            });
        });

        it('should give a new variation with unchanged settings and an unmoved playhead', function () {
            var built = build();
            var path = built.path;
            path.boilAmount = 4;
            path.boilSmoothing = 30;

            var playhead = built.project.focus.timeline.playheadPosition;
            path.boil();
            var first = JSON.stringify(pointsOf(path.json));
            path.boil();
            var second = JSON.stringify(pointsOf(path.json));

            expect(built.project.focus.timeline.playheadPosition).to.equal(playhead);
            expect(second).to.not.equal(first);
        });

        it('should keep producing variations without limit', function () {
            var built = build();
            var path = built.path;
            path.boilAmount = 3;

            var previous = JSON.stringify(pointsOf(path.json));
            for (var i = 0; i < 40; i++) {
                path.boil();
                var current = JSON.stringify(pointsOf(path.json));
                expect(current).to.not.equal(previous);
                previous = current;
            }
            expect(path.isBoiled).to.equal(true);
        });

        it('should never accumulate displacement over many clicks', function () {
            var built = build();
            var path = built.path;
            path.boilAmount = 5;
            path.boilSmoothing = 10;
            var original = pointsOf(OPEN_PENCIL_JSON);

            var bound = Math.sqrt(2) * Wick.Boiling.MAX_OFFSET * 5 + 0.02;
            for (var i = 0; i < 30; i++) {
                path.boil();
                var worst = pointsOf(path.json).reduce((max, p, j) => Math.max(max, distance(p, original[j])), 0);
                // Repeated boiling stays exactly as far from the drawing as a single boil: the
                // distortion is never stacked.
                expect(worst).to.be.at.most(bound);
            }
        });

        it('should keep the drawing recognizable after many clicks', function () {
            var built = build();
            var path = built.path;
            path.boilAmount = 5;

            var original = pointsOf(OPEN_PENCIL_JSON);
            for (var i = 0; i < 25; i++) path.boil();

            var boiled = pointsOf(path.json);
            // Same number of points, and every point still sits where it belongs relative to its
            // neighbours: the shape can be seen to be the same drawing.
            expect(boiled.length).to.equal(original.length);
            for (var j = 0; j < boiled.length; j++) {
                expect(distance(boiled[j], original[j])).to.be.at.most(Wick.Boiling.MAX_OFFSET * 5 * 2);
            }
        });

        it('should undo and redo each boil independently', function () {
            var built = build();
            var project = built.project;
            var path = built.path;
            path.boilAmount = 4;

            var source = JSON.stringify(pointsOf(path.json));
            project.history.pushState(Wick.History.StateType.ONLY_VISIBLE_OBJECTS, 'draw');

            path.boil();
            var first = JSON.stringify(pointsOf(path.json));
            var firstVariation = path.boilVariation;

            path.boil();
            var second = JSON.stringify(pointsOf(path.json));
            var secondVariation = path.boilVariation;

            expect(second).to.not.equal(first);
            expect(secondVariation).to.not.equal(firstVariation);

            // Undo the second boil only.
            project.history.popState();
            expect(JSON.stringify(pointsOf(path.json))).to.equal(first);
            expect(path.boilVariation).to.equal(firstVariation);

            // Undo the first boil.
            project.history.popState();
            expect(JSON.stringify(pointsOf(path.json))).to.equal(source);
            expect(path.isBoiled).to.equal(false);

            // Redo both, exactly.
            project.history.recoverState();
            expect(JSON.stringify(pointsOf(path.json))).to.equal(first);
            expect(path.boilVariation).to.equal(firstVariation);

            project.history.recoverState();
            expect(JSON.stringify(pointsOf(path.json))).to.equal(second);
            expect(path.boilVariation).to.equal(secondVariation);
        });

        it('should only generate geometry when boil is pressed', function () {
            var built = build();
            var project = built.project;
            var path = built.path;
            path.boilAmount = 4;

            path.boil();
            var boiled = JSON.stringify(pointsOf(path.json));
            var variation = path.boilVariation;

            // Rendering, seeking and selecting never regenerate the variation...
            for (var i = 0; i < 5; i++) {
                project.view.render();
                project.selection.select(path);
                project.focus.timeline.playheadPosition = (i % 3) + 1;
            }
            project.view.render();

            expect(JSON.stringify(pointsOf(path.json))).to.equal(boiled);
            expect(path.boilVariation).to.equal(variation);
        });
    });

    describe('repeat boiling timeline frames', function() {
        function buildFrames (count) {
            var project = new Wick.Project();
            var layer = project.activeLayer;
            var first = project.activeFrame;
            first.addPath(new Wick.Path({ json: Wick.Boiling._cloneJSON(OPEN_PENCIL_JSON) }));
            first.end = 1;

            for (var i = 2; i <= count; i++) {
                var copy = first.copy();
                copy.start = i;
                copy.end = i;
                layer.addFrame(copy);
            }

            project.history.pushState(Wick.History.StateType.ONLY_VISIBLE_OBJECTS, 'Draw');
            return { project: project, frames: layer.frames.slice() };
        }

        it('should give every frame a new variation on a second click', function () {
            var built = buildFrames(4);
            var project = built.project;
            var frames = built.frames;
            frames.forEach(f => { f.paths[0].boilAmount = 4; });
            frames.forEach(f => project.selection.select(f));

            var snapshot = () => frames.map(f => JSON.stringify(framePoints(f)));

            project.selection.boil('Line Boil: Boil!');
            var first = snapshot();

            project.selection.boil('Line Boil: Boil!');
            var second = snapshot();

            // Each frame changed, and no frame repeated its own previous variation.
            frames.forEach((f, i) => {
                expect(first[i]).to.not.equal(second[i]);
            });

            // And the frames still differ from one another (it is still an animated boil).
            expect(new Set(second).size).to.equal(frames.length);
        });

        it('should not accumulate across repeated multi frame boils', function () {
            var built = buildFrames(3);
            var project = built.project;
            var frames = built.frames;
            frames.forEach(f => { f.paths[0].boilAmount = 4; });
            frames.forEach(f => project.selection.select(f));

            var original = pointsOf(OPEN_PENCIL_JSON);
            var bound = Math.sqrt(2) * Wick.Boiling.MAX_OFFSET * 4 + 0.02;

            for (var click = 0; click < 6; click++) {
                project.selection.boil('Line Boil: Boil!');
                frames.forEach(f => {
                    var worst = pointsOf(f.paths[0].json).reduce((max, p, j) => Math.max(max, distance(p, original[j])), 0);
                    expect(worst).to.be.at.most(bound);
                });
            }
        });

        it('should be one undoable operation per click', function () {
            var built = buildFrames(3);
            var project = built.project;
            var frames = built.frames;
            frames.forEach(f => { f.paths[0].boilAmount = 4; });
            frames.forEach(f => project.selection.select(f));

            var starts = frames.map(f => f.start);
            var before = frames.map(f => JSON.stringify(framePoints(f)));

            var historyBefore = project.history.numUndoStates;
            project.selection.boil('Line Boil: Boil!');
            var firstClick = frames.map(f => JSON.stringify(framePoints(f)));
            expect(project.history.numUndoStates).to.equal(historyBefore + 1);

            project.selection.boil('Line Boil: Boil!');
            var secondClick = frames.map(f => JSON.stringify(framePoints(f)));
            expect(project.history.numUndoStates).to.equal(historyBefore + 2);

            frames.forEach((f, i) => expect(secondClick[i]).to.not.equal(firstClick[i]));

            var frameAt = start => project.activeLayer.frames.filter(f => f.start === start)[0];

            // One undo returns every frame to the first click...
            project.history.popState();
            starts.forEach((start, i) => {
                expect(JSON.stringify(framePoints(frameAt(start)))).to.equal(firstClick[i]);
            });

            // ...and a second undo returns every frame to the untouched drawing.
            project.history.popState();
            starts.forEach((start, i) => {
                expect(JSON.stringify(framePoints(frameAt(start)))).to.equal(before[i]);
            });

            // Redo restores both clicks exactly.
            project.history.recoverState();
            starts.forEach((start, i) => {
                expect(JSON.stringify(framePoints(frameAt(start)))).to.equal(firstClick[i]);
            });
            project.history.recoverState();
            starts.forEach((start, i) => {
                expect(JSON.stringify(framePoints(frameAt(start)))).to.equal(secondClick[i]);
            });
        });

        it('should keep the latest variation through save and reopen', function () {
            var built = buildFrames(4);
            var project = built.project;
            var frames = built.frames;
            frames.forEach(f => { f.paths[0].boilAmount = 4; });
            frames.forEach(f => project.selection.select(f));

            project.selection.boil('Line Boil: Boil!');
            project.selection.boil('Line Boil: Boil!');

            var starts = frames.map(f => f.start);
            var latest = frames.map(f => JSON.stringify(framePoints(f)));
            var variations = frames.map(f => f.paths[0].boilVariation);

            var reopened = Wick.Project.fromData(JSON.parse(JSON.stringify(project.serialize())));
            var reopenedFrames = reopened.activeLayer.frames;

            starts.forEach((start, i) => {
                var f = reopenedFrames.filter(frame => frame.start === start)[0];
                expect(f).to.not.equal(undefined);
                expect(JSON.stringify(framePoints(f))).to.equal(latest[i]);
                expect(f.paths[0].boilVariation).to.equal(variations[i]);
                expect(f.paths[0].isBoiled).to.equal(true);
            });
        });
    });

    describe('open stroke endpoints', function () {
        /**
         * An open stroke with enough points that the tips are not the whole shape.
         * This is the geometry the pencil tool produces, in the same segment format.
         */
        function openStroke(count) {
            var segments = [];
            for (var i = 0; i < count; i++) {
                var x = i * 20;
                var y = Math.sin(i / 3) * 40;
                segments.push([x, y, 0, 0, 0, 0]);
            }
            return ["Path", {
                applyMatrix: true,
                segments: segments,
                strokeColor: [0, 0, 0],
                strokeWidth: 2,
                closed: false,
            }];
        }

        function offsets(json, source) {
            var now = json[1].segments;
            var was = source[1].segments;
            return now.map(function (segment, i) {
                return distance(Wick.Boiling._segmentPoint(segment), Wick.Boiling._segmentPoint(was[i]));
            });
        }

        it('should pin both ends of an open stroke', function () {
            var source = openStroke(12);
            var json = Wick.Boiling.deformJSON(Wick.Boiling._cloneJSON(source), {
                amount: 8, smoothing: 30, seed: 11, variation: 4,
            }, { pose: 0 });

            var moved = offsets(json, source);
            expect(moved[0]).to.equal(0);
            expect(moved[moved.length - 1]).to.equal(0);
        });

        it('should keep the ends pinned for every variation', function () {
            var source = openStroke(12);
            for (var variation = 0; variation < 40; variation++) {
                var json = Wick.Boiling.deformJSON(Wick.Boiling._cloneJSON(source), {
                    amount: 6, smoothing: 50, seed: 3, variation: variation,
                }, { pose: 0 });
                var moved = offsets(json, source);
                expect(moved[0], 'variation ' + variation).to.equal(0);
                expect(moved[moved.length - 1], 'variation ' + variation).to.equal(0);
            }
        });

        it('should not make an open stroke shrink or grow', function () {
            var source = openStroke(12);
            var boundsOf = function (json) {
                var pts = json[1].segments.map(s => Wick.Boiling._segmentPoint(s));
                var xs = pts.map(p => p[0]);
                var ys = pts.map(p => p[1]);
                return {
                    width: Math.max.apply(null, xs) - Math.min.apply(null, xs),
                    height: Math.max.apply(null, ys) - Math.min.apply(null, ys),
                };
            };
            var original = boundsOf(source);

            for (var variation = 0; variation < 12; variation++) {
                var json = Wick.Boiling.deformJSON(Wick.Boiling._cloneJSON(source), {
                    amount: 5, smoothing: 40, seed: 7, variation: variation,
                }, { pose: 0 });
                var boiled = boundsOf(json);
                // The stroke always spans from its first point to its last, so its width cannot
                // change at all: only interior points may move, and they stay well inside.
                expect(Math.abs(boiled.width - original.width)).to.be.below(original.width * 0.1);
                // Interior points can bulge the height, but only by the movement the amount allows.
                expect(Math.abs(boiled.height - original.height)).to.be.below(
                    Math.sqrt(2) * Wick.Boiling.MAX_OFFSET * 5 * 2 + 0.05
                );
            }
        });

        it('should leave the interior of an open stroke free to boil', function () {
            var source = openStroke(14);
            var json = Wick.Boiling.deformJSON(Wick.Boiling._cloneJSON(source), {
                amount: 5, smoothing: 20, seed: 2, variation: 9,
            }, { pose: 0 });

            var moved = offsets(json, source).slice(1, -1);
            expect(moved.filter(d => d > 0.3).length).to.be.above(moved.length / 2);
        });

        it('should not pin the seam of a closed path', function () {
            // A closed paper.js path does not repeat its first point, so the first point is not an
            // end point and must be free to move like any other point on the contour.
            var closed = ["Path", {
                applyMatrix: true,
                segments: [
                    [600, 300, 0, 0, 0, 0],
                    [660, 290, 0, 0, 0, 0],
                    [720, 300, 0, 0, 0, 0],
                    [710, 360, 0, 0, 0, 0],
                    [660, 380, 0, 0, 0, 0],
                    [610, 360, 0, 0, 0, 0],
                ],
                strokeColor: [0, 0, 0],
                strokeWidth: 2,
                closed: true,
            }];

            var json = Wick.Boiling.deformJSON(Wick.Boiling._cloneJSON(closed), {
                amount: 5, smoothing: 20, seed: 13, variation: 5,
            }, { pose: 0 });

            var moved = offsets(json, closed);
            expect(moved[0]).to.be.above(0.3);
            expect(moved[moved.length - 1]).to.be.above(0.3);
        });
    });

    describe('smoothing character', function () {
        function stroke(count) {
            var segments = [];
            for (var i = 0; i < count; i++) {
                segments.push([i * 18, Math.sin(i / 3.2) * 35, 0, 0, 0, 0]);
            }
            return ["Path", {
                applyMatrix: true,
                segments: segments,
                strokeColor: [0, 0, 0],
                strokeWidth: 2,
                closed: false,
            }];
        }

        /** How much neighboring points disagree about where they moved. */
        function roughness(json, source) {
            var off = offsetsOf(json, source);
            var total = 0;
            var count = 0;
            for (var i = 1; i < off.length - 2; i++) {
                for (var j = i; j < Math.min(i + 3, off.length - 1); j++) {
                    total += Math.sqrt(
                        Math.pow(off[i][0] - off[j][0], 2) + Math.pow(off[i][1] - off[j][1], 2)
                    );
                    count++;
                }
            }
            return count > 0 ? total / count : 0;
        }

        function offsetsOf(json, source) {
            var now = json[1].segments;
            var was = source[1].segments;
            return now.map(function (segment, i) {
                var a = Wick.Boiling._segmentPoint(segment);
                var b = Wick.Boiling._segmentPoint(was[i]);
                return [a[0] - b[0], a[1] - b[1]];
            });
        }

        function rms(json, source) {
            var off = offsetsOf(json, source).slice(1, -1);
            var sum = off.reduce(function (acc, o) {
                return acc + o[0] * o[0] + o[1] * o[1];
            }, 0);
            return Math.sqrt(sum / off.length);
        }

        function boilAt(smoothing) {
            var source = stroke(20);
            var json = Wick.Boiling.deformJSON(Wick.Boiling._cloneJSON(source), {
                amount: 3, smoothing: smoothing, seed: 21, variation: 30,
            }, { pose: 0 });
            return { json: json, source: source };
        }

        it('should make lower smoothing produce a more irregular line', function () {
            var low = boilAt(0);
            var high = boilAt(90);
            var lowRough = roughness(low.json, low.source);
            var highRough = roughness(high.json, high.source);
            expect(lowRough).to.be.above(highRough * 1.5);
        });

        it('should make smoothing decrease irregularity step by step', function () {
            var values = [0, 25, 50, 75, 100];
            var rough = values.map(function (smoothing) {
                var r = boilAt(smoothing);
                return roughness(r.json, r.source);
            });
            for (var i = 1; i < rough.length; i++) {
                expect(rough[i], 'smoothing ' + values[i]).to.be.below(rough[i - 1] + 0.001);
            }
        });

        it('should not let smoothing switch the boil off', function () {
            // Smoothing changes the character of the line, not how strong the boil is.
            var amounts = [0, 50, 100].map(function (smoothing) {
                var r = boilAt(smoothing);
                return rms(r.json, r.source);
            });
            amounts.forEach(function (amount) {
                expect(amount).to.be.above(1);
            });
            // The weakest setting keeps a comparable amount of movement to the strongest one.
            var max = Math.max.apply(null, amounts);
            var min = Math.min.apply(null, amounts);
            expect(min).to.be.above(max * 0.4);
        });

        it('should never exceed the amount when smoothing is applied', function () {
            // A smoothed point's offset is a blend of the raw offsets, so it can never be larger
            // than the largest raw offset on the path.
            var r = boilAt(100);
            var off = offsetsOf(r.json, r.source).slice(1, -1);
            var longest = Math.max.apply(null, off.map(o => Math.sqrt(o[0] * o[0] + o[1] * o[1])));
            var rawLongest = Wick.Boiling.MAX_OFFSET * 3 * Math.sqrt(2);
            expect(longest).to.be.at.most(rawLongest + 0.05);
        });
    });

    describe('pencil strokes', function () {
        /**
         * Build a project holding one pencil style stroke (an open path with many points).
         */
        function pencilProject() {
            var project = new Wick.Project();
            var frame = new Wick.Frame({ start: 1 });
            project.activeLayer.addFrame(frame);
            var segments = [];
            for (var i = 0; i < 14; i++) {
                segments.push([i * 12, Math.sin(i / 2) * 40, 0, 0, 0, 0]);
            }
            frame.addPath(new Wick.Path({
                project: project,
                json: ["Path", {
                    applyMatrix: true,
                    segments: segments,
                    strokeColor: [0, 0, 0],
                    strokeWidth: 2,
                    closed: false,
                }],
            }));
            return { project: project, frame: frame, path: frame.paths[0] };
        }

        it('should treat a pencil stroke as boilable', function () {
            var built = pencilProject();
            expect(built.path.isBoilable).to.equal(true);
        });

        it('should boil a pencil stroke through the normal selection workflow', function () {
            var built = pencilProject();
            var before = JSON.stringify(built.path.json);
            built.project.selection.select(built.path);
            built.project.selection.boil('Line Boil: Boil!');

            expect(JSON.stringify(built.path.json)).to.not.equal(before);
            expect(built.path.isBoiled).to.equal(true);
            expect(built.path.boilSource).to.not.equal(null);
            expect(built.path.json[1].segments.length).to.equal(14);
        });

        it('should boil several selected pencil strokes', function () {
            var built = pencilProject();
            var second = new Wick.Path({
                project: built.project,
                json: ["Path", {
                    applyMatrix: true,
                    segments: [[0, 100, 0, 0, 0, 0], [50, 120, 0, 0, 0, 0], [100, 100, 0, 0, 0, 0]],
                    strokeColor: [0, 0, 0],
                    strokeWidth: 2,
                    closed: false,
                }],
            });
            built.frame.addPath(second);

            var before = [JSON.stringify(built.path.json), JSON.stringify(second.json)];
            built.project.selection.select(built.path);
            built.project.selection.select(second);
            built.project.selection.boil('Line Boil: Boil!');

            expect(JSON.stringify(built.path.json)).to.not.equal(before[0]);
            expect(JSON.stringify(second.json)).to.not.equal(before[1]);
            expect(built.path.isBoiled).to.equal(true);
            expect(second.isBoiled).to.equal(true);
        });

        it('should give each pencil stroke its own variation', function () {
            var built = pencilProject();
            var second = new Wick.Path({
                project: built.project,
                json: ["Path", {
                    applyMatrix: true,
                    segments: [[0, 100, 0, 0, 0, 0], [50, 120, 0, 0, 0, 0], [100, 100, 0, 0, 0, 0]],
                    strokeColor: [0, 0, 0],
                    strokeWidth: 2,
                    closed: false,
                }],
            });
            built.frame.addPath(second);

            built.project.selection.select(built.path);
            built.project.selection.select(second);
            built.project.selection.boil('Line Boil: Boil!');

            var first = [JSON.stringify(built.path.json), JSON.stringify(second.json)];

            built.project.selection.boil('Line Boil: Boil!');
            expect(JSON.stringify(built.path.json)).to.not.equal(first[0]);
            expect(JSON.stringify(second.json)).to.not.equal(first[1]);
        });

        it('should preserve the stroke points and open topology when boiling', function () {
            var built = pencilProject();
            var original = built.path.json[1].segments.map(s => Wick.Boiling._segmentPoint(s));
            for (var i = 0; i < 5; i++) {
                Wick.Path.boil([built.path]);
                var now = built.path.json[1].segments;
                expect(now.length).to.equal(original.length);
                expect(built.path.json[1].closed).to.equal(false);
            }
        });
    });
});
