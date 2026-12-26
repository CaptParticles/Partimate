describe('Wick.Project.importFile with browser recordings', function() {
    it('SoundAsset accepts the MIME types MediaRecorder can produce', function() {
        var types = Wick.SoundAsset.getValidMIMETypes();
        expect(types.indexOf('audio/webm') !== -1).to.equal(true);
        expect(types.indexOf('audio/mp4') !== -1).to.equal(true);
        expect(types.indexOf('audio/wav') !== -1).to.equal(true);
        expect(types.indexOf('audio/ogg') !== -1).to.equal(true);
    });

    it('SoundAsset accepts the extensions of browser recordings', function() {
        var exts = Wick.SoundAsset.getValidExtensions();
        expect(exts.indexOf('.webm') !== -1).to.equal(true);
        expect(exts.indexOf('.m4a') !== -1).to.equal(true);
        expect(exts.indexOf('.wav') !== -1).to.equal(true);
    });

    it('Project.importFile treats a .webm recording with an audio MIME type as a SoundAsset', function() {
        var project = new Wick.Project();
        var result = null;
        var OriginalFileReader = window.FileReader;

        var sound = new Wick.SoundAsset({
            filename: 'Recording 1.webm',
            src: 'data:audio/webm;base64,' + btoa('fake-webm-audio-bytes'),
        });
        expect(sound.classname).to.equal('SoundAsset');
        expect(sound.MIMEType).to.equal('audio/webm');
        expect(sound.fileExtension).to.equal('webm');

        window.FileReader = function() {
            this.readAsDataURL = function() {
                this.result = 'data:audio/webm;base64,' + btoa('fake-webm-audio-bytes');
                this.onload && this.onload();
            };
        };
        try {
            Wick.SoundAsset.prototype.load = function(cb) { cb(); };
            project.importFile({ name: 'Recording 1.webm', type: 'audio/webm' }, function(asset) {
                result = asset;
            });
        } finally {
            window.FileReader = OriginalFileReader;
        }

        expect(result !== null && result !== undefined).to.equal(true);
        expect(result.classname).to.equal('SoundAsset');
        expect(result.MIMEType).to.equal('audio/webm');
        expect(result.fileExtension).to.equal('webm');
        expect(project.getAssets('Sound').length).to.equal(1);
    });

    it('Project.importFile classifies an uppercased extension (Recording 1.WEBM) as a SoundAsset', function() {
        var project = new Wick.Project();
        var result = null;
        var OriginalFileReader = window.FileReader;
        var OriginalLoad = Wick.SoundAsset.prototype.load;

        window.FileReader = function() {
            this.readAsDataURL = function() {
                this.result = 'data:audio/webm;base64,' + btoa('fake-webm-audio-bytes');
                this.onload && this.onload();
            };
        };
        try {
            Wick.SoundAsset.prototype.load = function(cb) { cb(); };
            project.importFile({ name: 'Recording 1.WEBM', type: '' }, function(asset) {
                result = asset;
            });
        } finally {
            window.FileReader = OriginalFileReader;
            Wick.SoundAsset.prototype.load = OriginalLoad;
        }

        expect(result !== null && result !== undefined).to.equal(true);
        expect(result.classname).to.equal('SoundAsset');
    });
});
