/** @jest-environment node */
import {MAX_CODE_BYTES} from '../../playground/input';
import {workspaceChanges} from '../../playground/linux-workspace-sync';
import {MAX_FILES, type Workspace} from '../../playground/workspace';
import {filterSyncWorkspace, isSyncPath, isSyncText, mergeSyncWorkspaces} from '../sync';

function draft(contents: Record<string, string>, folders: string[] = [], entry?: string): Workspace {
  const files = Object.entries(contents).map(([name, content]) => ({name, content}));
  return {files, folders, entry: entry ?? files[0]?.name ?? ''};
}

test('filters nested secrets, build output and non-text data without changing the editor draft', () => {
  const local = draft({
    'src/.env.local': 'secret', 'src/file.py': 'print("📁")', 'src/BUILD/app.js': 'generated',
    '.GiT/config': 'private', 'notes.dat': 'abc\0def', 'invalid.txt': '\ud800',
  }, ['src', 'src/BUILD', '.GiT', 'empty']);
  expect(filterSyncWorkspace(local)).toEqual(draft({'src/file.py': 'print("📁")'}, ['src', 'empty']));
  expect(local.entry).toBe('src/.env.local');
  expect(filterSyncWorkspace(draft({'.env': 'secret'}))).toEqual(draft({}));
  expect(isSyncText('\ufeff\n\r\t🧰')).toBe(true);
  expect(isSyncText('x\udead')).toBe(false);
});

test('validates complete paths and blocks private or generated components case-insensitively', () => {
  for (const name of [
    'node_modules', '.git', '.next', 'dist', '.cache', 'coverage', '__pycache__', '.venv', 'venv', 'build',
    '.ssh', '.aws', '.gnupg', '.npmrc', '.netrc', '.pypirc', '.yarnrc.yml', '.env', '.env.test', 'a.key',
    'a.pem', 'a.p12', 'a.pfx', 'id_rsa', 'id_ed25519', '.config', '.git-credentials', '.pnpm-store', '.turbo', '.yarn',
  ]) {
    expect(isSyncPath('src/' + name.toUpperCase() + '/child')).toBe(false);
    expect(isSyncPath(name)).toBe(false);
  }
  for (const path of ['../x', '/tmp/x', 'a//b', 'a\\b', 'a/./b', 'x\0y', 'a/'.repeat(10) + 'x']) {
    expect(isSyncPath(path)).toBe(false);
  }
  for (const path of ['.envrc.example', '.gitignore', 'package-lock.json', 'src/Новый файл.ts', 'rebuild/distinct']) {
    expect(isSyncPath(path)).toBe(true);
  }
});

test('first contact merges different paths, retains the active file and sends only new public files', () => {
  const local = draft({'.env': 'local-only', 'main.js': 'print()', 'shared': ''}, ['empty'], 'main.js');
  const remote = draft({shared: '', 'src/hello.txt': 'hello'}, ['src']);
  const result = mergeSyncWorkspaces(null, local, remote);
  if (!('workspace' in result)) throw new Error('Expected a merge');
  expect(result.workspace).toEqual(draft({
    '.env': 'local-only', 'main.js': 'print()', shared: '', 'src/hello.txt': 'hello',
  }, ['empty', 'src'], 'main.js'));
  const synced = filterSyncWorkspace(result.workspace);
  expect(workspaceChanges(remote, synced)).toEqual([
    {kind: 'file', path: 'main.js', before: null, after: 'print()'},
    {kind: 'folder', path: 'empty', create: true},
  ]);
  expect(mergeSyncWorkspaces(synced, result.workspace, synced)).toEqual(result);
});

