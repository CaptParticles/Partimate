/*
 * Headless test runner.
 * Runs a .js test file (written for mocha + chai) against the built Wick Engine in jsdom.
 *
 * There is no real canvas in jsdom, so we install a tiny fake 2d context & measureText: the
 * engine only needs it to set up paper.js, the tests themselves check geometry data.
 *
 * Usage: node run-engine-tests.js <test-file-js> [...more test files]
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const testFiles = process.argv.slice(2);
if (testFiles.length === 0 && !process.env.ENGINE_TEST_DEBUG) {
    console.error('No test files given.');
    process.exit(1);
}

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    pretendToBeVisual: true,
    runScripts: 'outside-only',
    url: 'http://localhost/',
    // paper.js maps a jsdom user agent to "node", which is not the environment we want to test.
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
});
global.window = dom.window;
global.document = dom.window.document;
global.navigator = dom.window.navigator;
global.self = dom.window;

function makeFakeContext() {
    const noop = () => {};
    const ctx = {
        canvas: null,
        save: noop, restore: noop, scale: noop, rotate: noop, translate: noop, transform: noop,
        setTransform: noop, resetTransform: noop, clearRect: noop, fillRect: noop, strokeRect: noop,
        beginPath: noop, closePath: noop, moveTo: noop, lineTo: noop, bezierCurveTo: noop,
        quadraticCurveTo: noop, arc: noop, arcTo: noop, ellipse: noop, rect: noop,
        fill: noop, stroke: noop, clip: noop, drawImage: noop, putImageData: noop,
        createLinearGradient: () => ({ addColorStop: noop }),
        createRadialGradient: () => ({ addColorStop: noop }),
        createPattern: () => ({}),
        measureText: (text) => ({ width: String(text || '').length * 8 }),
        getImageData: () => ({ data: new Uint8ClampedArray(4 * 4) }),
        isPointInPath: () => false, isPointInStroke: () => false,
        fillText: noop, strokeText: noop, setLineDash: noop, getLineDash: () => [],
        createImageData: (w, h) => ({ data: new Uint8ClampedArray(4 * w * h) }),
    };
    return ctx;
}

const originalGetContext = dom.window.HTMLCanvasElement.prototype.getContext;
dom.window.HTMLCanvasElement.prototype.getContext = function (type) {
    if (!this.__fakeContext) this.__fakeContext = makeFakeContext();
    this.__fakeContext.canvas = this;
    return this.__fakeContext;
};
dom.window.HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,';

// A few globals a real browser would always have.
dom.window.CanvasRenderingContext2D = class CanvasRenderingContext2D {};
dom.window.Image = class Image { };
dom.window.requestAnimationFrame = (fn) => setTimeout(() => fn(Date.now()), 16);
dom.window.cancelAnimationFrame = (id) => clearTimeout(id);
dom.window.performance = dom.window.performance || { now: () => Date.now() };
dom.window.HTMLMediaElement.prototype.load = () => {};
dom.window.HTMLMediaElement.prototype.play = () => Promise.resolve();
dom.window.HTMLMediaElement.prototype.pause = () => {};

// Stub web audio (howler.js builds one of these as soon as it loads).
dom.window.AudioContext = class AudioContext {
    constructor() { this.sampleRate = 44100; this.currentTime = 0; this.state = 'running'; }
    createBuffer() { return { getChannelData: () => new Float32Array(1024) }; }
    createBufferSource() { return { connect() { }, start() { }, stop() { } }; }
    createGain() { return { connect() { }, gain: { value: 1 } }; }
    createAnalyser() { return { connect() { }, fftSize: 1024, frequencyBinCount: 512, getByteFrequencyData() { } }; }
    createDynamicsCompressor() { return { connect() { } }; }
    createMediaElementSource() { return { connect() { } }; }
    createScriptProcessor() { return { connect() { } }; }
    close() { return Promise.resolve(); }
    resume() { return Promise.resolve(); }
};
dom.window.webkitAudioContext = dom.window.AudioContext;

// howler.js pokes at a handful of extra audio graph methods; keep them callable.
const audioParamStub = () => ({
    value: 1,
    setValueAtTime() { return this; },
    linearRampToValueAtTime() { return this; },
    exponentialRampToValueAtTime() { return this; },
    cancelScheduledValues() { return this; },
});
const audioContextProto = dom.window.AudioContext.prototype;
audioContextProto.createGain = function () { return { connect() { }, gain: audioParamStub() }; };

// Event-image loading reaches for addEventListener on whatever the fake Image is.
dom.window.Image = class Image {
    constructor() { this.src = ''; this.width = 1; this.height = 1; this.complete = true; }
    addEventListener() { }
    removeEventListener() { }
    getAttribute() { return null; }
    setAttribute() { }
};

// Minimal mocha / chai shim.
const suites = [{ name: '', tests: [], beforeEach: [], parent: null }];
let current = suites[0];

function pushSuite(name) {
    const suite = { name: [...suitePath(), name].join(' > '), tests: [], beforeEach: [], parent: current };
    suites.push(suite);
    const previous = current;
    current = suite;
    return previous;
}
function suitePath() {
    const parts = [];
    let s = current;
    while (s && s.name) { parts.unshift(s.name); s = s.parent; }
    return parts;
}

global.describe = (name, body) => {
    const previous = pushSuite(name);
    body();
    current = previous;
};
global.it = (name, body) => {
    current.tests.push({ name, body, suite: current });
};
global.beforeEach = (fn) => current.beforeEach.push(fn);

function fail(message) {
    const error = new Error(message);
    error.isAssertion = true;
    return error;
}

function makeExpect (actual) {
    // A tiny sliver of chai: `expect(x).to.equal(y)`, `expect(x).to.not.equal(y)`, and friends.
    // The chain objects are flat, like chai's, so `not` can sit anywhere before the assertion.
    const describeValue = (value) => {
        try {
            const json = JSON.stringify(value);
            return json === undefined ? String(value) : json;
        } catch (err) {
            return String(value);
        }
    };

    const makeChain = (negate) => {
        const check = (condition, message) => {
            const passed = negate ? !condition : condition;
            if (!passed) throw fail((negate ? 'NOT ' : '') + message);
        };
        const chain = {
            equal: (expected) => check(actual === expected, `expected ${describeValue(actual)} to equal ${describeValue(expected)}`),
            eql: (expected) => check(JSON.stringify(actual) === JSON.stringify(expected), `expected ${describeValue(actual)} to eql ${describeValue(expected)}`),
            above: (expected) => check(actual > expected, `expected ${describeValue(actual)} to be above ${describeValue(expected)}`),
            below: (expected) => check(actual < expected, `expected ${describeValue(actual)} to be below ${describeValue(expected)}`),
            greaterThan: (expected) => check(actual > expected, `expected ${describeValue(actual)} to be greater than ${describeValue(expected)}`),
            lessThan: (expected) => check(actual < expected, `expected ${describeValue(actual)} to be less than ${describeValue(expected)}`),
            closeTo: (expected, delta) => check(Math.abs(actual - expected) <= delta, `expected ${describeValue(actual)} to be close to ${describeValue(expected)}`),
            'true': () => check(actual === true, `expected ${describeValue(actual)} to be true`),
            'false': () => check(actual === false, `expected ${describeValue(actual)} to be false`),
            'undefined': () => check(actual === undefined, `expected ${describeValue(actual)} to be undefined`),
            okay: () => check(!!actual, `expected ${describeValue(actual)} to be ok`),
            exist: () => check(actual !== undefined && actual !== null, `expected ${describeValue(actual)} to exist`),
        };
        chain.at = {
            most: (expected) => check(actual <= expected, `expected ${describeValue(actual)} to be at most ${describeValue(expected)}`),
            least: (expected) => check(actual >= expected, `expected ${describeValue(actual)} to be at least ${describeValue(expected)}`),
        };
        return chain;
    };

    const chain = makeChain(false);
    chain.not = makeChain(true);
    // Chai allows the words to appear in any order: to.be.equal, to.equal, be.equal, ...
    chain.to = chain;
    chain.be = chain;
    chain.not.to = chain.not;
    chain.not.be = chain.not;
    chain.any = chain;
    chain.all = chain;
    return chain;
}

global.expect = (actual) => makeExpect(actual);
global.chai = { expect: global.expect };

// Park the test framework in the page, so the suite files can see describe/it/expect.
dom.window.describe = global.describe;
dom.window.it = global.it;
dom.window.beforeEach = global.beforeEach;
dom.window.expect = global.expect;
dom.window.chai = global.chai;

// The test suites treat `Wick` as a bare global; make sure it resolves the same way they expect.
globalThis.Wick = dom.window.Wick;
dom.window.Wick = dom.window.Wick;

// Load the engine.
const engineSrc = fs.readFileSync(path.join(__dirname, 'dist', 'wickengine.js'), 'utf8');

// The bundle is a plain browser script. A few libraries sniff for node globals before falling back
// to browser behaviour; the only shim paper.js may ask for is its optional node extension, which
// jsdom doesn't need.
dom.window.require = function (id) {
    if (id === './node/self.js') return dom.window;
    return function () { };
};
dom.window.module = undefined;
dom.window.process = { platform: 'browser', env: {}, versions: {} };
dom.window.exports = undefined;

let engineError = null;
try {
    dom.window.eval(engineSrc);
} catch (err) {
    // Scripts concatenated through gulp can end up in any order; keep going, the tests will report
    // anything that's actually missing.
    engineError = err;
}
if (!dom.window.Wick) {
    if (engineError) console.error(engineError.stack);
    throw new Error('Wick did not get defined by the engine build: ' + (engineError && engineError.message));
}
global.Wick = dom.window.Wick;
global.paper = dom.window.paper;
global.window.Wick = dom.window.Wick;

// jsdom reports itself as "node" to paper.js (it sniffs the user agent), which switches paper into
// headless mode: no project, no canvas. Pretend to be chrome instead.
if (dom.window.paper && dom.window.paper.agent) {
    dom.window.paper.agent.node = false;
    dom.window.paper.agent.name = 'chrome';
    dom.window.paper.agent.chrome = true;
    dom.window.paper.browser.node = false;
    dom.window.paper.browser.name = 'chrome';
    dom.window.paper.browser.chrome = true;
}
dom.window.eval(`
    paper.project = null;
    paper.projects = [];
    paper.project = new paper.Project(new paper.Size(400, 400));
`);

// Load the test utils + test files.
const loadScript = (file) => {
    dom.window.eval(fs.readFileSync(file, 'utf8'));
};
loadScript(path.join(__dirname, 'tests', 'util', 'TestUtils.js'));
global.TestUtils = dom.window.TestUtils;

testFiles.forEach(file => loadScript(path.resolve(file)));

// Debug helper: with ENGINE_TEST_DEBUG set to a js expression, print its value in page scope.
if (process.env.ENGINE_TEST_DEBUG) {
    try {
        console.log(dom.window.eval(process.env.ENGINE_TEST_DEBUG));
    } catch (err) {
        console.log('debug expression failed:', err.message);
    }
}

// Run!
let passed = 0;
let failed = 0;
const failures = [];
for (const suite of suites) {
    for (const test of suite.tests) {
        try {
            suite.beforeEach.forEach(fn => fn.call(test));
            test.body();
            passed++;
            console.log(`  ok   ${suite.name} ${test.name}`);
        } catch (err) {
            failed++;
            failures.push({ suite, test, err });
            console.log(`  FAIL ${suite.name} ${test.name}`);
            console.log(`       ${(err && err.message) || err}`);
        }
    }
}

console.log(`\n${passed} passing, ${failed} failing`);
if (failed > 0) {
    console.log('\nFailures:');
    failures.forEach(f => {
        console.log(`- ${f.suite.name} ${f.test.name}`);
        if (!f.err.isAssertion) console.log(f.err && f.err.stack);
    });
    process.exit(1);
}
