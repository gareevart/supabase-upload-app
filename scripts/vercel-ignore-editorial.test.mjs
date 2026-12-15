import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const script = fileURLToPath(new URL('./vercel-ignore-editorial.sh', import.meta.url));

test('only skips production main builds with a verified editorial-only diff', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'vercel-editorial-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  const write = (file, contents) => {
    mkdirSync(dirname(join(cwd, file)), { recursive: true });
    writeFileSync(join(cwd, file), contents);
  };
  const commit = () => {
    git('add', '.');
    git('commit', '-qm', 'fixture');
    return git('rev-parse', 'HEAD');
  };
  const run = (previous, overrides = {}) => spawnSync('sh', [script], {
    cwd,
    env: {
      ...process.env,
      VERCEL_ENV: 'production',
      VERCEL_GIT_COMMIT_REF: 'main',
      VERCEL_GIT_PREVIOUS_SHA: previous,
      ...overrides,
    },
  }).status;

  git('init', '-q');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.com');
  write('app/page.tsx', 'original');
  const baseline = commit();
  write('content/briefs/brief.md', 'first brief');
  const firstBrief = commit();
  write('content/post-covers/cover.png', 'new cover');
  const latest = commit();

  assert.equal(run(baseline), 0, 'multiple editorial commits');
  assert.equal(run(firstBrief), 0, 'cover-only commit');
  assert.equal(run(latest), 1, 'same commit / redeploy');
  assert.equal(run(''), 1, 'missing baseline');
  assert.equal(run('a'.repeat(40)), 1, 'unknown baseline');
  assert.equal(run(baseline, { VERCEL_ENV: 'preview' }), 1);
  assert.equal(run(baseline, { VERCEL_GIT_COMMIT_REF: 'feature' }), 1);

  write('app/page.tsx', 'changed');
  commit();
  write('content/briefs/brief.md', 'updated brief');
  assert.equal(run(commit()), 1, 'same commit still builds');
  assert.equal(run(latest), 1, 'preceding code change must not be skipped');

  const beforeRename = git('rev-parse', 'HEAD');
  git('mv', 'app/page.tsx', 'content/briefs/page.tsx');
  commit();
  assert.equal(run(beforeRename), 1, 'renaming code into an editorial directory still builds');
});
