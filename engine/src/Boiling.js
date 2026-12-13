/*
 * Copyright 2020 WICKLETS LLC
 *
 * This file is part of Wick Engine.
 *
 * Wick Engine is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * Wick Engine is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with Wick Engine.  If not, see <https://www.gnu.org/licenses/>.
 */

/**
 * Boiling, a.k.a. Line Boil ("Boiler" style line boil).
 *
 * The original Boiler plugin for Flash/Animate gives artwork a hand drawn boil by nudging every
 * individual vector point of a shape. This is a JavaScript implementation of that idea which fits
 * into the Wick render pipeline:
 *
 *  - Boiling is a manual operation, like any other effect: the user adjusts the settings in the
 *    Inspector and presses "Boil!" (Wick.Path.boil()). Selecting, deselecting, redrawing the canvas,
 *    playing back or reopening a project never boils anything.
 *  - The *source* geometry (the path JSON created by the Pencil tool, the shape tools, traced
 *    bitmaps, imported SVGs, ...) is never mutated by the boil. Every baked boil is calculated from
 *    the source geometry with a pose chosen for the render context (Wick.Boiling.poseFor), so
 *    boiling a path again never stacks offsets on top of previous ones.
 *  - Deformed geometry is produced by a pure function (Wick.Boiling.deformJSON) that maps
 *    (source json, amount, smoothing, seed, pose) to a new json. Calling it twice with the same
 *    arguments always returns the same points, so playback, seeking, exporting and reopening a
 *    project are consistent.
 *  - An item may be made up of several sub paths (compound paths). Each sub path counts its own
 *    points, so all points on a shared edge (and coincident points between closed contours) get
 *    exactly the same offset. This keeps shapes watertight and stops neighbouring contours of
 *    strokes / traced bitmaps from drifting apart.
 *  - The boil is sampled on a discrete "pose" grid (POSES_PER_SECOND). Points step from pose to
 *    pose instead of sliding continuously, which is what gives the traditional hand drawn feel.
 *    The noise is time-smoothed (temporal value noise) and spatially smoothed around the outline
 *    of the path, both using a deterministic integer hash.
 */
