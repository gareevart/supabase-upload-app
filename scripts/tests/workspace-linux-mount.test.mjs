import assert from 'node:assert/strict';
import test from 'node:test';
import {createKernel, MemoryFs} from 'unkernel';
import {createProjectFs, editProject, projectSnapshot} from '../../public/workspace-linux/project-fs.mjs';

const seed = {files: [{name: 'main.js', content: 'start\n'}], folders: []};

test('removing the last file notifies the backup worker and leaves an empty snapshot', () => {
  const fs = createProjectFs(MemoryFs, seed);
  const changes = [];
  fs.onChange(event => changes.push(event));
  const edit = {kind: 'remove', path: 'main.js', directory: false, before: 'start\n'};
  assert.throws(() => editProject(fs, {...edit, before: 'stale'}));
  assert.deepEqual(changes, []);
  editProject(fs, edit);
  assert.deepEqual(changes, [{type: 'remove', path: '/main.js'}]);
  assert.deepEqual(projectSnapshot(fs, seed), {files: [], folders: [], limited: false});
});

test('guarded folder removal emits backup events for files and directories in child-first order', () => {
  const fs = createProjectFs(MemoryFs, {files: [{name: 'a/b/c', content: 'text'}], folders: ['a', 'a/b']});
  const changes = [];
  fs.onChange(event => changes.push(event));
  editProject(fs, {kind: 'remove', directory: true, path: 'a',
    expected: ['a', 'a/b', 'a/b/c'], contents: {'a/b/c': 'text'}});
  assert.deepEqual(changes, ['/a/b/c', '/a/b', '/a'].map(path => ({type: 'remove', path})));
  assert.deepEqual(fs.readdir('/'), []);
});

test('preserves Linux edits on conflict, and never follows or recursively deletes hidden entries', () => {
  const fs = createProjectFs(MemoryFs, seed);
  fs.writeFile('/main.js', 'from Linux');
  assert.throws(() => editProject(fs, {kind: 'write', path: 'main.js', before: 'start\n', content: 'editor'}));
  assert.throws(() => editProject(fs, {kind: 'write', path: '../outside', before: null, content: 'bad'}));
  fs.mkdirp('/src');
  fs.writeLink('/src/root.txt', '/etc/passwd');
  fs.writeFile('/src/asset.png', Uint8Array.of(0, 255));
  assert.throws(() => editProject(fs, {kind: 'remove', path: 'src', directory: true, expected: [], contents: {}}));
  assert.equal(fs.readText('/main.js'), 'from Linux');
  assert.deepEqual(projectSnapshot(fs).files, [{name: 'main.js', content: 'from Linux'}]);
  assert.equal(fs.readlink('/src/root.txt'), '/etc/passwd');
});

test('new project inodes belong to the guest user without widening their mode', () => {
  const fs = createProjectFs(MemoryFs, {files: seed.files, folders: ['src/nested']});
  fs.create('/src/nested/guest', 0o600);
  for (const path of ['/', '/src', '/src/nested', '/main.js', '/src/nested/guest']) {
    const attr = fs.getattr(path);
    assert.equal(attr.uid, 0);
    assert.equal(attr.gid, 0);
    assert.equal(attr.mode & 0o022, 0);
  }
  fs.setattr('/main.js', {uid: 1234, gid: 1234});
  fs.writeFile('/main.js', 'change');
  assert.equal(fs.getattr('/main.js').uid, 1234);
});

test('Ubuntu and the editor read and mutate the same mounted project', {timeout: 30_000}, async () => {
  const fs = createProjectFs(MemoryFs, seed);
  const runtime = new URL('../../public/workspace-linux/runtime/', import.meta.url);
  const vm = await createKernel({
    kernel: new URL('unkernel.wasm', runtime), distro: new URL('ubuntu.erofs', runtime),
    cpus: 1, memoryMiB: 384, mounts: {'/workspace': fs},
  });
  const exec = async command => {
    const result = await vm.exec('/bin/bash', ['-ec', command], {
      cwd: '/workspace', user: 'root', signal: AbortSignal.timeout(10_000),
    });
    assert.equal(result.exitCode, 0, result.stderr);
    return result.stdout;
  };
  const revalidate = () => new Promise(resolve => setTimeout(resolve, 1250));
  try {
    assert.equal(await exec('pwd; cat main.js'), '/workspace\nstart\n');
    await exec('mkdir -p src/empty; printf hello > src/main.txt; mv main.js src/original.js');
    assert.deepEqual(projectSnapshot(fs).files.map(file => file.name), ['src/main.txt', 'src/original.js']);
    assert.deepEqual(projectSnapshot(fs).folders, ['src', 'src/empty']);
    editProject(fs, {kind: 'write', path: 'src/main.txt', before: 'hello', content: 'edited\n'});
    await revalidate();
    assert.equal(await exec('cat src/main.txt'), 'edited\n');
    editProject(fs, {kind: 'rename', path: 'src', to: 'renamed', directory: true});
    await revalidate();
    assert.equal(await exec('cat renamed/main.txt'), 'edited\n');
    await exec('rm renamed/original.js');
    assert.deepEqual(projectSnapshot(fs).files, [{name: 'renamed/main.txt', content: 'edited\n'}]);
  } finally {
    await vm.stop();
  }
});

test('a binary or symlink replacement of a known file stays distinguishable from deletion', () => {
  const fs = createProjectFs(MemoryFs, seed);
  fs.writeFile('/main.js', Uint8Array.of(255, 0));
  const first = projectSnapshot(fs, seed);
  assert.deepEqual(first.hidden, ['main.js']);
  assert.deepEqual(projectSnapshot(fs, first).hidden, ['main.js']);
  fs.rm('/main.js');
  fs.writeLink('/main.js', '/etc/passwd');
  assert.deepEqual(projectSnapshot(fs, first).hidden, ['main.js']);
  fs.rm('/main.js');
  assert.equal(projectSnapshot(fs, first).hidden, undefined);
});
