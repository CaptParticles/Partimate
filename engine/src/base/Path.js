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
 * Represents a Wick Path.
 */
Wick.Path = class extends Wick.Base {
    /**
     * Create a Wick Path.
     * @param {array} json - Path data exported from paper.js using exportJSON({asString:false}).
     * @param {Paper.Path} path - A Paper.js Path object to use as this Path's svg data. Optional if json was not passed in.
     */
    constructor(args) {
        if (!args) args = {};
        super(args);

        this._fontStyle = 'normal';
        this._fontWeight = 400;
        this._isPlaceholder = args.isPlaceholder;
        this._originalStyle = null;
        this._pivot = args.pivot || null;

        // Line Boil settings (see Wick.Boiling). Boiling is a manual operation (Wick.Path.boil) that
        // bakes the deformed geometry into this path's json, so rendering never changes geometry.
        this._boilSettings = Wick.Boiling.normalizedSettings(args.boilSettings);
        this._boiled = !!args.boiled;
        this._boilVariation = isFinite(args.boilVariation) ? args.boilVariation : Wick.Boiling.DEFAULT_VARIATION;
        this._boilSource = args.boilSource ? Wick.Boiling._cloneJSON(args.boilSource) : null;

        if(args.path) {
            this.json = args.path.exportJSON({asString:false});
        } else if(args.json) {
            this.json = args.json;
        } else {
            this.json = new paper.Path({ insert: false }).exportJSON({ asString: false });
        }

        this.needReimport = true;
    }

    /**
     * Create a path containing an image from an ImageAsset.
     * @param {Wick.ImageAsset} asset - The asset from which the image src will be loaded from
     * @param {Function} callback - A function that will be called when the image is done loading.
     */
    static createImagePath(asset, callback) {
        var img = new Image();
        img.src = asset.src;
        img.onload = () => {
            var raster = new paper.Raster(img);
            raster.remove();
            var path = new Wick.Path({
                json: Wick.View.Path.exportJSON(raster),
                project: asset.project,
            });
            callback(path);
        }
    }

    /**
     * Create a path (synchronously) containing an image from an ImageAsset.
     * @param {Wick.ImageAsset} asset - The asset from which the image src will be loaded from
     */
    static createImagePathSync(asset) {
        var raster = new paper.Raster(asset.src);
        raster.remove();
        var path = new Wick.Path({
            json: Wick.View.Path.exportJSON(raster),
            project: asset.project,
        });
        return path;
    }

    get classname() {
        return 'Path';
    }

    /**
     * Optional local pivot used by the transform widget.
     * Stored separately from path JSON so it survives deselection and reload.
     */
    get pivot() {
        return this._pivot ? this._pivot.slice() : null;
    }

    set pivot(value) {
        if (Array.isArray(value) && value.length >= 2 && Number.isFinite(Number(value[0])) && Number.isFinite(Number(value[1]))) {
            this._pivot = [Number(value[0]), Number(value[1])];
        } else if (value && typeof value === 'object' && Number.isFinite(Number(value.x)) && Number.isFinite(Number(value.y))) {
            this._pivot = [Number(value.x), Number(value.y)];
        } else {
            this._pivot = null;
        }
    }

    _serialize(args) {
        var data = super._serialize(args);

        data.json = this.json;
        delete data.json[1].data;
        if (typeof data.json[0] !== "string") {
            // This is a gradient-colored path
            delete data.json[1][1].data;
        }

        // optimization: replace dataurls with asset uuids
        if (data.json[0] === 'Raster' && data.json[1].source.startsWith('data:')) {
            if (!this.project) {
                console.warn('Could not replace raster image source with asset UUID, path does not belong to a project.');
            } else {
                this.project.getAssets('Image').forEach(imageAsset => {
                    if (imageAsset.src === data.json[1].source) {
                        data.json[1].source = 'asset:' + imageAsset.uuid;
                    }
                })
            }
        }

        data.fontStyle = this._fontStyle;
        data.fontWeight = this._fontWeight;
        data.isPlaceholder = this._isPlaceholder;
        data.pivot = this._pivot;
        // The boil is already baked into data.json, only its settings need to be saved with it.
        data.boilSettings = Wick.Boiling.normalizedSettings(this._boilSettings);
        data.boiled = !!this._boiled;
        data.boilVariation = this.boilVariation;
        // The drawing the boil was made from, so a reopened project can still be boiled again from
        // it. Only stored while a boil is baked in: an unboiled path is its own drawing.
        data.boilSource = (this._boiled && this._boilSource) ? this._boilSource : null;

        return data;
    }

    _deserialize(data) {
        super._deserialize(data);
        this.json = data.json;
        this._fontStyle = data.fontStyle || 'normal';
        this._fontWeight = data.fontWeight || 400;
        this._isPlaceholder = data.isPlaceholder;
        this._pivot = data.pivot || null;
        this._boilSettings = Wick.Boiling.normalizedSettings(data.boilSettings);
        this._boiled = !!data.boiled;
        this._boilVariation = isFinite(data.boilVariation) ? data.boilVariation : Wick.Boiling.DEFAULT_VARIATION;
        this._boilSource = data.boilSource ? Wick.Boiling._cloneJSON(data.boilSource) : null;
        this.needReimport = true;
    }

    /**
     * Called once a path that was loaded from a project is in place.
     *
     * A loaded path shows the geometry that is saved in the project (see Wick.Path.json), which is
     * the drawing its boil started from, so the view remembers it right away.
     */
    onLoaded () {
        if (this.isBoiled && this.boilAmount > 0) Wick.Boiling.restoreView(this);
    }

    /**
     * Determines if this Path is visible in the project.
     */
    get onScreen() {
        return this.parent.onScreen;
    }

    /**
     * The type of path that this path is. Can be 'path', 'text', or 'image'
     * @returns {string}
     */
    get pathType() {
        if (this.view.item instanceof paper.TextItem) {
            return 'text';
        } else if (this.view.item instanceof paper.Raster) {
            return 'image';
        } else {
            return 'path';
        }
    }

    /**
     * Path data exported from paper.js using exportJSON({asString:false}).
     * @type {object}
     */
    get json() {
        return this._json;
    }

    set json(json) {
        this._json = json;
        this.needReimport = true;
        this.view.render();
    }

    /**
     * Replace the source geometry and show it in the view right away.
     *
     * Unlike setting `json` this does not wait for the next render, so the view never draws geometry
     * that belongs to a different state of the path (this is what the Line Boil uses, see
     * Wick.Path.boil).
     * @param {object} json - The new source json.
     * @param {paper.Item|null} item - An item that already has been drawn from the new geometry (its
     * points are moved onto the item the view imports, so the drawing does not jump on screen).
     * @param {object|null} originalJSON - The geometry this one was derived from (i.e. before the
     * Line Boil was applied). It is remembered by the view so tools can save edits to the item on
     * screen without ever picking up the boil.
     * @param {object|null} pose - The pose the given geometry was boiled at (remembered with it).
     */
    setJSONPreservingView (json, item, originalJSON, pose) {
        this._json = Wick.Boiling._cloneJSON(json);
        this.needReimport = true;

        var view = this.view;
        var existing = view._item;
        var isPath = existing && existing.className === 'Path' && item && item.className === 'Path';

        view.render();

        // The imported item holds the exact values, moving the on screen points avoids a jump for
        // items that are shown anyway (the canvas and the selection widget both draw them).
        if (isPath && view._item && view._item !== existing && item.segments.length === view._item.segments.length) {
            view._item.segments.forEach((segment, i) => segment.point.set(item.segments[i].point));
        }

        if (view._item && view._item.data) {
            view._item.data.wickBoilSource = originalJSON || null;
            view._item.data.wickBoilSourcePose = originalJSON ? (pose || null) : null;
        }
    }

    /**
     * Line Boil settings for this path.
     * { enabled: boolean, amount: 0-10, smoothing: 0-100 }
     * The boil only moves the points of vector geometry (paths and compound paths), it has no
     * effect on rasters, text or shapes.
     * @type {object}
     */
    get boilSettings() {
        return Wick.Boiling.normalizedSettings(this._boilSettings);
    }

    set boilSettings(boilSettings) {
        var settings = Wick.Boiling.normalizedSettings(boilSettings);
        this._boilSettings = settings;
    }

    /**
     * Persist a single boil setting, keeping the other two as they were.
     * @param {string} key - enabled, amount or smoothing
     * @param {*} value
     */
    _writeBoilSetting (key, value) {
        var settings = Wick.Boiling.normalizedSettings(this._boilSettings);
        settings[key] = value;
        this._boilSettings = Wick.Boiling.normalizedSettings(settings);
    }

    /**
     * Enable or disable the Line Boil on this path without touching amount/smoothing.
     * @type {boolean}
     */
    get boiled() {
        return this.boilSettings.enabled;
    }

    set boiled(boiled) {
        this._writeBoilSetting('enabled', !!boiled);
    }

    /**
     * Amount of Line Boil (how far the vector points may move).
     * @type {number}
     */
    get boilAmount() {
        return this.boilSettings.amount;
    }

    set boilAmount(amount) {
        this._writeBoilSetting('amount', amount);
    }

    /**
     * Smoothing of Line Boil. Lower values give more interesting / irregular results.
     * @type {number}
     */
    get boilSmoothing() {
        return this.boilSettings.smoothing;
    }

    set boilSmoothing(smoothing) {
        this._writeBoilSetting('smoothing', smoothing);
    }

    /**
     * A stable number derived from this path's UUID which offsets its boil in time.
     * @type {number}
     */
    get boilSeed() {        if (this._boilSeedUUID !== this._uuid) {
            var uuid = String(this._uuid || '');
            var seed = 0;
            for (var i = 0; i < uuid.length; i++) {
                seed = (Math.imul(seed, 31) + uuid.charCodeAt(i)) | 0;
            }
            this._boilSeed = Math.abs(seed) % 997;
            this._boilSeedUUID = this._uuid;
        }
        return this._boilSeed;
    }

    /**
     * Which variation of the Line Boil is baked into this path.
     *
     * Every press of "Boil!" draws the path a little differently. The variation number decides
     * which drawing is made, so it is stored on the path together with the geometry: saving,
     * reopening and undo/redo all restore the exact variation that was baked.
     * @type {number}
     */
    get boilVariation() {
        if (!isFinite(this._boilVariation)) return Wick.Boiling.DEFAULT_VARIATION;
        return Math.abs(Math.round(this._boilVariation)) % Wick.Boiling.VARIATIONS;
    }

    set boilVariation(variation) {
        if (!isFinite(variation)) variation = Wick.Boiling.DEFAULT_VARIATION;
        this._boilVariation = ((Math.round(variation) % Wick.Boiling.VARIATIONS) + Wick.Boiling.VARIATIONS) % Wick.Boiling.VARIATIONS;
    }

    /**
     * The drawing this path's boil was made from (the geometry before any boil).
     *
     * The boil is baked into `json`, so `json` is the boiled drawing once a path has been boiled.
     * Keeping the un-boiled drawing here is what makes repeated boiling safe: every "Boil!" click is
     * calculated from these points, never from the previous boil, so the distortion can never
     * accumulate no matter how many times the button is pressed.
     *
     * It is saved with the path, so a reopened project can still be boiled again from the drawing,
     * and it is restored by undo/redo together with the variation.
     * @type {object|null}
     */
    get boilSource() {
        return this._boilSource || null;
    }

    set boilSource(source) {
        this._boilSource = source ? Wick.Boiling._cloneJSON(source) : null;
    }

    /**
     * The geometry a boil of this path must start from: the drawing, never a previous boil.
     * @type {object}
     */
    get boilSourceJSON() {
        var source = this._boilSource;
        if (source && Wick.Boiling.isDeformableJSON(source)) return source;
        return this.json;
    }

    /**
     * Is the Line Boil baked into this path's geometry?
     * Line Boiling is a manual, one time operation: it is never applied by selecting a path or by
     * rendering the canvas, only by Wick.Path.boil().
     * @type {boolean}
     */
    get isBoiled() {
        return !!this._boiled;
    }

    /**
     * Apply the Line Boil to this path.
     *
     * This is the only place where a boil is applied. The boiled geometry is calculated from the
     * path's original geometry (never from a previous boil), so boiling a path again re-derives the
     * result instead of stacking offsets on top of each other, and boiling a path that is already
     * boiled simply replaces its boil.
     * @param {string} [actionName] - Name of the undo step that contains this boil.
     * @returns {Wick.Path[]} The paths that were boiled.
     */
    boil(actionName) {
        return Wick.Path.boil(this, actionName);
    }

    /**
     * Apply the Line Boil to one or more paths as a single undoable action.
     *
     * The result is ordinary path geometry: it is saved with the project, can be selected, edited and
     * exported like any other drawing, and is restored by undo.
     *
     * Boiling several drawings at once (i.e. the drawings of several timeline frames) is what turns
     * a one time distortion into an animated line boil: every drawing is baked at its own pose, so
     * frame 1, 2, 3, ... each get a different, subtly related variation. See Wick.Boiling.poseForFrame.
     * @param {Wick.Path[]|Wick.Path} paths
     * @param {string} [actionName]
     * @returns {Wick.Path[]} The paths that were boiled.
     */
    static boil(paths, actionName) {
        if (!Array.isArray(paths)) paths = [paths];
        paths = paths.filter(path => path && path instanceof Wick.Path);

        if (paths.length === 0) return [];

        var project = paths[0].project;
        if (!project) return [];

        var changed = [];
        paths.forEach(path => {
            if (!path.isBoilable) return;
            if (path.project !== project) return;

            // Every intentional boil is a new drawing of the shape: the next variation is never the
            // one that is already on screen, so pressing "Boil!" repeatedly keeps producing fresh
            // results instead of re-deriving the same distortion.
            var variation = Wick.Boiling.nextVariation(path);

            // The first boil remembers the drawing. Every later boil starts from that same drawing,
            // so repeated clicks replace the boil instead of stacking on top of it.
            if (!Wick.Boiling.isDeformableJSON(path.boilSource)) {
                path.boilSource = path.json;
            }

            var pose = Wick.Boiling.poseForFrame(project, path.parentFrame, variation);
            var json = Wick.Boiling.boiledJSON(path, pose, variation);

            var previousVariation = path.boilVariation;
            path.boilVariation = variation;
            var applied = Wick.Boiling.applyBoiledJSON(path, json, path.boilSource);
            if (!applied) path.boilVariation = previousVariation;

            path._boiled = applied && path.boilAmount > 0;
            changed.push(path);
        });

        if (changed.length === 0) return [];

        changed.forEach(path => {
            path._boilSettings = Wick.Boiling.normalizedSettings(Object.assign({}, path.boilSettings, { enabled: path._boiled }));
        });

        if (actionName !== false) {
            project.history.pushState(
                Wick.History.StateType.ONLY_VISIBLE_OBJECTS,
                actionName || 'Line Boil'
            );
        }

        return changed;
    }

    /**
     * The paper.js json that should be used to draw this path.
     * This is the path's own geometry (the boil is baked in when it is applied), so the drawing never
     * changes on its own.
     * @returns {object}
     */
    get viewJSON() {
        return this.json;
    }

    /**
     * The bounding box of the path.
     * @type {object}
     */
    get bounds() {
        var paperBounds = this.view.item.bounds;
        return {
            top: paperBounds.top,
            bottom: paperBounds.bottom,
            left: paperBounds.left,
            right: paperBounds.right,
            width: paperBounds.width,
            height: paperBounds.height,
        };
    }

    /**
     * The position of the path.
     * @type {number}
     */
    get x() {
        return this.view.item.position.x;
    }

    set x(x) {
        this.view.item.position.x = x;
        this.updateJSON();
    }

    /**
     * The position of the path.
     * @type {number}
     */
    get y() {
        return this.view.item.position.y;
    }

    set y(y) {
        this.view.item.position.y = y;
        this.updateJSON();
    }

    /**
     * The fill color of the path.
     * @type {paper.Color}
     */
    get fillColor() {
        return this.view.item.fillColor || new paper.Color();
    }

    set fillColor(fillColor) {
        this.view.item.fillColor = fillColor;
        this.updateJSON();
    }

    /**
     * The stroke color of the path.
     * @type {paper.Color}
     */
    get strokeColor() {
        return this.view.item.strokeColor || new paper.Color();
    }

    set strokeColor(strokeColor) {
        this.view.item.strokeColor = strokeColor;
        this.updateJSON();
    }

    /**
     * The stroke width of the path.
     * @type {number}
     */
    get strokeWidth() {
        return this.view.item.strokeWidth;
    }

    set strokeWidth(strokeWidth) {
        this.view.item.strokeWidth = strokeWidth;
        this.updateJSON();
    }

    /**
     * The opacity of the path.
     * @type {number}
     */
    get opacity() {
        if (this.view.item.opacity === undefined || this.view.item.opacity === null) {
            return 1.0;
        }
        return this.view.item.opacity;
    }

    set opacity(opacity) {
        this.view.item.opacity = opacity;
        this.updateJSON();
    }

    /**
     * The font family of the path.
     * @type {string}
     */
    get fontFamily() {
        return this.view.item.fontFamily
    }

    set fontFamily(fontFamily) {
        this.view.item.fontFamily = fontFamily;
        this.fontWeight = 400;
        this.fontStyle = 'normal';
        this.updateJSON();
    }

    /**
     * The font size of the path.
     * @type {number}
     */
    get fontSize() {
        return this.view.item.fontSize;
    }

    set fontSize(fontSize) {
        this.view.item.fontSize = fontSize;
        this.view.item.leading = fontSize * 1.2;
        this.updateJSON();
    }

    /**
     * The font weight of the path.
     * @type {number}
     */
    get fontWeight() {
        return this._fontWeight;
    }

    set fontWeight(fontWeight) {
        if (typeof fontWeight === 'string') {
            console.error('fontWeight must be a number.');
            return;
        }
        this._fontWeight = fontWeight
        this.updateJSON();
    }

    /**
     * The font style of the path ('italic' or 'oblique').
     * @type {string}
     */
    get fontStyle() {
        return this._fontStyle;
    }

    set fontStyle(fontStyle) {
        this._fontStyle = fontStyle;
        this.updateJSON();
    }

    /**
     * The original style of the path (used to recover the path's style if it was changed by a custom onion skin style)
     * @type {object}
     */
    get originalStyle () {
        return this._originalStyle;
    }

    set originalStyle (originalStyle) {
        this._originalStyle = originalStyle;
    }

    /**
     * The content of the text.
     * @type {string}
     */
    get textContent() {
        return this.view.item.content;
    }

    set textContent(textContent) {
        this.view.item.content = textContent;
    }

    /**
     * Update the JSON of the path based on the path on the view.
     *
     * This is how the tools (pencil, shapes, text, transforms, ...) save their edits. If the Line
     * Boil is on, the view holds boiled geometry, so only the edit itself is written to the source
     * json and the boil stays out of the data (see Wick.Boiling.mergeViewIntoSource).
     */
    updateJSON() {
        if (!this.view._item) {
            this.needReimport = true;
            return;
        }
        var merged = Wick.Boiling.mergeViewIntoSource(this.view._item, this.boilSourceJSON);
        this.json = merged;

        // A tool edit replaces the drawing a boil is made from, so the next "Boil!" is calculated
        // from the edited artwork instead of resurrecting the pre-edit shape. Without a boil there is
        // nothing to keep: the path's own json is the drawing.
        if (this._boiled) {
            this.boilSource = merged;
        } else {
            this._boilSource = null;
        }
    }

    /**
     * API function to change the textContent of dynamic text paths.
     */
    setText(newTextContent) {
        this.textContent = newTextContent;
    }

    /**
     * Check if this path is a dynamic text object.
     * @type {boolean}
     */
    get isDynamicText() {
        return this.pathType === 'text' &&
            this.identifier !== null;
    }

    /**
     * The image asset that this path uses, if this path is a Raster path.
     * @returns {Wick.Asset[]}
     */
    //should this also return the SVGAsset if the path is loaded from an SVGAsset
    getLinkedAssets() {
        var linkedAssets = [];

        var data = this.serialize(); // just need the asset uuid...
        if (data.json[0] === 'Raster') {
            var uuid = data.json[1].source.split(':')[1];
            linkedAssets.push(this.project.getAssetByUUID(uuid));
        }

        return linkedAssets;
    }

    /**
     * Removes this path from its parent frame.
     */
    remove() {
        this.parentFrame.removePath(this);
    }

    /**
     * Creates a new path using boolean unite on multiple paths. The resulting path will use the fillColor, strokeWidth, and strokeColor of the first path in the array.
     * @param {Wick.Path[]} paths - an array containing the paths to process.
     * @returns {Wick.Path} The path resulting from the boolean unite.
     */
    static unite(paths) {
        return Wick.Path.booleanOp(paths, 'unite');
    }

    /**
     * Creates a new path using boolean subtration on multiple paths. The resulting path will use the fillColor, strokeWidth, and strokeColor of the first path in the array.
     * @param {Wick.Path[]} paths - an array containing the paths to process.
     * @returns {Wick.Path} The path resulting from the boolean subtraction.
     */
    static subtract(paths) {
        return Wick.Path.booleanOp(paths, 'subtract');
    }

    /**
     * Creates a new path using boolean intersection on multiple paths. The resulting path will use the fillColor, strokeWidth, and strokeColor of the first path in the array.
     * @param {Wick.Path[]} paths - an array containing the paths to process.
     * @returns {Wick.Path} The path resulting from the boolean intersection.
     */
    static intersect(paths) {
        return Wick.Path.booleanOp(paths, 'intersect');
    }

    /**
     * Perform a paper.js boolean operation on a list of paths.
     * @param {Wick.Path[]} paths - a list of paths to perform the boolean operation on.
     * @param {string} booleanOpName - the name of the boolean operation to perform. Currently supports "unite", "subtract", and "intersect"
     */
    static booleanOp(paths, booleanOpName) {
        if (!booleanOpName) {
            console.error('Wick.Path.booleanOp: booleanOpName is required');
        }
        if (booleanOpName !== 'unite' && booleanOpName !== 'subtract' && booleanOpName !== 'intersect') {
            console.error('Wick.Path.booleanOp: unsupported booleanOpName: ' + booleanOpName);
        }

        if (!paths || paths.length === 0) {
            console.error('Wick.Path.booleanOp: a non-empty list of paths is required');
        }

        // Single path? Nothing to do.
        if (paths.length === 1) {
            return paths[0];
        }

        // Get paper.js path objects
        paths = paths.map(path => {
            return path.view.item;
        });

        var result = paths[0].clone({ insert: false });
        paths.forEach(path => {
            if (path === paths[0]) return;

            result = result[booleanOpName](path);
            result.remove();
        });

        var resultWickPath = new Wick.Path({
            json: result.exportJSON({ asString: false }),
        });
        return resultWickPath;
    }

    /**
     * Converts a stroke into fill. Only works with paths that have a strokeWidth and strokeColor, and have no fillColor. Does nothing otherwise.
     * @returns {Wick.Path} A flattened version of this path. Can be null if the path cannot be flattened.
     */
    flatten() {
        if (this.fillColor || !this.strokeColor || !this.strokeWidth) {
            return null;
        }

        if (!(this instanceof paper.Path)) {
            return null;
        }

        var flatPath = new Wick.Path({
            json: this.view.item.flatten().exportJSON({ asString: false }),
        });

        flatPath.fillColor = this.strokeColor;

        return flatPath;
    }

    /**
     * Is this path used as a placeholder for preventing empty clips?
     * @type {bool}
     */
    set isPlaceholder (isPlaceholder) {
        this._isPlaceholder = isPlaceholder;
    }

    get isPlaceholder () {
        return this._isPlaceholder;
    }

    /**
     * Can the Line Boil move the points of this path?
     * @type {boolean}
     */
    get isBoilable () {
        return Wick.Boiling.isDeformableJSON(this.json);
    }
}
