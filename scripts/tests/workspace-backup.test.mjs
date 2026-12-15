import assert from 'node:assert/strict';
import test from 'node:test';
import {MemoryFs} from '../../public/workspace-linux/runtime/web.mjs';
import {archiveProject, isGeneratedProjectPath, restoreProject} from '../../public/workspace-linux/project-archive.mjs';
import {createProjectFs, projectSnapshot} from '../../public/workspace-linux/project-fs.mjs';

test('preserves project source, lockfiles, empty folders, symlinks, binary files and modes without installed dependencies', async () => {
  const disk = createProjectFs(MemoryFs, {files: [], folders: []});
  disk.mkdirp('/src/empty');
  disk.writeFile('/src/main.js', 'console.log(42)', {mode: 0o755});
  disk.writeFile('/package.json', '{"dependencies":{"@gravity-ui/uikit":"7.53.1"}}');
  disk.writeFile('/package-lock.json', '{"lockfileVersion":3}');
  disk.writeFile('/src/example.png', Uint8Array.of(0, 255));
  disk.writeFile('/node_modules/@gravity-ui/uikit/index.js', 'Do not back me up');
  disk.writeFile('/.venv/pyvenv.cfg', 'python');
  disk.writeFile('/.venv/bin/python', 'Not a project file');
  disk.writeFile('/src/requirements.txt', 'requests==2.32.5\n');
  disk.writeFile('/dist/bundle.js', 'generated');
  disk.symlink('/main-link', 'src/main.js');
  const projection = projectSnapshot(disk);
  // The existing tree does not expose generated folders. Generated virtual
  // environments will also be excluded from the production projection.
  projection.files = projection.files.filter(file => !isGeneratedProjectPath(disk, file.name));
  projection.folders = projection.folders.filter(folder => !isGeneratedProjectPath(disk, folder));
  const archive = await archiveProject(disk, undefined, projection);
  const restored = createProjectFs(MemoryFs, projection);
  await restoreProject(restored, archive);
  assert.equal(new TextDecoder().decode(restored.readFile('/src/main.js')), 'console.log(42)');
  assert.equal(restored.getattr('/src/main.js').mode, 0o755);
  assert.equal(restored.readlink('/main-link'), 'src/main.js');
  assert.deepEqual(restored.readdir('/src/empty'), []);
  assert.deepEqual(restored.readFile('/src/example.png'), Uint8Array.of(0, 255));
  for (const path of ['/package.json', '/package-lock.json', '/src/requirements.txt']) {
    assert.deepEqual(restored.readFile(path), disk.readFile(path));
  }
  for (const path of ['/node_modules', '/.venv', '/dist']) assert.equal(restored.stat(path), undefined);
});

test('does not duplicate a text-only project in the archive', async () => {
  const workspace = {folders: ['src'], files: [{name: 'src/main.js', content: 'console.log(42)'}]};
  const disk = createProjectFs(MemoryFs, workspace);
  assert.equal(await archiveProject(disk, undefined, workspace), null);
});

test('a new Ubuntu session reads restored project files and dependency declarations', {timeout: 40_000}, async () => {
  const {createKernel} = await import('unkernel');
  const runtime = new URL('../../public/workspace-linux/runtime/', import.meta.url);
  const config = {kernel: new URL('unkernel.wasm', runtime), distro: new URL('ubuntu.erofs', runtime), cpus: 1, memoryMiB: 384};
  const run = async (vm, shell) => {
    const result = await vm.exec('/bin/bash', ['-ec', shell], {cwd: '/workspace', user: 'root', signal: AbortSignal.timeout(10_000)});
    assert.equal(result.exitCode, 0, result.stderr);
    return result.stdout;
  };
  const fs = createProjectFs(MemoryFs, {files: [], folders: []});
  const first = await createKernel({...config, mounts: {'/workspace': fs}});
  try {
    await run(first, 'mkdir -p src/empty node_modules/mock; printf persisted > src/main.js; printf "{}" > package-lock.json; printf cached > node_modules/mock/pkg.js; ln -s src/main.js main-link');
  } finally {
    await first.stop();
  }
  const projection = projectSnapshot(fs);
  const stored = JSON.parse(JSON.stringify({workspace: projection, archive: await archiveProject(fs, undefined, projection)}));
  const restored = createProjectFs(MemoryFs, stored.workspace);
  await restoreProject(restored, stored.archive);
  const second = await createKernel({...config, mounts: {'/workspace': restored}});
  try {
    assert.equal(await run(second, 'test -d src/empty; test ! -e node_modules; cat main-link package-lock.json'), 'persisted{}');
  } finally {
    await second.stop();
  }
});
