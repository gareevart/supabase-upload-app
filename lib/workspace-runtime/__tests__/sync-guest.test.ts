/** @jest-environment node */
import {spawnSync} from 'node:child_process';
import {
  existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {MAX_CODE_BYTES} from '../../playground/input';
import {workspaceChanges, type LinuxChange} from '../../playground/linux-workspace-sync';
import {parseWorkspaceDraft, type Workspace} from '../../playground/workspace';
import {SYNC_GUEST, SYNC_ROOT} from '../sync-guest';

let temp: string;
let root: string;

beforeEach(() => {
  temp = mkdtempSync(join(tmpdir(), 'workspace-sync-'));
  root = join(temp, 'workspace');
  mkdirSync(root);
});
afterEach(() => rmSync(temp, {recursive: true, force: true}));

function run(changes: LinuxChange[], status = 0, prefix = '') {
  const script = prefix + SYNC_GUEST.replace(SYNC_ROOT, root);
  const result = spawnSync('python3', ['-I', '-c', script], {
    input: JSON.stringify({changes}), encoding: 'utf8', timeout: 4000, maxBuffer: 4 * 1024 * 1024,
  });
  expect(result.error).toBeUndefined();
  expect(result.stderr).toBe('');
  expect(result.status).toBe(status);
  if (status) {
    expect(result.stdout).toBe('');
    return;
  }
  const workspace: Workspace = JSON.parse(result.stdout);
  expect(parseWorkspaceDraft(workspace, MAX_CODE_BYTES)).toEqual(workspace);
  return workspace;
}

const file = (path: string, before: string | null, after: string | null): LinuxChange => ({kind: 'file', path, before, after});
const empty: Workspace = {files: [], folders: [], entry: ''};

test('fits the command argument limit and makes no files in an empty workspace', () => {
  expect(Buffer.byteLength(SYNC_GUEST)).toBeLessThanOrEqual(8192);
  expect(run([])).toEqual(empty);
  expect(readdirSync(root)).toEqual([]);
});

test('round-trips nested trees, moves, retries, UTF-8, line endings and literal shell characters', () => {
  const content = '\uFEFFПривет 🌍\r\n$(touch oops)\n';
  const name = "src/пример/$(touch oops)'.js";
  const first = {files: [{name, content}], folders: ['empty', 'src', 'src/пример'], entry: name};
  const moved = {files: [{name: 'lib/a.js', content}], folders: ['lib'], entry: 'lib/a.js'};
  const create = workspaceChanges(empty, first);
  expect(run(create)).toEqual(first);
  expect(run(create)).toEqual(first);
  expect(readFileSync(join(root, name), 'utf8')).toBe(content);
  expect(run(workspaceChanges(first, moved))).toEqual(moved);
  expect(readdirSync(root)).toEqual(['lib']);
  expect(run([])).toEqual(moved);
  expect(run(workspaceChanges(moved, empty))).toEqual(empty);
  expect(readdirSync(root)).toEqual([]);
});

test('reads terminal edits and preserves executable permissions when replacing text', () => {
  const path = join(root, 'run.sh');
  writeFileSync(path, 'terminal', {mode: 0o750});
  expect(run([])?.files).toEqual([{name: 'run.sh', content: 'terminal'}]);
  expect(run([file('run.sh', 'terminal', '')])?.files).toEqual([{name: 'run.sh', content: ''}]);
  expect(readFileSync(path, 'utf8')).toBe('');
  expect(statSync(path).mode & 0o777).toBe(0o750);
  expect(readdirSync(root)).toEqual(['run.sh']);
});

test('checks every expected value before mutating any files, including deletes and new paths', () => {
  const path = join(root, 'existing');
  writeFileSync(path, 'terminal');
  for (const stale of [file('existing', null, 'editor'), file('existing', 'old', 'editor'), file('existing', 'old', null)]) {
    run([file('a', null, 'new'), stale], 73);
    expect(readdirSync(root)).toEqual(['existing']);
    expect(readFileSync(path, 'utf8')).toBe('terminal');
  }
});

test('neither uploads secrets and dependencies nor removes a directory containing them', () => {
  const src = join(root, 'src');
  mkdirSync(join(src, 'Node_Modules'), {recursive: true});
  writeFileSync(join(src, 'Node_Modules', 'binary'), Buffer.of(0));
  for (const ignored of ['.ENV.local', 'id_ed25519', 'secret.PEM', '.npmrc', '.env', '.git-credentials']) {
    writeFileSync(join(src, ignored), 'hidden');
  }
  expect(run([])).toEqual({...empty, folders: ['src']});
  run([{kind: 'folder', path: 'src', create: false}], 73);
  run([file('src/.env', null, 'overwrite')], 74);
  expect(readFileSync(join(src, '.env'), 'utf8')).toBe('hidden');
});

test('keeps binary Vite assets on the server while syncing source without deleting their folder', () => {
  const path = 'src/hero.PNG';
  const image = Buffer.of(0x89, 80, 78, 71, 0, 255);
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, path), image);
  const source = file('App.jsx', null, 'import hero from "./src/hero.PNG"');
  expect(run([source])).toMatchObject({folders: ['src'], files: [{name: 'App.jsx'}]});
  run([{kind: 'folder', path: 'src', create: false}], 73);
  run([file(path, null, 'overwritten')], 74);
  expect(readFileSync(join(root, path))).toEqual(image);
});

