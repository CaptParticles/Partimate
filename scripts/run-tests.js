/*
 * Runs the Partimate Jest unit tests with the same configuration react-scripts uses.
 *
 * CRA's `react-scripts test` relies on Jest's haste map to discover files, which can
 * miss files in deeply nested worktree paths on Windows. This wrapper builds the CRA
 * Jest config directly and passes exact test file paths to Jest.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const reactScriptsDir = path.join(root, 'node_modules', 'react-scripts');
const createJestConfig = require(path.join(reactScriptsDir, 'scripts', 'utils', 'createJestConfig'));
const paths = require(path.join(reactScriptsDir, 'config', 'paths'));

const config = createJestConfig(
    (relativePath) => path.resolve(reactScriptsDir, relativePath),
    path.resolve(paths.appSrc, '..'),
    false
);
config.rootDir = root;

// CRA's Jest config breaks on Windows: testMatch contains an absolute glob containing `${}`/
// escaped path segments that Jest turns into a regex (not a glob), plus picomatch does not
// match dot-prefixed directories by default. Replace testMatch with simple `**` globs, which
// picomatch matches with `dot: true` inside jest-util.globsToMatcher.
config.testMatch = ['**/__tests__/**/*.{js,jsx}', '**/*.{spec,test}.{js,jsx}'];

// Discover *.test.(js|jsx) under src (excluding node_modules).
function findTests(dir, results) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) findTests(full, results);
        else if (/\.test\.(js|jsx)$/.test(entry.name)) results.push(full);
    }
    return results;
}

const testFiles = findTests(path.join(root, 'src'), []);
if (testFiles.length === 0) {
    console.error('No test files found under src.');
    process.exit(1);
}

const extraArgs = process.argv.slice(2);
const jestBin = path.join(root, 'node_modules', 'jest', 'bin', 'jest.js');
const args = [jestBin, '--config', JSON.stringify(config), ...extraArgs];

// Capture output so the exit code is reliable on Windows (where a child writing to a
// PowerShell pipe can surface as a non-zero exit even when Jest passed).
const result = spawnSync(process.execPath, args, {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, NODE_ENV: 'test', BABEL_ENV: 'test', CI: 'true', PUBLIC_URL: '' },
    maxBuffer: 64 * 1024 * 1024,
});
const out = result.stdout || '';
const err = result.stderr || '';
if (out) process.stdout.write(out);
if (err) process.stderr.write(err);

const summary = (out + '\n' + err);
const failed = /Tests:\s+.*\bfailed\b/.test(summary) || /Test Suites:\s+.*\bfailed\b/.test(summary) || /No tests found/.test(summary);
const passed = /Tests:\s+\d+ passed/.test(summary);
process.exit(failed || !passed ? 1 : 0);
