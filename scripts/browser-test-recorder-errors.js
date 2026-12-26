/*
 * Browser error-path test for Partimate's built-in microphone recorder.
 *
 * Serves the production build (`build/`) on localhost and drives Chrome with a fake
 * microphone to verify graceful handling of:
 *   - denied microphone permission (NotAllowedError) + retry after granting
 *   - no microphone (NotFoundError)
 *   - microphone busy (NotReadableError)
 *   - MediaRecorder missing / constructor failing -> WebAudio WAV compatibility mode
 *
 * Requires: `npm install --no-save puppeteer-core` (or an existing puppeteer-core) and Chrome.
 * Usage: node scripts/browser-test-recorder-errors.js
 */
const http = require('http');
const path = require('path');
const fs = require('fs');
const puppeteer = require('puppeteer-core');

const ROOT = path.resolve(__dirname, '..');
const BUILD = path.join(ROOT, 'build');
const PORT = 5593;
const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const OUT = path.join(ROOT, 'browser-test-output');
const MIME = {
  '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.ttf': 'font/ttf',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
  '.wasm': 'application/wasm', '.mjs': 'application/javascript', '.txt': 'text/plain', '.jpg': 'image/jpeg',
};

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let failures = 0;
function check(name, pass, detail) {
  if (!pass) failures++;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}

