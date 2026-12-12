import test from 'node:test';
import assert from 'node:assert/strict';
import {createBootReport} from '../../public/workspace-linux/boot-report.mjs';

test('reports actual SDK stages and preserves boot output separately from the shell', () => {
  const events = [];
  const report = createBootReport((type, detail) => events.push({type, detail}));
  report.step('storage');
  report.onProgress({stage: 'compile'}); // SDK emits before the download.
  report.onProgress({stage: 'download', loaded: 512, total: 1024, done: false});
  report.onProgress({stage: 'download', loaded: 1024, total: 1024, done: true});
  report.onProgress({stage: 'memory'});
  report.onProgress({stage: 'start'});
  report.append('\x1b[32m[    0.000000] Linux version test\x1b[0m\r\n');
  report.step('shell');
  report.finish();
  report.append('not part of boot');
  assert.deepEqual(events.filter(e => e.type === 'boot-stage').map(e => e.detail.step),
    ['storage', 'download', 'compile', 'memory', 'kernel', 'shell']);
  assert.deepEqual(events.filter(e => e.type === 'boot-log'), [{
    type: 'boot-log', detail: {text: '[    0.000000] Linux version test\n', truncated: false},
  }]);
  assert.equal(events.at(-1).type, 'boot-duration');
  assert(events.at(-1).detail >= 0);
});

test('retains recent diagnostics for a failed boot, without reporting success', () => {
  const events = [];
  const report = createBootReport((type, detail) => events.push({type, detail}));
  report.append('x'.repeat(2 * 64 * 1024));
  report.finish(new Error('kernel fetch failed'));
  report.finish();
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'boot-log');
  const {text, truncated} = events[0].detail;
  assert(truncated);
  assert(text.length <= 64 * 1024);
  assert.match(text, /Error: kernel fetch failed\n$/);
});