test('rejects deleting an unexpected child, missing parents and case-insensitive collisions', () => {
  mkdirSync(join(root, 'src'), {recursive: true});
  writeFileSync(join(root, 'src', 'new'), 'terminal');
  run([file('a', null, 'new'), {kind: 'folder', path: 'src', create: false}], 73);
  run([file('missing/new', null, 'new')], 73);
  run([file('src/New', null, 'duplicate')], 74);
  expect(readdirSync(root)).toEqual(['src']);
  expect(readFileSync(join(root, 'src', 'new'), 'utf8')).toBe('terminal');
});

test.each(['../outside', '/tmp/outside', 'x/../../outside', 'x\\y', 'x/.GIT/config', 'x\n', '\uFEFFx'])(
  'rejects unsafe path %j without creating anything', path => {
    run([file('a', null, 'new'), file(path, null, 'content')], 74);
    expect(readdirSync(root)).toEqual([]);
    expect(existsSync(join(temp, 'outside'))).toBe(false);
  },
);

test.each(['root', 'directory', 'file', 'hardlink'])('refuses links outside the workspace (%s)', kind => {
  const outside = join(temp, 'outside');
  mkdirSync(outside);
  const target = join(outside, 'secret');
  writeFileSync(target, 'hidden');
  if (kind === 'root') { rmSync(root, {recursive: true}); symlinkSync(outside, root); }
  else {
    if (kind === 'directory') symlinkSync(outside, join(root, 'src'));
    if (kind === 'file') symlinkSync(target, join(root, 'secret'));
    if (kind === 'hardlink') linkSync(target, join(root, 'secret'));
  }
  run([], 74);
  run([file(kind === 'directory' ? 'src/secret' : 'secret', 'hidden', 'replacement')], 74);
  expect(readFileSync(target, 'utf8')).toBe('hidden');
});

test.each([0, 255])('blocks the entire snapshot on unsupported byte %i instead of reporting a deletion', byte => {
  writeFileSync(join(root, 'text'), Buffer.of(byte));
  run([], 74);
  run([file('a', null, 'new')], 74);
  expect(readdirSync(root)).toEqual(['text']);
});

test('checks file, directory and UTF-8 byte limits on the proposed tree before writing', () => {
  run(Array.from({length: 101}, (_, i) => file(String(i), null, '')), 74);
  run(Array.from({length: 101}, (_, i) => ({kind: 'folder', path: String(i), create: true})), 74);
  run([file('a', null, '1'), file('text', null, 'ы'.repeat(MAX_CODE_BYTES / 2))], 74);
  expect(readdirSync(root)).toEqual([]);
});

test('accepts exactly 100 files, 100 folders and the full UTF-8 byte budget', () => {
  const folders = Array.from({length: 100}, (_, i) => String(i).padStart(2, '0'));
  const files = folders.map((folder, i) => ({name: folder + '/f', content: i ? '' : 'ы'.repeat(MAX_CODE_BYTES / 2)}));
  const full = {files, folders, entry: files[0].name};
  expect(run(workspaceChanges(empty, full))).toEqual(full);
  expect(run([])).toEqual(full);
});

test('rejects concurrent syncs while the workspace directory lock is held', () => {
  run([file('a', null, 'value')], 73,
    'import fcntl, os\nlocked = os.open(' + JSON.stringify(root) + ', os.O_RDONLY)\nfcntl.flock(locked, fcntl.LOCK_EX)\n');
  expect(readdirSync(root)).toEqual([]);
});

test('never reports a missing mount as an empty project or recreates it on a write', () => {
  rmSync(root, {recursive: true});
  run([], 73);
  run([file('main', null, 'new')], 73);
  expect(existsSync(root)).toBe(false);
});

test('synchronizes identical filenames independently in the original and named project', () => {
  const other = join(temp, 'workspace-b4d99cd6-713f-4bb3-9914-f2935d1d9f4d');
  mkdirSync(other);
  writeFileSync(join(root, 'main.ts'), 'first');
  const result = spawnSync('python3', ['-I', '-c', SYNC_GUEST.replace(SYNC_ROOT, root), other], {
    input: JSON.stringify({changes: [file('main.ts', null, 'second')]}), encoding: 'utf8', timeout: 4000,
  });
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout).files).toEqual([{name: 'main.ts', content: 'second'}]);
  expect(readFileSync(join(other, 'main.ts'), 'utf8')).toBe('second');
  expect(run([])?.files).toEqual([{name: 'main.ts', content: 'first'}]);
});