test('merges disjoint edits and deletions, including moves, empty files and folders', () => {
  const base = draft({a: 'old', b: 'old', 'src/file': '', trash: 'x'}, ['src', 'old']);
  const local = draft({a: 'local', b: 'old', 'dst/file': '', trash: 'x'}, ['dst', 'old'], 'trash');
  const remote = draft({a: 'old', b: 'remote', 'src/file': ''}, ['src', 'new']);
  const merged = draft({a: 'local', b: 'remote', 'dst/file': ''}, ['dst', 'new']);
  expect(mergeSyncWorkspaces(base, local, remote)).toEqual({workspace: merged});
  expect(mergeSyncWorkspaces(base, remote, local)).toEqual({workspace: {...merged, folders: ['new', 'dst']}});
  expect(mergeSyncWorkspaces(base, draft({}), base)).toEqual({workspace: draft({})});
  expect(mergeSyncWorkspaces(base, base, draft({}))).toEqual({workspace: draft({})});
});

test('identical concurrent edits and different selections do not cause writes', () => {
  const base = draft({a: 'old', b: 'same'});
  const local = draft({a: 'new', b: 'same'}, [], 'b');
  expect(mergeSyncWorkspaces(base, local, {...local, entry: 'a'})).toEqual({workspace: local});
});

test('blocks replacing an existing file with a folder or vice versa on upload only', () => {
  const file = draft({a: ''});
  const folder = draft({'a/b': 'text'}, ['a']);
  for (const [before, after] of [[file, folder], [folder, file]]) {
    expect(mergeSyncWorkspaces(before, after, before)).toEqual({conflicts: ['a']});
    expect(mergeSyncWorkspaces(before, before, after)).toEqual({workspace: after});
    expect(mergeSyncWorkspaces(before, after, after)).toEqual({workspace: after});
  }
});

test('reports conflicts without overwriting or disclosing either version', () => {
  const base = draft({a: 'old'});
  const left = draft({a: 'left'});
  const right = draft({a: 'right'});
  for (const previous of [null, base]) {
    expect(mergeSyncWorkspaces(previous, left, right)).toEqual({conflicts: ['a']});
  }
  expect(mergeSyncWorkspaces(base, left, draft({}))).toEqual({conflicts: ['a']});
  expect(mergeSyncWorkspaces(base, draft({}), right)).toEqual({conflicts: ['a']});
  expect(mergeSyncWorkspaces(base, draft({a: 'x\0y'}), base)).toEqual({conflicts: ['a']});
  expect(mergeSyncWorkspaces(base, base, draft({a: 'x\0y'}))).toEqual({conflicts: ['a']});
  expect(mergeSyncWorkspaces(null, left, draft({a: '\ud800'}))).toEqual({conflicts: ['a']});
  expect(mergeSyncWorkspaces(null, left, draft({}, ['a']))).toEqual({conflicts: ['a']});
  expect(left.files[0].content).toBe('left');
  expect(right.files[0].content).toBe('right');
});

test('never drops a new or excluded local file when a remote folder disappears', () => {
  const base = draft({}, ['src']);
  for (const name of ['file', '.env.production']) {
    const local = draft({['src/' + name]: 'keep'}, ['src']);
    expect(mergeSyncWorkspaces(base, local, draft({}))).toEqual({conflicts: ['src']});
  }
  const local = draft({'.env': 'keep', asset: 'x\0y', 'a': 'old'});
  expect(mergeSyncWorkspaces(draft({a: 'old'}), local, draft({'.env': 'remote'})))
    .toEqual({workspace: draft({'.env': 'keep', asset: 'x\0y'})});
});

test('stops on case, normalization and quota collisions after the union', () => {
  expect(mergeSyncWorkspaces(null, draft({'Café': 'one'}), draft({'cafe\u0301': 'two'})))
    .toEqual({conflicts: ['Café', 'cafe\u0301']});
  const full = draft(Object.fromEntries(Array.from({length: MAX_FILES}, (_, i) => [String(i), ''])));
  expect(mergeSyncWorkspaces(null, full, draft({new: ''}))).toEqual({conflicts: ['.']});
  const limit = draft({large: 'я'.repeat(MAX_CODE_BYTES / 2)});
  expect(mergeSyncWorkspaces(null, limit, draft({b: 'x'}))).toEqual({conflicts: ['.']});
});