(async () => {
  if (!fs.existsSync(BUILD)) {
    console.error('No build/ directory. Run the production build first.');
    process.exit(1);
  }
  fs.mkdirSync(OUT, { recursive: true });

  const server = http.createServer((req, res) => {
    let urlPath = decodeURIComponent(req.url.split('?')[0]);
    if (urlPath === '/') urlPath = '/index.html';
    const filePath = path.join(BUILD, urlPath);
    if (!filePath.startsWith(BUILD) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404); res.end('not found'); return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    fs.createReadStream(filePath).pipe(res);
  }).listen(PORT);

  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: [
      '--no-sandbox',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--window-size=1400,900',
    ],
    defaultViewport: { width: 1400, height: 900 },
  });
  const page = await browser.newPage();
  const consoleErrors = [];
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  page.on('pageerror', (err) => consoleErrors.push('pageerror: ' + err.message));
  await page.goto(`http://localhost:${PORT}/index.html`, { waitUntil: 'networkidle2', timeout: 60000 });
  await sleep(4000);
  const welcome = await page.$('#welcome-modal-accept button');
  if (welcome) { await welcome.click(); await sleep(600); }

  const modalInfo = () => page.evaluate(() => {
    const el = document.querySelector('.audio-recorder');
    if (!el) return null;
    const statusEl = document.querySelector('.audio-recorder-status');
    return {
      state: el.getAttribute('data-state'),
      status: el.getAttribute('data-status'),
      text: el.innerText.replace(/\s+/g, ' ').trim(),
      okDisabled: document.querySelector('.audio-recorder-button-ok').disabled,
      recordDisabled: document.querySelector('.audio-recorder-record-button').disabled,
      role: statusEl ? statusEl.getAttribute('role') : null,
    };
  });

  // A. Permission denied (NotAllowedError) then retry after granting.
  await page.evaluate(() => {
    window.__origGUM = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async () => {
      const e = new Error('Permission denied'); e.name = 'NotAllowedError';
      throw e;
    };
  });
  await page.click('#button-asset-record');
  await sleep(400);
  await page.click('.audio-recorder-record-button');
  await sleep(600);
  let info = await modalInfo();
  check('permission denied shows error state', !!info && info.state === 'error' && info.status === 'permission-denied', JSON.stringify(info && { state: info.state, status: info.status }));
  check('permission denied has friendly message', !!info && /Microphone access was denied/i.test(info.text), info && info.text.slice(0, 160));
  check('permission denied allows retry (record button enabled)', !!info && info.recordDisabled === false);
  check('permission denied keeps OK disabled', !!info && info.okDisabled === true);
  check('permission denied status is an alert', !!info && info.role === 'alert', info && info.role);
  await page.screenshot({ path: path.join(OUT, '07-permission-denied.png') });

  await page.evaluate(() => { navigator.mediaDevices.getUserMedia = window.__origGUM; });
  await page.click('.audio-recorder-record-button');
  await sleep(1500);
  info = await modalInfo();
  check('retry after permission denial starts recording', !!info && info.state === 'recording', JSON.stringify(info && { state: info.state, status: info.status }));
  await page.click('.audio-recorder-close-button');
  await sleep(500);

  // B. No microphone (NotFoundError).
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const e = new Error('Requested device not found'); e.name = 'NotFoundError';
      throw e;
    };
  });
  await page.click('#button-asset-record');
  await sleep(400);
  await page.click('.audio-recorder-record-button');
  await sleep(600);
  info = await modalInfo();
  check('no microphone shows no-device state', !!info && info.state === 'error' && info.status === 'no-device', JSON.stringify(info && { state: info.state, status: info.status }));
  check('no microphone has friendly message', !!info && /No microphone was found/i.test(info.text), info && info.text.slice(0, 160));
  await page.screenshot({ path: path.join(OUT, '08-no-microphone.png') });
  await page.click('.audio-recorder-close-button');
  await sleep(400);

  // C. Microphone busy (NotReadableError).
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const e = new Error('Could not start audio source'); e.name = 'NotReadableError';
      throw e;
    };
  });
  await page.click('#button-asset-record');
  await sleep(400);
  await page.click('.audio-recorder-record-button');
  await sleep(600);
  info = await modalInfo();
  check('busy microphone shows device-busy state', !!info && info.state === 'error' && info.status === 'device-busy', JSON.stringify(info && { state: info.state, status: info.status }));
  check('busy microphone has friendly message', !!info && /in use by another application/i.test(info.text), info && info.text.slice(0, 160));
  await page.click('.audio-recorder-close-button');
  await sleep(400);

  const assertWavFallback = async (label) => {
    await page.click('#button-asset-record');
    await sleep(400);
    await page.click('.audio-recorder-record-button');
    await sleep(1500);
    const stateInfo = await modalInfo();
    check(`${label}: records in WebAudio WAV compatibility mode`, !!stateInfo && stateInfo.state === 'recording', JSON.stringify(stateInfo && { state: stateInfo.state, status: stateInfo.status }));
    check(`${label}: shows compatibility hint`, !!stateInfo && /Compatibility mode: recording as WAV/i.test(stateInfo.text), stateInfo && stateInfo.text.slice(0, 180));
    await page.click('.audio-recorder-record-button');
    await sleep(200);
    await page.click('.audio-recorder-button-ok');
    await sleep(2500);
    const sounds = await page.evaluate(() => window.project.getAssets('Sound').map(a => ({ name: a.name, mime: a.MIMEType, ext: a.fileExtension })));
    const last = sounds[sounds.length - 1];
    check(`${label}: imports a WAV recording named Recording N.wav`, !!last && last.mime === 'audio/wav' && /^Recording \d+\.wav$/.test(last.name), JSON.stringify(sounds));
    const playResult = await page.evaluate(async () => {
      const audio = document.querySelector('.inspector-sound-preview-container audio, .audio-player-container audio');
      if (!audio) return 'no-audio';
      try {
        audio.muted = true;
        await audio.play();
        await new Promise(r => setTimeout(r, 700));
        const t = audio.currentTime;
        audio.pause();
        return t > 0 ? 'played:' + t.toFixed(2) : 'not-advanced';
      } catch (e) { return 'error:' + e.message; }
    });
    check(`${label}: WAV recording plays back`, String(playResult).startsWith('played:'), String(playResult));
  };

  // D. MediaRecorder missing entirely.
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = window.__origGUM;
    window.__savedMR = window.MediaRecorder;
    window.MediaRecorder = undefined;
  });
  await assertWavFallback('missing MediaRecorder');
  await page.evaluate(() => { window.MediaRecorder = window.__savedMR; });

  // E. MediaRecorder present but unable to construct/start.
  await page.evaluate(() => {
    window.MediaRecorder = function () { throw new Error('constructor blocked'); };
    window.MediaRecorder.isTypeSupported = () => false;
  });
  await assertWavFallback('failing MediaRecorder');
  await page.evaluate(() => { window.MediaRecorder = window.__savedMR; });

  const realErrors = consoleErrors.filter(e => !/Failed to load resource|favicon/.test(e));
  check('no unexpected console errors', realErrors.length === 0, realErrors.slice(0, 4).join(' | '));

  await browser.close();
  server.close();
  console.log(failures === 0 ? '\nAll error-path checks passed' : `\n${failures} check(s) failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => { console.error(err); process.exit(1); });
