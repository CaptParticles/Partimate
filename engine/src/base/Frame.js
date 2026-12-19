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
 * A class representing a frame.
 */
Wick.Frame = class extends Wick.Tickable {
    /**
     * Create a new frame.
     * @param {number} start - The start of the frame. Optional, defaults to 1.
     * @param {number} end - The end of the frame. Optional, defaults to be the same as start.
     */
    constructor(args) {
        if (!args) args = {};
        super(args);

        this.start = args.start || 1;
        this.end = args.end || this.start;

        this._soundAssetUUID = null;
        this._soundID = null;
        this._soundVolume = 1.0;
        this._soundLoop = false;
        this._soundStart = 0;

        this._originalLayerIndex = -1;
    }

    _serialize(args) {
        var data = super._serialize(args);

        data.start = this.start;
        data.end = this.end;

        data.sound = this._soundAssetUUID;
        data.soundVolume = this._soundVolume;
        data.soundLoop = this._soundLoop;
        data.soundStart = this._soundStart;

        data.originalLayerIndex = this.layerIndex !== -1 ? this.layerIndex : this._originalLayerIndex;

        return data;
    }

    _deserialize(data) {
        super._deserialize(data);

        this.start = data.start;
        this.end = data.end;

        this._soundAssetUUID = data.sound;
        this._soundVolume = data.soundVolume === undefined ? 1.0 : data.soundVolume;
        this._soundLoop = data.soundLoop === undefined ? false : data.soundLoop;
        this._soundStart = data.soundStart === undefined ? 0 : data.soundStart;

        this._originalLayerIndex = data.originalLayerIndex;
    }

    get classname() {
        return 'Frame';
    }

    /**
     * The length of the frame.
     * @type {number}
     */
    get length() {
        return this.end - this.start + 1;
    }

    set length(length) {
        length = Math.max(1, length);
        var diff = length - this.length;
        this.end += diff;
    }

    /**
     * The midpoint of the frame.
     * @type {number}
     */
    get midpoint() {
        return this.start + (this.end - this.start) / 2;
    }

    /**
     * Is true if the frame is currently visible.
     * @type {boolean}
     */
    get onScreen() {
        if (!this.parent) return true;
        return this.inPosition(this.parentTimeline.playheadPosition) && this.parentClip.onScreen;
    }

    /**
     * The sound attached to the frame.
     * @type {Wick.SoundAsset}
     */
    get sound() {
        var uuid = this._soundAssetUUID;
        return uuid ? this.project.getAssetByUUID(uuid) : null;
    }

    set sound(soundAsset) {
        if (!soundAsset) { 
            this.removeSound();
            return;
        }

        this._soundAssetUUID = soundAsset.uuid;
    }

    /**
     * The volume of the sound attached to the frame.
     * @type {number}
     */
    get soundVolume() {
        return this._soundVolume
    }

    set soundVolume(soundVolume) {
        this._soundVolume = soundVolume;
    }

    /**
     * Whether or not the sound loops.
     * @type {boolean}
     */
    get soundLoop() {
        return this._soundLoop;
    }

    set soundLoop(soundLoop) {
        this._soundLoop = soundLoop;
    }

    /**
     * True if this frame should currently be onion skinned.
     */
    get onionSkinned () {
        if (!this.project || !this.project.onionSkinEnabled) {
            return false;
        }

        // Don't onion skin if we're in the playhead's position.
        var playheadPosition = this.project.focus.timeline.playheadPosition;
        if (this.inPosition(playheadPosition)) {
            return false;
        }

        // Determine if we're in onion skinning range.
        var onionSkinSeekBackwards = this.project.onionSkinSeekBackwards;
        var onionSkinSeekForwards = this.project.onionSkinSeekForwards;
        return this.inRange(playheadPosition - onionSkinSeekBackwards,
                            playheadPosition + onionSkinSeekForwards);

    }

    /**
     * Removes the sound attached to this frame.
     */
    removeSound() {
        this._soundAssetUUID = null;
    }

    /**
     * Plays the sound attached to this frame.
     */
    playSound() {
        if (!this.sound) {
            return;
        }

        var options = {
            seekMS: this.playheadSoundOffsetMS + this.soundStart,
            volume: this.soundVolume,
            loop: this.soundLoop,
            frame: this,
        };

        this._soundID = this.project.playSoundFromAsset(this.sound, options);
    }

    /**
     * Stops the sound attached to this frame.
     */
    stopSound() {
        if (this.sound) {
            this.sound.stop(this._soundID);
            this._soundID = null;
        }
    }

    /**
     * Check if the sound on this frame is playing.
     * @returns {boolean} true if the sound is playing
     */
    isSoundPlaying() {
        return this._soundID !== null;
    }

    /**
     * The amount of time, in milliseconds, that the frame's sound should play before stopping.
     * @type {number}
     */
    get playheadSoundOffsetMS() {
        var offsetFrames = this.parentTimeline.playheadPosition - this.start;
        var offsetMS = (1000 / this.project.framerate) * offsetFrames;
        return offsetMS;
    }

    /**
     * The amount of time the sound playing should be offset, in milliseconds. If this is 0,
     * the sound plays normally. A negative value means the sound should start at a later point
     * in the track. THIS DOES NOT DETERMINE WHEN A SOUND PLAYS.
     * @type {number}
     */
    get soundStart() {
        return this._soundStart;
    }

    set soundStart(val) {
        this._soundStart = val;
    }

    /**
     * When should the sound start, in milliseconds.
     * @type {number}
     */
    get soundStartMS() {
        return (1000 / this.project.framerate) * (this.start - 1);
    }

    /**
     * When should the sound end, in milliseconds.
     * @type {number}
     */
    get soundEndMS() {
        return (1000 / this.project.framerate) * this.end;
    }

    /**
     * Returns the frame's start position in relation to the root timeline.
     */
    get projectFrameStart () {
        if (this.parentClip.isRoot) {
            return this.start;
        } else {
            let val = this.start + this.parentClip.parentFrame.projectFrameStart - 1;
            return val;
        }
    }

    /**
     * The paths on the frame.
     * @type {Wick.Path[]}
     */
    get paths() {
        return this.getChildren('Path');
    }

    /**
     * The paths that are text and have identifiers, for dynamic text.
     * @type {Wick.Path[]}
     */
    get dynamicTextPaths() {
        return this.paths.filter(path => {
            return path.isDynamicText;
        });
    }

    /**
     * The clips on the frame.
     * @type {Wick.Clip[]}
     */
    get clips() {
        return this.getChildren(['Clip', 'Button']);
    }

    /**
     * The drawable objectson the frame.
     * @type {Wick.Base[]}
     */
    get drawable() {
        return this.getChildren(['Clip', 'Button', 'Path']);
    }

    /**
     * The tweens on this frame.
     * @type {Wick.Tween[]}
     */
    get tweens() {
        // Ensure no tweens are outside of this frame's length.
        var tweens = this.getChildren('Tween')
        tweens.forEach(tween => {
            tween.restrictToFrameSize();
        });

        return this.getChildren('Tween');
    }

    /**
     * True if there are clips or paths on the frame.
     * @type {boolean}
     */
    get contentful () {
        return this.paths.filter(path => {
            return !path.view.item.data._isPlaceholder;
        }).length > 0 || this.clips.length > 0;
    }

    /**
     * The index of the parent layer.
     * @type {number}
     */
    get layerIndex() {
        return this.parentLayer ? this.parentLayer.index : -1;
    }

    /**
     * The index of the layer that this frame last belonged to. Used when copying and pasting frames.
     * @type {number}
     */
    get originalLayerIndex() {
        return this._originalLayerIndex;
    }

    /**
     * Removes this frame from its parent layer.
     */
    remove() {
        this.parent.removeFrame(this);
    }

    /**
     * True if the playhead is on this frame.
     * @param {number} playheadPosition - the position of the playhead.
     * @return {boolean}
     */
    inPosition(playheadPosition) {
        return this.start <= playheadPosition &&
            this.end >= playheadPosition;
    }

    /**
     * True if the frame exists within the given range.
     * @param {number} start - the start of the range to check.
     * @param {number} end - the end of the range to check.
     * @return {boolean}
     */
    inRange(start, end) {
        return this.inPosition(start) ||
            this.inPosition(end) ||
            (this.start >= start && this.start <= end) ||
            (this.end >= start && this.end <= end);
    }

    /**
     * True if the frame is contained fully within a given range.
     * @param {number} start - the start of the range to check.
     * @param {number} end - the end of the range to check.
     * @return {boolean}
     */
    containedWithin(start, end) {
        return this.start >= start && this.end <= end;
    }

    /**
     * The number of frames that this frame is from a given playhead position.
     * @param {number} playheadPosition
     */
    distanceFrom(playheadPosition) {
        // playhead position is inside frame, distance is zero.
        if (this.start <= playheadPosition && this.end >= playheadPosition) {
            return 0;
        }

        // otherwise, find the distance from the nearest end
        if (this.start >= playheadPosition) {
            return this.start - playheadPosition;
        } else if (this.end <= playheadPosition) {
            return playheadPosition - this.end;
        }
    }

    /**
     * Add a clip to the frame.
     * @param {Wick.Clip} clip - the clip to add.
     */
    addClip(clip) {

        if (clip.parent) {
            clip.remove();
        }

        this.addChild(clip);
        clip._willBeRemoved = false; // Fixes a bug where breaking apart a parent clip causes child clips to be undeletable

        // Pre-render the clip's frames
        // (this fixes an issue where clips created from ClipAssets would be "missing" frames)
        clip.timeline.getAllFrames(true).forEach(frame => {
            frame.view.render();
        });
    }

    /**
     * Remove a clip from the frame.
     * @param {Wick.Clip} clip - the clip to remove.
     */
    removeClip(clip) {
        this.removeChild(clip);
    }

    /**
     * Add a path to the frame.
     * @param {Wick.Path} path - the path to add.
     */
    addPath(path) {
        if (path.parent) {
            path.remove();
        }
        this.addChild(path);
    }

    /**
     * Remove a path from the frame.
     * @param {Wick.Path} path - the path to remove.
     */
    removePath(path) {
        this.removeChild(path);
    }

    /**
     * Add a tween to the frame.
     * @param {Wick.Tween} tween - the tween to add.
     */
    addTween(tween) {
        // New tweens eat existing tweens.
        var otherTween = this.getTweenAtPosition(tween.playheadPosition);
        if (otherTween) {
            otherTween.remove();
        }

        this.addChild(tween);
        tween.restrictToFrameSize();
    }

    /**
     * Automatically creates a tween at the current playhead position. Converts all objects into one clip if needed.
     */
    createTween() {
        // Classic tweens always begin at the first frame of the span.
        var playheadPosition = 1;
        if (this.getTweenAtPosition(playheadPosition)) {
            return;
        }

        var getDrawableBounds = function(frame) {
            if (!frame.drawable.length) return null;
            return frame.project.selection.view._getObjectsBounds(frame.drawable);
        };

        // Raw Wick paths store scale/rotation/skew in their geometry. Sample their
        // anchors before wrapping either keyframe in a Clip so those transforms can
        // be reconstructed as a classic-tween endpoint when the geometry is affine.
        var getRawPathPoints = function(frame) {
            return frame.paths.filter(path => !path.isPlaceholder).map(path => {
                var points = [];
                var visitItem = function(item) {
                    if (!item) return;
                    if (item.segments && item.segments.length) {
                        item.segments.forEach(segment => {
                            var point = item.localToGlobal(segment.point);
                            points.push({ x: point.x, y: point.y });
                        });
                    } else if (item.children) {
                        item.children.forEach(visitItem);
                    }
                };
                visitItem(path.view.item);
                return points;
            });
        };

        var inferAffineTweenTransformation = function(sourcePaths, targetPaths, center, bounds) {
            if (!sourcePaths.length || sourcePaths.length !== targetPaths.length) return null;

            var pairs = [];
            for (var pathIndex = 0; pathIndex < sourcePaths.length; pathIndex++) {
                var sourcePoints = sourcePaths[pathIndex];
                var targetPoints = targetPaths[pathIndex];
                if (!sourcePoints.length || sourcePoints.length !== targetPoints.length) return null;
                for (var pointIndex = 0; pointIndex < sourcePoints.length; pointIndex++) {
                    pairs.push({ source: sourcePoints[pointIndex], target: targetPoints[pointIndex] });
                }
            }
            if (pairs.length < 3) return null;

            // Find three non-collinear source anchors for an affine fit.
            var p0 = pairs[0].source;
            var p1Index = -1;
            var farthestDistance = 0;
            for (var i = 1; i < pairs.length; i++) {
                var dx = pairs[i].source.x - p0.x;
                var dy = pairs[i].source.y - p0.y;
                var distance = dx * dx + dy * dy;
                if (distance > farthestDistance) {
                    farthestDistance = distance;
                    p1Index = i;
                }
            }
            if (p1Index < 0) return null;

            var p1 = pairs[p1Index].source;
            var dx1 = p1.x - p0.x;
            var dy1 = p1.y - p0.y;
            var p2Index = -1;
            var largestCross = 0;
            for (var j = 1; j < pairs.length; j++) {
                if (j === p1Index) continue;
                var dx2Candidate = pairs[j].source.x - p0.x;
                var dy2Candidate = pairs[j].source.y - p0.y;
                var cross = Math.abs(dx1 * dy2Candidate - dx2Candidate * dy1);
                if (cross > largestCross) {
                    largestCross = cross;
                    p2Index = j;
                }
            }
            if (p2Index < 0 || largestCross < 1e-7) return null;

            var p2 = pairs[p2Index].source;
            var q0 = pairs[0].target;
            var q1 = pairs[p1Index].target;
            var q2 = pairs[p2Index].target;
            var dx2 = p2.x - p0.x;
            var dy2 = p2.y - p0.y;
            var determinant = dx1 * dy2 - dx2 * dy1;
            if (Math.abs(determinant) < 1e-9) return null;

            var qdx1 = q1.x - q0.x;
            var qdx2 = q2.x - q0.x;
            var qdy1 = q1.y - q0.y;
            var qdy2 = q2.y - q0.y;
            var a = (qdx1 * dy2 - qdx2 * dy1) / determinant;
            var c = (dx1 * qdx2 - dx2 * qdx1) / determinant;
            var b = (qdy1 * dy2 - qdy2 * dy1) / determinant;
            var d = (dx1 * qdy2 - dx2 * qdy1) / determinant;
            var tx = q0.x - a * p0.x - c * p0.y;
            var ty = q0.y - b * p0.x - d * p0.y;

            // Reject the fit if the destination was redrawn rather than uniformly
            // transformed. This keeps unrelated poses from becoming a bogus shear.
            var squaredError = 0;
            pairs.forEach(pair => {
                var predictedX = a * pair.source.x + c * pair.source.y + tx;
                var predictedY = b * pair.source.x + d * pair.source.y + ty;
                var errorX = predictedX - pair.target.x;
                var errorY = predictedY - pair.target.y;
                squaredError += errorX * errorX + errorY * errorY;
            });
            var rmsError = Math.sqrt(squaredError / pairs.length);
            var diagonal = bounds ? Math.sqrt(bounds.width * bounds.width + bounds.height * bounds.height) : 0;
            if (rmsError > Math.max(0.75, diagonal * 0.025)) return null;

            // Decompose the fitted affine matrix into scale, rotation, and horizontal
            // skew. Paper.js applies skew after scale/rotation in View.Clip.
            var scaleX = Math.sqrt(a * a + b * b);
            var linearDeterminant = a * d - b * c;
            if (!Number.isFinite(scaleX) || scaleX < 1e-7 || Math.abs(linearDeterminant) < 1e-9) return null;
            var scaleY = linearDeterminant / scaleX;
            var rotation = Math.atan2(b, a) * 180 / Math.PI;
            var skewX = Math.atan((a * c + b * d) / (scaleX * scaleX)) * 180 / Math.PI;

            return new Wick.Transformation({
                x: a * center.x + c * center.y + tx,
                y: b * center.x + d * center.y + ty,
                scaleX: scaleX,
                scaleY: scaleY,
                rotation: rotation,
                skewX: skewX,
                skewY: 0,
                opacity: 1,
            });
        };

        var startBounds = getDrawableBounds(this);
        var startPathPoints = getRawPathPoints(this);
        var startWasRawPathGeometry = this.clips.length === 0 && this.paths.length > 0;
        var startCenter = startBounds ? startBounds.center : { x: 0, y: 0 };

        // Make a frame tweenable by wrapping multiple drawables, or a single
        // path, inside one clip.
        var ensureTweenClip = function(frame) {
            var clips = frame.clips;
            var paths = frame.paths;

            if ((clips.length === 0 && paths.length === 1) ||
                (clips.length + paths.length) > 1) {
                var allDrawables = paths.concat(clips);
                var center = frame.project.selection.view._getObjectsBounds(allDrawables).center;
                var clip = new Wick.Clip({
                    transformation: new Wick.Transformation({
                        x: center.x,
                        y: center.y,
                    }),
                });
                frame.addClip(clip);
                clip.addObjects(allDrawables);
            }

            return frame.clips[0] || null;
        };

        var clip = ensureTweenClip(this);
        var startTransformation = clip
            ? clip.transformation.copy()
            : new Wick.Transformation();

        // Create the starting tween at relative position 1.
        this.addTween(new Wick.Tween({
            playheadPosition: playheadPosition,
            transformation: startTransformation,
        }));

        // Find the keyframe immediately after this frame span.
        // Keep that keyframe intact: it is the destination pose.
        var nextFrame = this.parentLayer.frames.find(function(frame) {
            return frame.start === this.end + 1 &&
                   frame.length === 1 &&
                   frame.contentful;
        }, this);

        if (nextFrame) {
            // Snapshot target geometry before ensureTweenClip wraps paths in a Clip.
            var destinationBounds = getDrawableBounds(nextFrame);
            var destinationPathPoints = getRawPathPoints(nextFrame);
            var destinationWasRawPathGeometry = nextFrame.clips.length === 0 && nextFrame.paths.length > 0;
            var affineTransformation = null;

            if (startWasRawPathGeometry && destinationWasRawPathGeometry) {
                affineTransformation = inferAffineTweenTransformation(
                    startPathPoints,
                    destinationPathPoints,
                    startCenter,
                    startBounds
                );
            }

            var nextClip = ensureTweenClip(nextFrame);

            if (nextClip) {
                var endTransformation = nextClip.transformation.copy();

                if (affineTransformation) {
                    // This preserves position, squash/stretch, rotation, and skew
                    // that Wick had baked into the destination path geometry.
                    endTransformation = affineTransformation;
                } else if (destinationWasRawPathGeometry && startBounds && destinationBounds) {
                    // Fallback for images/text/redrawn paths that cannot be point-matched.
                    // Infer squash/stretch from the frame bounds.
                    if (startBounds.width > 0 && destinationBounds.width > 0) {
                        endTransformation.scaleX = startTransformation.scaleX * destinationBounds.width / startBounds.width;
                    }
                    if (startBounds.height > 0 && destinationBounds.height > 0) {
                        endTransformation.scaleY = startTransformation.scaleY * destinationBounds.height / startBounds.height;
                    }
                }

                this.addTween(new Wick.Tween({
                    playheadPosition: this.length,
                    transformation: endTransformation,
                }));
            }
        }
    }

    /**
     * Convert this frame's classic tween into independent keyframes.
     *
     * Every timeline position between the first and last tween anchor becomes its
     * own frame holding the pose the tween used to render at that position, so the
     * animation looks and times exactly the same but is now made of editable
     * keyframes. Holds before the first anchor and after the last anchor are kept.
     * @returns {Wick.Frame[]} the frames that replaced this frame.
     */
    convertTweenToKeyframes() {
        if (!this.parentLayer) return [];

        var sourceFrame = this;
        var layer = this.parentLayer;
        var originalStart = this.start;
        var originalEnd = this.end;

        var sourceTweens = this.tweens.slice().sort(function (tweenA, tweenB) {
            return tweenA.playheadPosition - tweenB.playheadPosition;
        });

        if (sourceTweens.length === 0 || originalEnd < originalStart) return [];

        var firstTween = sourceTweens[0];
        var lastTween = sourceTweens[sourceTweens.length - 1];

        // Tween playhead positions are 1-based relative to the frame's first position.
        var tweenStart = originalStart + firstTween.playheadPosition - 1;
        var tweenEnd = originalStart + lastTween.playheadPosition - 1;

        // Sample the same interpolation getActiveTween() uses at render time,
        // but without depending on the live playhead position.
        var sampleTween = function (relativePosition) {
            var exactTween = sourceTweens.find(function (tween) {
                return tween.playheadPosition === relativePosition;
            });

            if (exactTween) return exactTween;

            var tweenBefore = null;
            var tweenAfter = null;

            sourceTweens.forEach(function (tween) {
                if (tween.playheadPosition < relativePosition) tweenBefore = tween;
                if (!tweenAfter && tween.playheadPosition > relativePosition) tweenAfter = tween;
            });

            if (tweenBefore && tweenAfter) {
                return Wick.Tween.interpolate(tweenBefore, tweenAfter, relativePosition);
            }

            return tweenAfter || tweenBefore;
        };

        var createdFrames = [];
        var isFirstFrame = true;

        var createBakedFrame = function (start, end, relativePosition) {
            var keyframe = sourceFrame.copy();
            keyframe.start = start;
            keyframe.end = end;

            // The copy owns independent copies of every child, so dropping its tween
            // children does not affect the source frame or the other baked frames.
            keyframe.removeAllTweens();

            var pose = sampleTween(relativePosition);

            if (pose) {
                keyframe.clips.forEach(function (clip) {
                    // Set the stored transform directly. The public setter also
                    // rewrites the tween at the current playhead, but this keyframe
                    // is detached and its tweens have been removed.
                    clip._transformation = pose.transformation.copy();
                });
            }

            // A label, sound, or script should not be duplicated onto every baked
            // frame: keep them on the frame that still starts the span.
            if (!isFirstFrame) {
                keyframe.identifier = null;
                keyframe.removeSound();
                keyframe.scripts.slice().forEach(function (script) {
                    keyframe.removeScript(script.name);
                });
                keyframe.addScript('default', '');
            }

            isFirstFrame = false;
            createdFrames.push(keyframe);

            return keyframe;
        };

        // Preserve the original pre-tween hold, if there is one.
        if (tweenStart > originalStart) {
            createBakedFrame(originalStart, tweenStart - 1, firstTween.playheadPosition);
        }

        // Bake each frame between the first and last tween anchor, inclusive.
        for (var timelinePosition = tweenStart; timelinePosition <= tweenEnd; timelinePosition++) {
            var relativePosition = timelinePosition - originalStart + 1;
            createBakedFrame(timelinePosition, timelinePosition, relativePosition);
        }

        // Preserve the post-tween hold, if there is one, at the ending pose.
        if (tweenEnd < originalEnd) {
            createBakedFrame(tweenEnd + 1, originalEnd, lastTween.playheadPosition);
        }

        // The tween has been baked into the copies, so the original frame no longer
        // needs it. Remove the tween before detaching the source frame, since
        // Tween.remove() relies on its parent frame.
        sourceFrame.removeAllTweens();

        // The generated ranges exactly cover the old frame. Avoid addFrame(),
        // overlap resolution, and gap filling because they could modify frames
        // outside the converted span.
        layer.removeChild(sourceFrame);

        createdFrames.forEach(function (frame) {
            layer.addChild(frame);
        });

        layer._children.sort(function (frameA, frameB) {
            return frameA.start - frameB.start;
        });

        return createdFrames;
    }

    /**
     * Remove a tween from the frame.
     * @param {Wick.Tween} tween - the tween to remove.
     */
    removeTween(tween) {
        this.removeChild(tween);
    }

    /**
     * Remove all tweens from this frame.
     */
    removeAllTweens(tween) {
        this.tweens.forEach(tween => {
            tween.remove();
        });
    }

    /**
     * Get the tween at the given playhead position. Returns null if there is no tween.
     * @param {number} playheadPosition - the playhead position to look for tweens at.
     * @returns {Wick.Tween || null} the tween at the given playhead position.
     */
    getTweenAtPosition(playheadPosition) {
        return this.tweens.find(tween => {
            return tween.playheadPosition === playheadPosition;
        }) || null;
    }

    /**
     * Returns the tween at the current playhead position, if one exists on the frame. Null otherwise.
     * @returns {Wick.Tween || null}
     */
    getTweenAtCurrentPlayheadPosition() {
        let playheadPosition = this.getRelativePlayheadPosition();
        return this.getTweenAtPosition(playheadPosition);
    }

    /**
     * The tween being used to transform the objects on the frame.
     * @returns {Wick.Tween || null} tween - the active tween. Null if there is no active tween.
     */
    getActiveTween() {
        if (!this.parentTimeline) return null;

        var playheadPosition = this.getRelativePlayheadPosition();

        var tween = this.getTweenAtPosition(playheadPosition);
        if (tween) {
            return tween;
        }

        var seekBackwardsTween = this.seekTweenBehind(playheadPosition);
        var seekForwardsTween = this.seekTweenInFront(playheadPosition);

        if (seekBackwardsTween && seekForwardsTween) {
           return Wick.Tween.interpolate(seekBackwardsTween, seekForwardsTween, playheadPosition);
        } else if (seekForwardsTween) {
            return seekForwardsTween;
        } else if (seekBackwardsTween) {
            return seekBackwardsTween;
        } else {
            return null;
        }
    }

    /**
     * Applies the transformation of current tween to the objects on the frame.
     */
    applyTweenTransforms() {
        var tween = this.getActiveTween();
        if (tween) {
            this.clips.forEach(clip => {
                tween.applyTransformsToClip(clip);
            });
        }
    }

    /**
     * Applies single frame positions to timelines if necessary.
     */
    applyClipSingleFramePositions () {
        this.clips.forEach(clip => {
            clip.applySingleFramePosition();
        });
    }

    /**
     * Update all clip timelines for their animation type.
     */
    updateClipTimelinesForAnimationType () {
        this.clips.forEach(clip => {
            clip.updateTimelineForAnimationType();
        })
    }

    /**
     * The asset of the sound attached to this frame, if one exists
     * @returns {Wick.Asset[]}
     */
    getLinkedAssets() {
        var linkedAssets = [];

        if (this.sound) {
            linkedAssets.push(this.sound);
        }

        return linkedAssets;
    }

    /**
     * Cut this frame in half using the parent timeline's playhead position.
     */
    cut() {
        // Can't cut a frame that doesn't beolong to a timeline + layer
        if (!this.parentTimeline) return;

        // Can't cut a frame with length 1
        if (this.length === 1) return;

        // Can't cut a frame that isn't under the playhead
        var playheadPosition = this.parentTimeline.playheadPosition;
        if (!this.inPosition(playheadPosition)) return;

        // Create right half (leftover) frame
        var rightHalf = this.copy();
        rightHalf.identifier = null;
        rightHalf.removeSound();
        rightHalf.removeAllTweens();
        rightHalf.start = playheadPosition = playheadPosition;

        // Cut this frame shorter
        this.end = playheadPosition - 1;

        // Add right frame
        this.parentLayer.addFrame(rightHalf);
    }

    /**
     * Extend this frame by one and push all frames right of this frame to the right.
     */
    extendAndPushOtherFrames() {
        this.parentLayer.getFramesInRange(this.end + 1, Infinity).forEach(frame => {
            frame.start += 1;
            frame.end += 1;
        });
        this.end += 1;
    }

    /**
     * Shrink this frame by one and pull all frames left of this frame to the left.
     */
    shrinkAndPullOtherFrames() {
        if (this.length === 1) return;

        this.parentLayer.getFramesInRange(this.end + 1, Infinity).forEach(frame => {
            frame.start -= 1;
            frame.end -= 1;
        });
        this.end -= 1;
    }

    /**
     * Import SVG data into this frame. SVGs containing mulitple paths will be split into multiple Wick Paths.
     * @param {string} svg - the SVG data to parse and import.
     */
    /*
    importSVG (svg) {
        this.view.importSVG(svg);
    }
    */
    /**
     * Get the position of this frame in relation to the parent timeline's playhead position.
     * @returns {number}
     */
    getRelativePlayheadPosition() {
        return this.parentTimeline.playheadPosition - this.start + 1;
    }

    /**
     * Find the first tween on this frame that exists behind the given playhead position.
     * @returns {Wick.Tween}
     */
    seekTweenBehind(playheadPosition) {
        var seekBackwardsPosition = playheadPosition;
        var seekBackwardsTween = null;
        while (seekBackwardsPosition > 0) {
            seekBackwardsTween = this.getTweenAtPosition(seekBackwardsPosition);
            seekBackwardsPosition--;
            if (seekBackwardsTween) break;
        }
        return seekBackwardsTween;
    }

    /**
     * Find the first tween on this frame that exists past the given playhead position.
     * @returns {Wick.Tween}
     */
    seekTweenInFront(playheadPosition) {
        var seekForwardsPosition = playheadPosition;
        var seekForwardsTween = null;
        while (seekForwardsPosition <= this.end) {
            seekForwardsTween = this.getTweenAtPosition(seekForwardsPosition);
            seekForwardsPosition++;
            if (seekForwardsTween) break;
        }
        return seekForwardsTween;
    }

    _onInactive() {
        super._onInactive();
        this._tickChildren();
    }

    _onActivated() {
        super._onActivated();
        this.playSound();
        this._tickChildren();
    }

    _onActive() {
        super._onActive();
        this._tickChildren();
    }

    _onDeactivated() {
        super._onDeactivated();
        this.stopSound();
        this._tickChildren();
    }

    _tickChildren() {
        this.clips.forEach(clip => {
            clip.tick();
        });
    }

    _attachChildClipReferences() {
        this.clips.forEach(clip => {
            if (clip.identifier) {
                this[clip.identifier] = clip;
                clip._attachChildClipReferences();
            }
        });
    }
}
