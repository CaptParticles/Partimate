/*
 * Browser smoke test for Partimate's built-in microphone recorder.
 *
 * Serves the production build (`build/`) on localhost (a secure context, required for
 * getUserMedia), launches Chrome with a fake capture device (Chrome's fake audio
 * stream means MediaRecorder records REAL audio frames without physical hardware),
 * and walks through the recorder UI: open, record, pause, resume, OK/import, preview,
 * a second recording, cancel, and microphone stream cleanup.
 *
 * The build under test must have the recorder enabled (test deployments enable it
 * automatically; for a local build use PUBLIC_URL=/Partimate/test/ or
 * REACT_APP_ENABLE_AUDIO_RECORDER=true).
 *
 * Requires: `npm install --no-save puppeteer-core` (or an existing puppeteer-core) and Chrome
 * (override the Chrome location with CHROME_PATH).
 * Usage: node scripts/browser-test-recorder.js
 */
const http = require('http');
const path = require('path');
const fs = require('fs');
const puppeteer = require('puppeteer-core');

const ROOT = path.resolve(__dirname, '..');
const BUILD = path.join(ROOT, 'build');
const PORT = 5590;
const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const OUT = path.join(ROOT, 'browser-test-output');

const MIME = {
  '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.ttf': 'font/ttf',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
  '.wasm': 'application/wasm', '.mjs': 'application/javascript', '.txt': 'text/plain', '.wickobj': 'application/json',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.pdf': 'application/pdf', '.map': 'application/json',
};

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let urlPath = decodeURIComponent(req.url.split('?')[0]);
      if (urlPath === '/') urlPath = '/index.html';
      const filePath = path.join(BUILD, urlPath);
      if (!filePath.startsWith(BUILD) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404); res.end('not found'); return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(PORT, '127.0.0.1', () => resolve(server));
  });
}

