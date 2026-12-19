var toWav = require('audiobuffer-to-wav')

window.toWavFunc = toWav;

class AudioExport {
    static generateAudioFile = async (args) => {
        let {project, onProgress, soundInfo} = args;

        let audioArgs = {
            soundInfo: soundInfo,
            onProgress: onProgress,
        };

        return new Promise (resolve => {
            project.generateAudioTrack(audioArgs, audioBuffer => {
                if(!audioBuffer) {
                    // Nothing to mix (for example, a project with no sounds).
                    // Resolve with no audio so callers can skip the download;
                    // resolving with undefined used to produce a 9 byte file
                    // containing the literal text "undefined".
                    resolve(null);
                } else {
                    var wavBuffer = toWav(audioBuffer);
                    resolve(new Uint8Array(wavBuffer));
                }
            });
        });
    }
}

export default AudioExport;