Wick.Boiling = class {
    /**
     * The pose that the editor bakes into the artwork.
     *
     * The editor draws without a timeline clock (no playback, no seeking), so it always uses this
     * fixed pose: the artwork looks exactly the same in the editor before and after a boil, and
     * every bake is reproducible.
     * @type {number}
     */
    static get EDITOR_POSE () {
        return 0;
    }

    /**
     * The maximum distance (in project units) a point can be moved at amount = 1.
     * @type {number}
     */
    static get MAX_OFFSET () {
        return 2.5;
    }

    /**
     * How many discrete hand drawn "poses" are generated per second while playing.
     * @type {number}
     */
    static get POSES_PER_SECOND () {
        return 12;
    }

    /**
     * How many times the time-smoothed noise is evaluated. The number of poses a noise cell spans
     * is BASE_TIME_STEPS * (1 + smoothingFactor * TIME_SMOOTHING_RANGE).
     * @type {number}
     */
    static get BASE_TIME_STEPS () {
        return 4;
    }

    /**
     * How much more the movement slows down at smoothing = 100.
     * @type {number}
     */
    static get TIME_SMOOTHING_RANGE () {
        return 5;
    }

    /**
     * How many neighboring points are blended into each point's offset at smoothing = 100.
     * @type {number}
     */
    static get MAX_SPATIAL_RADIUS () {
        return 8;
    }

    /**
     * The default settings used when paths have no stored boil options.
     * @type {object}
     */
    static get DEFAULT_SETTINGS () {
        return {
            enabled: false,
            amount: 2,
            smoothing: 40,
        };
    }

    /**
     * Valid ranges for boil settings.
     */
    static get MIN_AMOUNT () { return 0; }
    static get MAX_AMOUNT () { return 10; }
    static get MIN_SMOOTHING () { return 0; }
    static get MAX_SMOOTHING () { return 100; }

    /**
     * Time (in poses) to add to a path's clock based on its seed, so all paths do not boil in sync.
     */
    static get MAX_SEED_OFFSET () {
        return 24;
    }

    /**
     * Should a Wick.Path be deformed by the boil, without baking it in?
     * @param {Wick.Path} path
     * @returns {boolean}
     */
    static isPreviewable (path) {
        if (!path || !(path instanceof Wick.Path)) return false;
        return Wick.Boiling.isDeformableJSON(path.json) && path.boilAmount > 0;
    }

    /**
     * Can a paper.js exported JSON be deformed by the boil?
     * Only paths / compound paths have segments; text, rasters and shapes are left alone.
     * @param {object} json - Data created with paper.js exportJSON({asString:false})
     * @returns {boolean}
     */
    static isDeformableJSON (json) {
        if (!json) return false;
        if (!(json[0] === 'Path' || json[0] === 'CompoundPath')) return false;
        return Wick.Boiling._segmentsInJSON(json).length > 0;
    }

    /**
     * Clamp and fill in boil settings.
     * @param {object} settings
     * @returns {{enabled:boolean, amount:number, smoothing:number}}
     */
    static normalizedSettings (settings) {
        var defaults = Wick.Boiling.DEFAULT_SETTINGS;
        if (!settings) settings = {};
        return {
            enabled: !!settings.enabled,
            amount: Wick.Boiling.clamp(settings.amount === undefined ? defaults.amount : settings.amount, Wick.Boiling.MIN_AMOUNT, Wick.Boiling.MAX_AMOUNT),
            smoothing: Wick.Boiling.clamp(settings.smoothing === undefined ? defaults.smoothing : settings.smoothing, Wick.Boiling.MIN_SMOOTHING, Wick.Boiling.MAX_SMOOTHING),
        };
    }

    /**
     * The discrete "pose" for a given time. Every path in a project samples the same clock, so the
     * whole drawing boils (and holds still) together like one hand drawn sheet of paper.
     * @param {number} time - time in seconds
     * @param {number} fps - frames per second of the project.
     * @returns {{pose:number, time:number}}
     */
    static poseAt (time, fps) {
        time = Number(time);
        if (!isFinite(time) || time < 0) time = 0;

        // Small epsilon so floating point frame times (e.g. frame 13 of 24fps) land on the pose.
        var steps = Math.floor(time * Wick.Boiling.POSES_PER_SECOND + 1e-6);
        // Loop over a long cycle so very long exports don't accumulate unbounded indices.
        var cycle = Wick.Boiling.POSES_PER_SECOND * 600;
        return {
            pose: ((steps % cycle) + cycle) % cycle,
            time: time,
            fps: fps || 12,
        };
    }

    /**
     * Convert a playhead position to boil time in seconds.
     * @param {number} frame - playhead position (starting at 1)
     * @param {number} fps - frames per second
     * @returns {number}
     */
    static timeForFrame (frame, fps) {
        if (!(fps > 0)) fps = 12;
        return (Math.max(1, frame) - 1) / fps;
    }

    /**
     * The pose to bake geometry at.
     *
     * The editor has no timeline clock, so it always bakes Wick.Boiling.EDITOR_POSE: the artwork is
     * boiled on a stable pose that the editor itself renders (see Wick.Path.viewJSON), so pressing
     * "Boil!" does not make anything jump and the result is reproducible.
     * A playing / seeking / exporting project uses the pose of its current frame instead, so baked
     * boils animate in exports and published projects.
     * @param {Wick.Project} project
     * @returns {number}
     */
    static poseFor (project) {
        if (project && project.playing) {
            return Wick.Boiling.currentPose(project);
        }
        if (project && project._boilNow) {
            return Wick.Boiling.currentPose(project);
        }
        return Wick.Boiling.poseAtAtIndex(Wick.Boiling.EDITOR_POSE);
    }

    /**
     * A pose from a pose index.
     * @param {number} index
     * @returns {{pose:number, time:number}}
     */
    static poseAtAtIndex (index) {
        return Wick.Boiling.poseAt(index / Wick.Boiling.POSES_PER_SECOND, Wick.Boiling.POSES_PER_SECOND);
    }

    /**
     * The pose that a project should currently render. Playback, seeking, exports and published
     * projects all funnel through this, so the preview always matches the playhead.
     * @param {Wick.Project} project
     * @returns {{pose:number, time:number}}
     */
    static currentPose (project) {
        var fps = Wick.Boiling.POSES_PER_SECOND;
        var frame = 1;

        if (project) {
            if (project.framerate > 0) fps = project.framerate;

            var timeline = project.focus && project.focus.timeline;
            var position = timeline && timeline.playheadPosition;

            // Real time is more precise than the integer playhead while preview playing.
            if (project.playing && project._lastTickTime !== undefined && project._lastTickTime !== null) {
                frame = (project._lastTickTime / (1000 / fps)) + 1;
            } else if (typeof position === 'number') {
                frame = position;
            }
        }

        return Wick.Boiling.poseAt(Wick.Boiling.timeForFrame(frame, fps), fps);
    }

    /**
     * A deterministic string identifying a pose, so results can be cached safely.
     * @returns {string}
     */
    static poseKey (pose) {
        if (!pose) return 'none';
        return String(pose.pose);
    }

    /**
     * Calculate the boiled version of a path's geometry from its original geometry.
     *
     * This is the operation behind the "Boil!" button. It always starts from the original drawing
     * (never from a previous result), so boiling twice can never stack or accumulate offsets, and a
     * boil that was baked in before is simply replaced.
     * @param {Wick.Path} path
     * @param {object} pose - Result of Wick.Boiling.poseAt() / poseFor()
     * @returns {object} The boiled json.
     */
    static boiledJSON (path, pose) {
        var json = Wick.Boiling._deformOriginal(path, pose || Wick.Boiling.poseFor(path.project), path.boilAmount, path.boilSmoothing);
        return Wick.Boiling._roundJSON(json);
    }

    /**
     * The pose a path's boil is defined at.
     *
     * The boil is baked into the geometry when "Boil!" is pressed, so it keeps the pose it was baked
     * at: a redraw, a seek or playing the project must never move it (that would be the drifting,
     * re-boiling bug all over again).
     * @param {Wick.Path} path
     * @returns {object}
     */
    static bakedPose (path) {
        var item = path && path.view && path.view._item;
        if (item && item.data && item.data.wickBoilBakedPose) return item.data.wickBoilBakedPose;
        return Wick.Boiling.poseFor(path && path.project);
    }

    /**
     * The settings the boil that is on screen was baked with, or null if it has not been baked.
     *
     * The settings can be changed after a boil (they only take effect when "Boil!" is pressed again),
     * so the boil that is shown is always the one that was baked, never the one the sliders show.
     * @param {Wick.Path} path
     * @returns {object|null}
     */
    static bakedSettings (path) {
        var item = path && path.view && path.view._item;
        var baked = item && item.data && item.data.wickBoilBakedSettings;
        return baked || null;
    }

    /**
     * Deform the drawing a path was boiled from (never a previous boil) at the given pose.
     * @param {Wick.Path} path
     * @param {object} pose
     * @param {number} amount
     * @param {number} smoothing
     * @returns {object}
     */
    static _deformOriginal (path, pose, amount, smoothing) {
        return Wick.Boiling.deformJSON(Wick.Boiling.originalJSON(path), {
            amount: amount,
            smoothing: smoothing,
            seed: path.boilSeed,
        }, pose);
    }

    /**
     * Round the coordinates of a json to the nearest hundredth.
     *
     * The drawing is the exact geometry, every boil is derived from it. Rounding the stored result
     * keeps files tidy and makes the (tiny) difference between a boil and the drawing it started
     * from disappear, so undoing and redoing boils can never accumulate rounding error.
     * @param {object} json
     * @returns {object|null}
     */
    static _roundJSON (json) {
        if (!json) return json;
        var segments = Wick.Boiling._segmentsInJSON(json);
        segments.forEach(original => {
            var flat = Wick.Boiling._flattenSegments(original);
            for (var i = 0; i < flat.length; i++) {
                flat[i] = Math.round(flat[i] * 100) / 100;
            }
            Wick.Boiling._unflattenSegments(flat, original);
        });
        return json;
    }

    /**
     * The geometry a boil has to start from: the drawing as it was before any boil.
     * While a path is boiled, its own json is the boiled geometry, so the drawing it was boiled from
     * is remembered by the view (see Wick.Path.setJSONPreservingView).
     * @param {Wick.Path} path
     * @returns {object}
     */
    static originalJSON (path) {
        var source = Wick.Boiling._sourceOfItem(path && path.view && path.view._item);
        if (source && Wick.Boiling.isDeformableJSON(source)) return source;
        return path.json;
    }
    /**
     * Replace the boil baked into a path's current geometry with a new boil, when the path is open
     * in a view.
     *
     * The view is showing the previously baked (boiled) geometry, so the old boil has to be removed
     * from the points that are on screen and the new boil put on top. The original, boil free
     * geometry is what the view remembers from its last render, so the result never depends on how
     * many times the path was boiled before.
     *
     * If inserting the new geometry into the view fails, the original geometry is restored instead so
     * the path can never be left half boiled.
     * @param {Wick.Path} path
     * @param {object} boiledJSON - Result of Wick.Boiling.boiledJSON()
     * @returns {boolean} True if the boiled geometry is now held by the view.
     */
    static applyBoiledJSON (path, boiledJSON) {
        var view = path && path.view;
        var item = view && view._item;
        if (!item || item.className !== 'Path') {
            // Nothing is on screen, the new geometry is simply what renders next.
            path.json = boiledJSON;
            return true;
        }

        // The geometry the drawing had before any boil. It is kept on the item that is on screen, so
        // a boil is always calculated from the drawing itself and never from a previous boil.
        var original = Wick.Boiling._sourceOfItem(item);
        var pose = null;
        if (original) {
            pose = item.data.wickBoilSourcePose || Wick.Boiling.poseFor(path.project);
        } else {
            // The path has never been boiled while it was shown: its own json is the drawing.
            original = Wick.Boiling._cloneJSON(path.json);
            pose = Wick.Boiling.poseFor(path.project);
            if (!Wick.Boiling.isDeformableJSON(original)) {
                path.json = boiledJSON;
                return true;
            }
        }
        if (!(path.boilAmount > 0)) {
            // No boil to show, the original drawing is the result.
            path.setJSONPreservingView(Wick.Boiling._cloneJSON(original), null, null);
            return false;
        }

        if (!Wick.Boiling._replaceItemGeometry(item, boiledJSON)) {
            path.setJSONPreservingView(Wick.Boiling._cloneJSON(original), null, null);
            return false;
        }

        // The view remembers the original geometry (and the pose it was boiled at), so the next boil
        // (or an edit with a tool) can always start over from the drawing, never from a previous boil.
        path.setJSONPreservingView(boiledJSON, item, original, pose);
        path.view._item.data.wickBoilBakedSettings = {
            amount: path.boilAmount,
            smoothing: path.boilSmoothing,
        };
        return true;
    }

    /**
     * Remember that the geometry on an item was boiled from a drawing (and re-draw it from there).
     *
     * A path that is loaded boils from the drawing that is stored in the project, so this is what a
     * render right after loading does: the view keeps drawing the original again, the boil itself is
     * untouched.
     * @param {Wick.Path} path
     * @returns {boolean} True if the drawing was remembered.
     */
    static restoreView (path) {
        var item = path && path.view && path.view._item;
        if (!item || !item.className || item.className !== 'Path') return false;
        if (!path.isBoiled || !(path.boilAmount > 0)) return false;
        if (!Wick.Boiling.isDeformableJSON(path.json)) return false;

        // A loaded boil keeps the pose it was baked at, so it can never drift.
        var pose = Wick.Boiling.poseFor(path.project);
        item.data.wickBoilSource = Wick.Boiling._cloneJSON(path.json);
        item.data.wickBoilSourcePose = pose;
        item.data.wickBoilBakedPose = pose;
        item.data.wickBoilBakedSettings = {
            amount: path.boilAmount,
            smoothing: path.boilSmoothing,
        };
        return true;
    }

    /**
     * The original (line boil free) geometry that the geometry on an item was derived from.
     *
     * While a path is boiled its own json *is* the boiled geometry, so the drawing it was boiled from
     * is remembered on the item that is on screen (see Wick.Path.setJSONPreservingView). The
     * remembered geometry is verified against what is on screen, so a boil can never start from a
     * geometry that does not belong to the drawing.
     * @param {paper.Item} item
     * @returns {object|null}
     */
    static _sourceOfItem (item) {
        if (!item || !item.data) return null;

        var path = item.data.wickBoiledFrom;
        if (!path || path.view._item !== item) return null;

        var source = item.data.wickBoilSource;
        if (!Wick.Boiling.isDeformableJSON(source)) return null;

        // A remembered drawing is never itself a boil.
        var named = Wick.Boiling._itemJSON(item);
        if (named && Wick.Boiling._samePoints(Wick.Boiling._pointsOfJSON(source), Wick.Boiling._pointsOfJSON(named))) {
            return null;
        }

        // The remembered drawing must reproduce exactly what is on screen. The boil is baked at a
        // fixed pose with fixed settings (changing the sliders does not change the drawing, only
        // pressing "Boil!" does), so the geometry is checked with the settings it was baked with.
        var pose = Wick.Boiling.bakedPose(path);
        var baked = Wick.Boiling.bakedSettings(path) || {
            amount: path.boilAmount,
            smoothing: path.boilSmoothing,
        };
        var check = Wick.Boiling._roundJSON(Wick.Boiling.deformJSON(source, {
            amount: baked.amount,
            smoothing: baked.smoothing,
            seed: path.boilSeed,
        }, pose));

        return Wick.Boiling._samePoints(Wick.Boiling._pointsOfJSON(check), Wick.Boiling._pointsOfJSON(path.json)) ? source : null;
    }

    /**
     * The geometry of an item that is on screen.
     * @param {paper.Item} item
     * @returns {object|null}
     */
    static _itemJSON (item) {
        try {
            return Wick.View.Path.exportJSON(item);
        } catch (err) {
            return null;
        }
    }

    /**
     * Move the segments of an item to new geometry, keeping everything else on the item intact.
     * @param {paper.Item} item
     * @param {object} json
     * @returns {boolean} True on success.
     */
    static _replaceItemGeometry (item, json) {
        try {
            var newItem = item.project.importJSON(Wick.Boiling._cloneJSON(json));
            newItem.remove();

            item.removeSegments();
            newItem.segments.forEach(segment => {
                item.add(new paper.Segment(segment.point.clone(), segment.handleIn.clone(), segment.handleOut.clone()));
            });
            item.closed = newItem.closed;
            return true;
        } catch (err) {
            console.error('Wick.Boiling: could not insert the boiled geometry.', err);
            return false;
        }
    }

    /**
     * Bake the item on a view back into source geometry without ever picking up the boil.
     *
     * Tools edit the paper.js item (which renders the boiled copy of the source while the Line Boil
     * is on), then ask the path to save that item as its new source. Copying the boiled points into
     * the source would both destroy the original drawing and make the boil accumulate over time, so
     * the boil is subtracted here first: every point returns to where it would sit without a boil.
     *
     * For unboiled items this is exactly paper.js exportJSON({asString:false}).
     * @param {paper.Item} item - The item currently held by the path's view.
     * @param {object} source - The path's source json, used when the item cannot be compared to it.
     * @returns {object} The new source json.
     */
    static mergeViewIntoSource (item, source) {
        var json = Wick.Boiling._exportItem(item);
        if (!json) return source;
        if (!item || !item.data) return json;

        // Everything below only applies to an item drawn from a known original geometry.
        var original = Wick.Boiling._sourceOfItem(item);
        var path = item.data.wickBoiledFrom;
        if (!original || !path) return json;
        if (!Wick.Boiling.isDeformableJSON(json)) return json;

        // A tool may have edited the item. When it holds the original geometry untouched, the
        // original is simply the source (a boil must never end up in the source geometry)...
        if (Wick.Boiling._sameShape(json, original)) return Wick.Boiling._cloneJSON(original);

        // ...otherwise the edit is what differs between what is on screen and the boiled geometry.
        var edited = Wick.Boiling._transferEdits(json, path.json, original);
        return edited || json;
    }

    /**
     * Move the difference between two geometries holding the same shape onto a third one.
     * @param {object} edited - Geometry as it is on screen.
     * @param {object} expected - Geometry as the view drew it.
     * @param {object} target - Geometry the differences are applied to (may have other coordinates).
     * @returns {object|null}
     */
    static _transferEdits (edited, expected, target) {
        var editedPoints = Wick.Boiling._pointsOfJSON(edited);
        var expectedPoints = Wick.Boiling._pointsOfJSON(expected);
        if (editedPoints.length !== expectedPoints.length) return null;

        var result = Wick.Boiling._cloneJSON(target);
        var offsetJSON = Wick.Boiling._evaluateSubtract(result, editedPoints, expectedPoints);
        return offsetJSON;
    }

    /**
     * Apply the point by point difference between two point lists to a json.
     * @returns {object}
     */
    static _evaluateSubtract (json, points, referencePoints) {
        var segments = Wick.Boiling._segmentsInJSON(json);
        var index = 0;
        segments.forEach(original => {
            var flat = Wick.Boiling._flattenSegments(original);
            for (var i = 0; i < flat.length; i += 6) {
                var point = points[index];
                var reference = referencePoints[index];
                if (!point || !reference) return;

                flat[i] += point[0] - reference[0];
                flat[i + 1] += point[1] - reference[1];
                index++;
            }
            Wick.Boiling._unflattenSegments(flat, original);
        });
        return json;
    }

    /**
     * The points of an item, as [x, y] pairs, in paper.js segment order.
     * @param {paper.Item} item
     * @returns {number[][]}
     */
    static _pointsOfItem (item) {
        var points = [];
        if (!item || !item.className) return points;

        if (item.className === 'Path') {
            item.segments.forEach(segment => points.push([segment.point.x, segment.point.y]));
        } else if (item.className === 'CompoundPath') {
            item.children.forEach(child => {
                Wick.Boiling._pointsOfItem(child).forEach(point => points.push(point));
            });
        }

        return points;
    }

    /**
     * Are two lists of [x, y] points identical?
     * @returns {boolean}
     */
    static _samePoints (a, b) {
        if (a.length !== b.length) return false;
        for (var i = 0; i < a.length; i++) {
            if (a[i][0] !== b[i][0] || a[i][1] !== b[i][1]) return false;
        }
        return true;
    }

    /**
     * Do two jsons describe the same points and structure?
     * @returns {boolean}
     */
    static _sameShape (a, b) {
        return Wick.Boiling._samePoints(Wick.Boiling._pointsOfJSON(a), Wick.Boiling._pointsOfJSON(b));
    }

    static _pointsOfJSON (json) {
        if (!json) return [];
        return Wick.Boiling._segmentsInJSON(json)
            .map(flat => Wick.Boiling._flattenSegments(flat))
            .reduce((points, flat) => {
                for (var i = 0; i < flat.length; i += 6) points.push([flat[i], flat[i + 1]]);
                return points;
            }, []);
    }

    /**
     * Export a paper.js item the way Wick.Path expects it.
     * @param {paper.Item} item
     * @returns {object|null}
     */
    static _exportItem (item) {
        if (!item) return null;
        if (!(item.className === 'Path' || item.className === 'CompoundPath')) return null;

        // Bookkeeping about the boil is not part of the artwork.
        var data = item.data;
        var boilData = data ? {
            wickBoiledFrom: data.wickBoiledFrom,
            wickBoilSource: data.wickBoilSource,
            wickBoilSourcePose: data.wickBoilSourcePose,
            wickBoilBakedPose: data.wickBoilBakedPose,
            wickBoilBakedSettings: data.wickBoilBakedSettings,
            wickBoilBaked: data.wickBoilBaked,
        } : null;
        if (data) {
            data.wickBoiledFrom = null;
            data.wickBoilSource = null;
            data.wickBoilSourcePose = null;
            data.wickBoilBakedPose = null;
            data.wickBoilBakedSettings = null;
            data.wickBoilBaked = null;
        }

        try {
            var json = Wick.View.Path.exportJSON(item);
        } finally {
            if (data) {
                data.wickBoiledFrom = boilData.wickBoiledFrom;
                data.wickBoilSource = boilData.wickBoilSource;
                data.wickBoilSourcePose = boilData.wickBoilSourcePose;
                data.wickBoilBakedPose = boilData.wickBoilBakedPose;
                data.wickBoilBakedSettings = boilData.wickBoilBakedSettings;
                data.wickBoilBaked = boilData.wickBoilBaked;
            }
        }

        return json;
    }

    /**
     * Remove the Line Boil bookkeeping from an exported json (it holds a copy of the path itself,
     * which has no business being saved into projects or drawings).
     * @param {object} json
     * @returns {object}
     */
    static _stripBoilData (json) {
        if (!json || !Array.isArray(json)) return json;
        var props = json[1];
        if (props && props.data) {
            delete props.data.wickBoiledFrom;
            delete props.data.wickBoilSource;
            delete props.data.wickBoilSourcePose;
            delete props.data.wickBoilBakedPose;
            delete props.data.wickBoilBakedSettings;
            delete props.data.wickBoilBaked;
            if (Object.keys(props.data).length === 0) delete props.data;
        }
        return json;
    }

    /**
     * Remove the boil from a view: returns every point to where it was before the boil.
     * @param {Wick.Path} path - The path whose boil produced the view.
     * @param {object} viewJSON - The json the view is holding (possibly edited by a tool).
     * @param {object|null} pose - The pose the view was boiled with, or null if it was not boiled.
     * @returns {object|null} The boil free json, or null if the boil no longer matches the view.
     */
    static _subtractOffsets (path, viewJSON, pose) {
        var renderJSON = pose ? Wick.Boiling.boiledJSON(path, pose) : Wick.Boiling._cloneJSON(path.json);

        var renderPoints = Wick.Boiling._pointsOfJSON(renderJSON);
        var editedPoints = Wick.Boiling._pointsOfJSON(viewJSON);
        if (renderPoints.length !== editedPoints.length) return null;

        var source = Wick.Boiling._cloneJSON(path.json);
        var segments = Wick.Boiling._segmentsInJSON(source);

        var index = 0;
        segments.forEach(original => {
            var flat = Wick.Boiling._flattenSegments(original);
            for (var i = 0; i < flat.length; i += 6) {
                var boiled = renderPoints[index];
                var edited = editedPoints[index];
                if (!boiled || !edited) return;

                // Snapping to the nearest hundredth keeps repeated bakes from growing rounding error.
                flat[i] += Math.round((edited[0] - boiled[0]) * 100) / 100;
                flat[i + 1] += Math.round((edited[1] - boiled[1]) * 100) / 100;
                index++;
            }
            Wick.Boiling._unflattenSegments(flat, original);
        });

        return source;
    }

    /**
     * Deform a paper.js exported json.
     * This never modifies the passed in json, a deep copy is returned.
     * @param {object} json - Data created with paper.js exportJSON({asString:false})
     * @param {object} settings - {amount, smoothing, seed}; amounts in Wick.Boiling ranges.
     * @param {object} pose - Result of Wick.Boiling.poseAt()
     * @returns {object} A new json with deformed points.
     */
    static deformJSON (json, settings, pose) {
        var copy = Wick.Boiling._cloneJSON(json);
        if (!copy || !pose) return copy;

        if (!settings) settings = {};
        var amount = Wick.Boiling.clamp(settings.amount, Wick.Boiling.MIN_AMOUNT, Wick.Boiling.MAX_AMOUNT);
        var smoothing = Wick.Boiling.clamp(settings.smoothing, Wick.Boiling.MIN_SMOOTHING, Wick.Boiling.MAX_SMOOTHING);
        var seed = settings.seed || 0;

        if (!(amount > 0)) return copy;

        var segments = Wick.Boiling._segmentsInJSON(copy);
        if (segments.length === 0) return copy;

        // Paper.js can export segments as pairs ([point, handleIn, handleOut]) or flattened numbers.
        // Work on flat lists and write the results back in the format they came in.
        var originals = segments;
        var flats = segments.map(segments => Wick.Boiling._flattenSegments(segments));

        // How many times each point shows up across all of the sub paths of this item.
        var counts = {};
        flats.forEach(flat => {
            for (var i = 0; i < flat.length; i += 6) {
                var key = Wick.Boiling._pointKey(flat[i], flat[i + 1]);
                counts[key] = (counts[key] || 0) + 1;
            }
        });

        var directions = Wick.Boiling._computeDirections(flats);

        flats.forEach((flat, pathIndex) => {
            var points = Math.floor(flat.length / 6);
            if (points === 0) return;

            var offsets = Wick.Boiling._offsetsForPath(flat, counts, amount, smoothing, pose, seed);

            for (var i = 0; i < points; i++) {
                var idx = i * 6;
                var key = Wick.Boiling._pointKey(flat[idx], flat[idx + 1]);
                var offset = offsets[i];

                // Points shared by several sub paths stay put so the contours never tear apart.
                if (counts[key] > 1) continue;
                if (!offset) continue;

                var ox = offset.x;
                var oy = offset.y;

                flat[idx] += ox;
                flat[idx + 1] += oy;

                // Move the bezier handles along with their points. A handle pointing along the edge
                // (pencil lines, simple curves) is squashed with the edge so curves keep their shape;
                // a handle pointing sideways (the corners of rounded rectangles) is translated.
                Wick.Boiling._applyHandle(flat, idx, 2, ox, oy, directions[pathIndex][i]);
                Wick.Boiling._applyHandle(flat, idx, 4, ox, oy, directions[pathIndex][i]);
            }

            Wick.Boiling._unflattenSegments(flat, originals[pathIndex]);
        });

        return copy;
    }

    /* -------------------------------------------------------------------------------------- */
    /* Internals                                                                              */
    /* -------------------------------------------------------------------------------------- */

    static clamp (value, min, max) {
        value = Number(value);
        if (!isFinite(value)) value = min;
        return Math.min(max, Math.max(min, value));
    }

    static _cloneJSON (json) {
        if (json === null || json === undefined) return json;
        if (typeof json !== 'object') return json;
        if (Array.isArray(json)) return json.map(value => Wick.Boiling._cloneJSON(value));

        var copy = {};
        for (var key in json) {
            copy[key] = Wick.Boiling._cloneJSON(json[key]);
        }
        return copy;
    }

    /**
     * Can a single exported segment describe a point with handles?
     * paper.js exports segments as [point, handleIn, handleOut] (each a [x, y] pair) when asString
     * is false, but it can also flatten them into [x, y, inX, inY, outX, outY] numbers.
     * @returns {boolean}
     */
    static _isFlattenedSegment (segment) {
        return Array.isArray(segment) && typeof segment[0] === 'number';
    }

    /**
     * Take a segment list straight out of paper.js and flatten it so each segment takes exactly
     * six numbers: [x, y, handleInX, handleInY, handleOutX, handleOutY].
     * @param {Array[]} segments
     * @returns {number[]}
     */
    static _flattenSegments (segments) {
        var flat = [];
        for (var i = 0; i < segments.length; i++) {
            var segment = segments[i];
            if (Wick.Boiling._isFlattenedSegment(segment)) {
                for (var j = 0; j < 6; j++) {
                    flat.push(typeof segment[j] === 'number' ? segment[j] : null);
                }
            } else if (Array.isArray(segment)) {
                var point = segment[0] || [0, 0];
                var handleIn = segment[1];
                var handleOut = segment[2];
                flat.push(point[0], point[1]);
                flat.push(Array.isArray(handleIn) ? handleIn[0] : null, Array.isArray(handleIn) ? handleIn[1] : null);
                flat.push(Array.isArray(handleOut) ? handleOut[0] : null, Array.isArray(handleOut) ? handleOut[1] : null);
            }
        }
        return flat;
    }

    /**
     * Write a flattened segment list back into the paper.js json format it came from.
     * @param {number[]} flat
     * @param {Array[]} original - The segment list that was flattened (used to pick the format)
     */
    static _unflattenSegments (flat, original) {
        var usePairs = original.length > 0 && !Wick.Boiling._isFlattenedSegment(original[0]);
        for (var i = 0; i < original.length; i++) {
            var idx = i * 6;
            if (Wick.Boiling._isFlattenedSegment(original[i])) {
                original[i][0] = flat[idx];
                original[i][1] = flat[idx + 1];
                if (original[i].length > 2) original[i][2] = flat[idx + 2];
                if (original[i].length > 3) original[i][3] = flat[idx + 3];
                if (original[i].length > 4) original[i][4] = flat[idx + 4];
                if (original[i].length > 5) original[i][5] = flat[idx + 5];
            } else if (usePairs) {
                original[i][0] = [flat[idx], flat[idx + 1]];
                original[i][1] = flat[idx + 2] === null ? null : [flat[idx + 2], flat[idx + 3]];
                original[i][2] = flat[idx + 4] === null ? null : [flat[idx + 4], flat[idx + 5]];
            }
        }
    }

    /**
     * Find every segment list in a paper.js json (paths and compound path children).
     * The lists are live references into the passed in json.
     * @returns {Array[]}
     */
    static _segmentsInJSON (json) {
        var lists = [];
        if (!json || !Array.isArray(json)) return lists;

        var walk = (node) => {
            if (!Array.isArray(node)) return;
            var type = node[0];
            var props = node[1];
            if (!props || typeof props !== 'object') return;

            if (type === 'Path' && Array.isArray(props.segments)) {
                lists.push(props.segments);
            } else if (type === 'CompoundPath' && Array.isArray(props.children)) {
                props.children.forEach(child => walk(child));
            }
        };

        walk(json);
        return lists;
    }

    static _pointKey (x, y) {
        // Quantized key so points that are "the same" (within a hundredth of a unit) are treated
        // as being the same point, this is what keeps traced bitmaps / brush shapes watertight.
        return Math.round(x * 100) + ',' + Math.round(y * 100);
    }

    /**
     * A deterministic, platform independent random number in [0, 1).
     */
    static _hash (a, b, c) {
        var h = Math.imul(a | 0, 374761393);
        h = Math.imul(h + (b | 0), 668265263);
        h = Math.imul(h + (c | 0), 2246822519);
        h ^= h >>> 13;
        h = Math.imul(h, 1274126177);
        h ^= h >>> 16;
        return (h >>> 0) / 4294967296;
    }

    /**
     * Cubic ease in/out curve for a value in [0, 1].
     */
    static _smoothstep (t) {
        t = Math.min(1, Math.max(0, t));
        return t * t * (3 - 2 * t);
    }

    /**
     * Value noise along time: samples key frames on a grid (resolution = timeStride poses) and
     * interpolates smoothly between them. Frozen while the playhead doesn't move.
     */
    static _timeNoise (poseIndex, timeStride, key, channel, seed) {
        var cell = poseIndex / timeStride;
        var cellIndex = Math.floor(cell);
        var t = Wick.Boiling._smoothstep(cell - cellIndex);

        var a = Wick.Boiling._hash(cellIndex, key + channel * 7919, seed);
        var b = Wick.Boiling._hash(cellIndex + 1, key + channel * 7919, seed);

        return a + (b - a) * t;
    }

    /**
     * Random offsets for every point of one flattened path.
     * @param {number[]} flat - Live segment data
     * @param {object} counts - How many times each point key occurs in the item
     * @param {number} amount - 0 to MAX_AMOUNT
     * @param {number} smoothing - 0 to MAX_SMOOTHING
     * @param {object} pose - {pose}
     * @param {number} seed
     * @returns {{x:number, y:number}[]} One offset per point.
     */
    static _offsetsForPath (flat, counts, amount, smoothing, pose, seed) {
        var count = flat.length / 6;
        var strength = Wick.Boiling.MAX_OFFSET * amount;

        // Higher smoothing = slower (steadier) movement and more spatial smoothing.
        var smoothingFactor = smoothing / Wick.Boiling.MAX_SMOOTHING;
        var timeStride = Math.max(1, Math.round(Wick.Boiling.BASE_TIME_STEPS * (1 + smoothingFactor * Wick.Boiling.TIME_SMOOTHING_RANGE)));

        var raw = new Array(count);
        for (var i = 0; i < count; i++) {
            var idx = i * 6;
            var key = Math.round(Wick.Boiling._hash(Math.round(flat[idx] * 7), Math.round(flat[idx + 1] * 7), seed) * 100000);

            // Two independent channels of time noise give each point a 2D offset.
            var noiseX = Wick.Boiling._timeNoise(pose.pose, timeStride, key, 0, seed);
            var noiseY = Wick.Boiling._timeNoise(pose.pose, timeStride, key, 1, seed);

            raw[i] = {
                x: (noiseX * 2 - 1) * strength,
                y: (noiseY * 2 - 1) * strength,
            };
        }

        // Spatial smoothing: blend each offset with its neighbors along the path. A lower smoothing
        // value keeps the offsets independent (more interesting, spikier) while a higher value makes
        // the whole outline sway together.
        var radius = Math.round(smoothingFactor * Wick.Boiling.MAX_SPATIAL_RADIUS);

        var offsets = new Array(count);
        for (var i = 0; i < count; i++) {
            offsets[i] = { x: raw[i].x, y: raw[i].y };
        }

        if (radius > 0 && count > 2) {
            // Shared points are pinned; use them as anchors while smoothing so we never pull a
            // seam point away from its duplicate.
            for (var i = 0; i < count; i++) {
                var idx = i * 6;
                var isAnchor = counts[Wick.Boiling._pointKey(flat[idx], flat[idx + 1])] > 1;
                if (isAnchor) offsets[i] = { x: 0, y: 0 };
            }

            var smoothed = new Array(count);
            var isClosed = flat.length >= 18;
            for (var i = 0; i < count; i++) {
                var sumX = 0;
                var sumY = 0;
                var weightSum = 0;
                for (var d = -radius; d <= radius; d++) {
                    var j = i + d;
                    if (isClosed) {
                        j = ((j % count) + count) % count;
                    } else if (j < 0 || j >= count) {
                        continue;
                    }
                    var weight = radius + 1 - Math.abs(d);
                    sumX += raw[j].x * weight;
                    sumY += raw[j].y * weight;
                    weightSum += weight;
                }
                smoothed[i] = weightSum > 0 ? { x: sumX / weightSum, y: sumY / weightSum } : { x: 0, y: 0 };
            }

            for (var i = 0; i < count; i++) {
                var idx = i * 6;
                var isAnchor = counts[Wick.Boiling._pointKey(flat[idx], flat[idx + 1])] > 1;
                if (!isAnchor) offsets[i] = smoothed[i];
            }
        }

        return offsets;
    }

    /**
     * The unit direction from each point to the next point on its sub path (used to decide how
     * bezier handles should follow their point).
     * @param {number[][]} segments
     * @returns {(object|null)[]} Array per sub path of {x, y} directions.
     */
    static _computeDirections (segments) {
        return segments.map(flat => {
            var count = flat.length / 6;
            var directions = new Array(count);
            for (var i = 0; i < count; i++) {
                var next = count > 1 ? (i + 1) % count : i;
                if (count < 2) {
                    directions[i] = null;
                    continue;
                }
                var dx = flat[next * 6] - flat[i * 6];
                var dy = flat[next * 6 + 1] - flat[i * 6 + 1];
                var length = Math.sqrt(dx * dx + dy * dy);
                // Zero length edges (duplicate points, line caps) fall back to the previous edge.
                if (length > 1000) {
                    directions[i] = null;
                } else if (length > 0) {
                    directions[i] = { x: dx / length, y: dy / length };
                } else {
                    directions[i] = i > 0 ? directions[i - 1] : null;
                }
            }
            return directions;
        });
    }

    /**
     * Move one bezier handle after its point moved by (ox, oy).
     * @param {number[]} flat - segment data
     * @param {number} idx - index of the owning point
     * @param {number} handleOffset - 2 for handleIn, 4 for handleOut
     */
    static _applyHandle (flat, idx, handleOffset, ox, oy, direction) {
        var hxIdx = idx + handleOffset;
        var hyIdx = hxIdx + 1;
        var hx = flat[hxIdx];
        var hy = flat[hyIdx];

        // paper.js uses null handles for straight/corner segments.
        if (hx === null || hy === null) return;

        var follow = 1;
        if (direction) {
            // How much of the handle points along the edge (0 = perpendicular, 1 = along the edge).
            var handleLength = Math.sqrt(hx * hx + hy * hy);
            if (handleLength > 0) {
                follow = Math.min(1, Math.abs(hx * direction.x + hy * direction.y) / handleLength);
            }
        }

        flat[hxIdx] = hx + ox * follow;
        flat[hyIdx] = hy + oy * follow;
    }
};