const results = [];
function check(name, pass, detail) {
  results.push({ name, pass, detail: detail || '' });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function main() {
  if (!fs.existsSync(BUILD)) {
    console.error('No build/ directory. Run the production build first.');
    process.exit(1);
  }
  fs.mkdirSync(OUT, { recursive: true });
  const server = await serve();
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'new',
    args: [
      '--no-sandbox',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--autoplay-policy=no-user-gesture-required',
      '--enable-features=SharedArrayBuffer',
      '--window-size=1400,900',
    ],
    defaultViewport: { width: 1400, height: 900 },
  });
  const page = await browser.newPage();
  const consoleErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push('pageerror: ' + err.message));

  await page.goto(`http://localhost:${PORT}/index.html`, { waitUntil: 'networkidle2', timeout: 60000 });
  await sleep(3000);

  // Dismiss the welcome modal if it opens (it traps clicks while open). It has no close
  // button — "Try it" accepts it.
  const welcomeBtn = await page.$('#welcome-modal-accept button, #welcome-modal-mobile-accept button');
  if (welcomeBtn) {
    await welcomeBtn.click();
    await sleep(800);
  }
  const stillOpen = await page.evaluate(() => document.querySelectorAll('.ReactModal__Content').length);
  check('welcome modal dismissed', stillOpen === 0, 'open modals: ' + stillOpen);

  // Make sure the smoke test uses a known microphone API + track stop instrumentation.
  await page.evaluate(() => {
    window.__trackStops = 0;
    window.__streams = 0;
    const origGUM = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await origGUM(constraints);
      window.__streams++;
      stream.getTracks().forEach(t => {
        const origStop = t.stop.bind(t);
        t.stop = () => { if (!t.__stopped) { t.__stopped = true; window.__trackStops++; } origStop(); };
      });
      return stream;
    };
  });

  // 1. Microphone button exists in Asset Library.
  const micButton = await page.$('#button-asset-record');
  check('Asset Library has microphone button #button-asset-record', !!micButton);
  if (micButton) {
    await page.screenshot({ path: path.join(OUT, '01-editor-asset-library.png') });
    await micButton.click();
    await sleep(600);
  }

  // 2. Modal opens in idle state.
  const stateInfo = async () => page.evaluate(() => {
    const el = document.querySelector('.audio-recorder');
    if (!el) return null;
    const timer = el.querySelector('.audio-recorder-timer');
    const status = el.querySelector('.audio-recorder-status-text');
    const recordBtn = el.querySelector('.audio-recorder-record-button');
    const okBtn = el.querySelector('.audio-recorder-button-ok');
    const cancelBtn = el.querySelector('.audio-recorder-button-cancel');
    return {
      state: el.getAttribute('data-state'),
      status: el.getAttribute('data-status'),
      timer: timer ? timer.textContent : null,
      statusText: status ? status.textContent : null,
      recordDisabled: recordBtn ? recordBtn.disabled : null,
      okDisabled: okBtn ? okBtn.disabled : null,
      cancelText: cancelBtn ? cancelBtn.textContent : null,
      title: (document.querySelector('.audio-recorder-title') || {}).textContent || null,
    };
  });

  let s = await stateInfo();
  check('recorder modal opens in idle state', !!s && s.state === 'idle', JSON.stringify(s));
  check('idle timer shows 00:00', !!s && s.timer === '00:00');
  check('idle shows ready-to-record status', !!s && /ready to record/i.test(s.statusText || ''));
  check('OK is disabled in idle state', !!s && s.okDisabled === true);
  await page.screenshot({ path: path.join(OUT, '02-recorder-idle.png') });

  // 3. Start recording.
  await page.click('.audio-recorder-record-button');
  await sleep(1500);
  s = await stateInfo();
  check('recording state active after pressing record', !!s && s.state === 'recording', JSON.stringify(s));
  check('timer advances during recording', !!s && s.timer !== '00:00', s && s.timer);
  check('status says Recording', !!s && /recording/i.test(s.statusText || ''), s && s.statusText);
  check('big record button shows pause control while recording', await page.evaluate(() => {
    const b = document.querySelector('.audio-recorder-record-button');
    return b.className.includes('audio-recorder-record-recording') && b.getAttribute('aria-label') === 'Pause recording';
  }));
  check('OK is enabled while recording (stops and saves)', !!s && s.okDisabled === false);
  await page.screenshot({ path: path.join(OUT, '03-recorder-recording.png') });

  // 4. Pause by pressing the circular button.
  await page.click('.audio-recorder-record-button');
  await sleep(300);
  s = await stateInfo();
  const pausedTimer = s.timer;
  check('paused state active after pressing pause', !!s && s.state === 'paused', JSON.stringify(s));
  check('status says Paused', !!s && /paused/i.test(s.statusText || ''), s && s.statusText);
  check('OK becomes enabled when paused with audio', !!s && s.okDisabled === false);
  check('cancel button reads DISCARD when audio exists', !!s && s.cancelText === 'DISCARD', s && s.cancelText);
  await page.screenshot({ path: path.join(OUT, '04-recorder-paused.png') });
  await sleep(1300);
  s = await stateInfo();
  check('timer is frozen while paused', !!s && s.timer === pausedTimer, `${pausedTimer} -> ${s && s.timer}`);

  // 5. Record is replaced by resume control while paused.
  check('record button becomes resume while paused', await page.evaluate(() => {
    const b = document.querySelector('.audio-recorder-record-button');
    return !!b && b.getAttribute('aria-label') === 'Resume recording' && b.className.includes('audio-recorder-record-paused');
  }));

  // 6. Resume and record a second segment.
  await page.click('.audio-recorder-record-button');
  await sleep(1300);
  s = await stateInfo();
  check('resumed back to recording state', !!s && s.state === 'recording', JSON.stringify(s));
  check('timer continued from the paused value', !!s && s.timer > pausedTimer, `${pausedTimer} -> ${s && s.timer}`);

  // 7. Press OK while still recording: stops mic, finalizes, imports into Asset Library.
  await page.click('.audio-recorder-button-ok');
  await sleep(2500);
  s = await stateInfo();
  check('modal closed after OK + import', s === null, JSON.stringify(s));
  const assetsAfter1 = await page.evaluate(() => {
    const proj = window.project || (window.wickEditor && window.wickEditor.project);
    if (!proj) return null;
    return proj.getAssets('Sound').map(a => ({ name: a.name, filename: a.filename, mime: a.MIMEType, ext: a.fileExtension, srcStart: (a.src || '').slice(0, 40), srcLen: (a.src || '').length }));
  });
  check('one recording imported as SoundAsset', !!assetsAfter1 && assetsAfter1.length === 1, JSON.stringify(assetsAfter1 && assetsAfter1[0]));
  if (assetsAfter1 && assetsAfter1[0]) {
    const a = assetsAfter1[0];
    check('imported file is named "Recording 1.<ext>"', /^Recording 1\.(webm|m4a|wav|ogg)$/.test(a.filename || ''), a.filename);
    check('imported asset has a real audio MIME type', /^audio\//.test(a.mime || ''), a.mime);
    check('imported asset src is a base64 audio data URL', (a.srcStart || '').startsWith('data:audio/'), a.srcStart);
  }
  await page.screenshot({ path: path.join(OUT, '05-after-import.png') });

  // 8. Asset Library lists the recording and it is selected + previewable in the Inspector.
  const assetLibText = await page.evaluate(() => {
    const al = document.querySelector('.asset-library-asset-container');
    return al ? al.textContent : '';
  });
  check('Asset Library shows Recording 1', assetLibText.includes('Recording 1'), assetLibText.slice(0, 120));
  const preview = await page.evaluate(() => {
    const audio = document.querySelector('.inspector-sound-preview-container audio, .audio-player-container audio');
    if (!audio) return { present: false };
    return { present: true, src: (audio.src || '').slice(0, 40), duration: audio.duration };
  });
  check('Inspector shows an audio preview element for the recording', preview.present, JSON.stringify(preview));
  check('microphone tracks were stopped after import', await page.evaluate(() => window.__trackStops >= 1 && window.__streams === 1), await page.evaluate(() => `streams=${window.__streams} stops=${window.__trackStops}`));

  // 9. Play the imported audio via the Inspector preview (webkit play()).
  const playResult = await page.evaluate(async () => {
    const audio = document.querySelector('.inspector-sound-preview-container audio, .audio-player-container audio');
    if (!audio) return 'no-audio';
    try {
      audio.muted = true;
      await audio.play();
      await new Promise(r => setTimeout(r, 800));
      const t = audio.currentTime;
      audio.pause();
      return t > 0 ? 'played:' + t.toFixed(2) : 'not-advanced';
    } catch (e) {
      return 'error:' + e.message;
    }
  });
  check('imported recording plays back in the preview', String(playResult).startsWith('played:'), String(playResult));

  // 10. Second recording gets "Recording 2".
  await page.click('#button-asset-record');
  await sleep(500);
  await page.click('.audio-recorder-record-button');
  await sleep(1200);
  await page.click('.audio-recorder-record-button'); // pause
  await sleep(200);
  s = await stateInfo();
  check('second session starts fresh at idle -> recorded', !!s && s.state === 'paused', JSON.stringify(s));
  await page.click('.audio-recorder-button-ok');
  await sleep(2200);
  const assetsAfter2 = await page.evaluate(() => (window.project).getAssets('Sound').map(a => a.filename));
  check('second recording imported as Recording 2', assetsAfter2.some(n => /^Recording 2\./.test(n)), JSON.stringify(assetsAfter2));

  // 11. Cancel while recording discards and releases the mic.
  const beforeCancel = await page.evaluate(() => window.project.getAssets('Sound').length);
  await page.click('#button-asset-record');
  await sleep(400);
  await page.click('.audio-recorder-record-button');
  await sleep(1000);
  const streamsBeforeCancel = await page.evaluate(() => window.__streams);
  // X button
  await page.click('.audio-recorder-close-button');
  await sleep(600);
  s = await stateInfo();
  check('X closes the recorder while recording', s === null);
  const afterCancel = await page.evaluate(() => ({ count: window.project.getAssets('Sound').length, stops: window.__trackStops, streams: window.__streams }));
  check('cancel does not add an asset', afterCancel.count === beforeCancel, `${beforeCancel} -> ${afterCancel.count}`);
  check('cancel stops the microphone stream', afterCancel.stops >= afterCancel.streams && afterCancel.streams === streamsBeforeCancel, JSON.stringify(afterCancel));

  // 12. Close before recording starts: simply closes, no mic requested.
  await page.click('#button-asset-record');
  await sleep(400);
  const streamsBeforeIdleClose = await page.evaluate(() => window.__streams);
  await page.click('.audio-recorder-button-cancel');
  await sleep(400);
  s = await stateInfo();
  check('CANCEL closes the idle recorder without requesting the mic', s === null && (await page.evaluate(() => window.__streams)) === streamsBeforeIdleClose);

  // 13. Escape closes safely.
  await page.click('#button-asset-record');
  await sleep(400);
  await page.keyboard.press('Escape');
  await sleep(400);
  s = await stateInfo();
  check('Escape closes the recorder', s === null);

  // 14. Mobile layout (loaded at a phone viewport so the editor boots in its small layout):
  // open the Asset Library tab, press Record, verify the modal fits, records, and discards.
  const mobilePage = await browser.newPage();
  mobilePage.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push('[mobile] ' + msg.text());
  });
  mobilePage.on('pageerror', (err) => consoleErrors.push('[mobile] pageerror: ' + err.message));
  await mobilePage.setViewport({ width: 390, height: 700, isMobile: true, hasTouch: true });
  await mobilePage.goto(`http://localhost:${PORT}/index.html`, { waitUntil: 'networkidle2', timeout: 60000 });
  await sleep(3500);
  const mWelcome = await mobilePage.$('#welcome-modal-mobile-accept button, #welcome-modal-accept button');
  if (mWelcome) {
    await mWelcome.click();
    await sleep(700);
  }
  const mobileTabClicked = await mobilePage.evaluate(() => {
    const tab = document.querySelector('.mobile-asset-tab');
    if (tab) tab.click();
    return !!tab;
  });
  await sleep(500);
  check('mobile layout shows the Asset Library tab', mobileTabClicked);
  const mobileRecordBtn = await mobilePage.$('.mobile-btn-asset-record button');
  check('mobile Asset Library has the Record button', !!mobileRecordBtn);
  if (mobileRecordBtn) {
    // WickButton binds onTouchStart instead of onClick on real touch devices; a synthetic
    // click exercises the same action wiring in this desktop-emulated mobile viewport.
    await mobilePage.evaluate(() => document.querySelector('.mobile-btn-asset-record button').click());
    await sleep(600);
  }
  let mobileOpen = await mobilePage.evaluate(() => !!document.querySelector('.audio-recorder'));
  if (mobileOpen) {
    const box = await mobilePage.evaluate(() => {
      const el = document.querySelector('.audio-recorder-modal');
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height, vw: window.innerWidth, vh: window.innerHeight };
    });
    check('recorder modal fits inside a 390px mobile viewport', box.x >= 0 && box.y >= 0 && box.x + box.w <= box.vw + 0.5 && box.y + box.h <= box.vh + 0.5, JSON.stringify(box));
    await mobilePage.screenshot({ path: path.join(OUT, '06-mobile-recorder.png') });
    await mobilePage.click('.audio-recorder-record-button');
    await sleep(1000);
    const mobileState = await mobilePage.evaluate(() => document.querySelector('.audio-recorder').getAttribute('data-state'));
    check('mobile recorder records', mobileState === 'recording', mobileState);
    await mobilePage.click('.audio-recorder-record-button');
    await sleep(200);
    await mobilePage.click('.audio-recorder-button-ok');
    await sleep(2200);
    check('mobile recorder imports the recording and closes', await mobilePage.evaluate(() => !document.querySelector('.audio-recorder') && window.project.getAssets('Sound').some(a => /^Recording 1\./.test(a.name))));
  } else {
    check('recorder can be opened from the mobile Asset Library', false, 'modal did not open at 390px');
  }
  await mobilePage.close();

  // 15. Console errors
  const realErrors = consoleErrors.filter(e => !/Failed to load resource|favicon/.test(e));
  check('no unexpected console errors', realErrors.length === 0, realErrors.slice(0, 4).join(' | '));

  await browser.close();
  server.close();
  const failed = results.filter(r => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  console.log('Screenshots in: ' + OUT);
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });
