import {ConsoleRouter, createKernel, fetchRoutes, MemoryFs, opfsAvailable} from './runtime/web.mjs';

import {codexSandboxRoots, createProjectFs, editProject, projectSnapshot, validProjectPath} from './project-fs.mjs';

import {archiveProject, isDependencyPath, isGeneratedProjectPath, restoreProject} from './project-archive.mjs';
import {createBootReport} from './boot-report.mjs';
import {CODEX_VSOCK_PORT, relayCodexConnection} from './codex-bridge.mjs';
import {codexArchivePath, codexGuestBridge, codexGuestLauncher, codexShellRc} from './codex-guest.mjs';

const projectRoot = '/workspace';
let project, visibleProject, publishTimer, running, codexRoots;
let cloudBackup = false, archiveTimer, archiving;
let archiveEpoch = 0, publishedArchive = 0;
let acknowledged = 0;
let lastEditorChange = 0;
const npmHost = 'npm.workspace.test';
const ubuntuHost = 'ubuntu.workspace.test';
const nodeHost = 'node.workspace.test';
const nodeArchive = 'node-v24.22.3-linux-arm64.tar.gz';
let vm, pty, installing, controller, codexListener;
let stopping = false;
let terminalSize = {cols: 80, rows: 24};
let pendingInput = 0;
const say = (type, detail) => self.postMessage({type, detail});
const failure = (error) => say('error', error instanceof Error ? error.message : String(error));

function packageFetch(request, kind) {
  if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, {status: 405});
  const path = new URL(request.url).pathname;
  const alphabet = /^\/[\w@.%/+~-]+$/;
  if (!alphabet.test(path) || /%00|%2e|%5c/i.test(path)) return new Response(null, {status: 404});
  let target;
  if (kind === 'ubuntu') {
    const match = /^\/ubuntu-ports\/(dists|pool)\/([\w./+~-]+)$/.exec(path);
    if (!match) return new Response(null, {status: 404});
    target = self.location.origin + '/api/workspace-linux/ubuntu/' + match[1] + '/' + match[2];
  } else if (kind === 'node') {
    if (path !== '/' + nodeArchive) return new Response(null, {status: 404});
    target = self.location.origin + '/workspace-linux/runtime/' + nodeArchive;
  } else {
    target = 'https://registry.npmjs.org' + path;
  }
  return fetch(target, {
    // The fixed, same-origin Ubuntu and Node endpoints need the Vercel Preview session.
    // The server mirror never forwards browser credentials upstream.
    method: request.method, credentials: kind === 'npm' ? 'omit' : 'same-origin', redirect: 'error',
    referrerPolicy: 'no-referrer', signal: AbortSignal.any([request.signal, AbortSignal.timeout(kind === 'npm' && path === codexArchivePath ? 180_000 : 30_000)]),
    headers: kind === 'npm' ? {Accept: request.headers.get('accept')?.includes('application/vnd.npm.install-v1+json')
      ? 'application/vnd.npm.install-v1+json' : '*/*'} : undefined,
  }).then(async response => {
    // fetch decodes compressed responses. Never forward the wire encoding or length.
    const headers = new Headers();
    const type = response.headers.get('content-type');
    if (type) headers.set('Content-Type', type);
    if (kind === 'npm' && request.method === 'GET' && response.body && !path.endsWith('.tgz')) {
      // Return npm metadata with an exact decoded Content-Length. Limit the
      // packument in memory, and stream package archives without buffering.
      const reader = response.body.getReader();
      const chunks = [];
      let size = 0;
      try {
        for (;;) {
          const {done, value} = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > 8 * 1024 ** 2) {
            await reader.cancel();
            return new Response(null, {status: 413});
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      headers.set('Content-Length', String(size));
      return new Response(new Blob(chunks), {status: response.status, headers});
    }
    return new Response(response.body, {status: response.status, headers});
  }).catch(() => new Response(null, {status: 502}));
}

function publishProject(error) {
  clearTimeout(publishTimer);
  publishTimer = undefined;
  if (!project) return;
  visibleProject = projectSnapshot(project, visibleProject, codexRoots?.owned);
  say('project', {snapshot: visibleProject, acknowledged, error});
}

function scheduleArchive(delay = 650) {
  if (!cloudBackup || !project || publishedArchive === archiveEpoch) return;
  clearTimeout(archiveTimer);
  archiveTimer = setTimeout(publishArchive, delay);
}

function publishArchive() {
  if (archiving) return archiving;
  if (!cloudBackup || !project || publishedArchive === archiveEpoch) return Promise.resolve();
  archiving = writeArchive().finally(() => { archiving = undefined; });
  return archiving;
}

async function writeArchive() {
  const version = archiveEpoch;
  const ack = acknowledged;
  const snapshot = projectSnapshot(project, visibleProject, codexRoots?.owned);
  snapshot.files = snapshot.files.filter(({name}) => !isGeneratedProjectPath(project, name));
  snapshot.folders = snapshot.folders.filter(path => !isGeneratedProjectPath(project, path));
  let archive = null, limited = false;
  try { archive = await archiveProject(project, codexRoots?.owned, snapshot); }
  catch { limited = true; /* Save the editable tree even if the ancillary files exceed their budget. */ }
  if (archiveEpoch === version) {
    publishedArchive = version;
    say('project-backup', {snapshot, acknowledged: ack, archive, limited});
  }
  if (archiveEpoch !== version) scheduleArchive(0);
}

const nodeInstaller = [
    'export PATH=/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',
    'if [ ! -x /usr/local/bin/node ] || [ ! -x /usr/local/bin/npm ]; then',
    '  scratch=$(mktemp -d)',
    "  trap 'rm -rf \"$scratch\"' EXIT",
    '  archive="$scratch/node.tar.gz"',
    '  /run/kw-lower/bin/busybox wget -q -O "$archive" "http://' + nodeHost + '/' + nodeArchive + '"',
    '  printf "%s  %s\\n" "261af2af250dfd7e9f25cf151d1b2713a0adf8f10a9ad116c4947f68627affe8" "$archive" | sha256sum -c -',
    '  tar -xzf "$archive" --strip-components=1 -C /usr/local',
    'fi',
    'node -v',
    'npm -v',
  ].join('\n');

async function prepareCodex(guest) {
  if (!guest.vsock) return false;
  for (const [path, contents] of [
    ['/run/gareev-workspace-codex.sh', codexGuestLauncher],
    ['/run/gareev-workspace-codex-bridge.cjs', codexGuestBridge],
    ['/run/gareev-workspace-codex.bashrc', codexShellRc],
    ['/run/gareev-workspace-install-node.sh', nodeInstaller],
  ]) {
    const result = await guest.exec('/bin/sh', ['-ec', 'umask 077; cat > "$1"; test -s "$1"', 'workspace-runtime', path], {
      user: 'root', input: contents, signal: controller.signal, maxBuffer: 4096,
    });
    if (result.exitCode !== 0) return false;
  }
  codexRoots = codexSandboxRoots(project);
  let connections = 0;
  codexListener = guest.vsock.listen(CODEX_VSOCK_PORT, connection => {
    if (connections >= 6) { connection.reset(); return; }
    connections++;
    void relayCodexConnection(connection, self.location.origin, fetch, codexRoots).finally(() => { connections--; });
  });
  return true;
}

async function start(seed, archive, saveInCloud) {
  const boot = createBootReport(say);
  const consoleRouter = new ConsoleRouter({
    onKernelLine: line => boot.append(line + '\n'),
    onUserOutput: text => boot.append(text),
  });
  const finishBoot = (error) => {
    consoleRouter.flush();
    boot.finish(error);
  };
  try {
    if (typeof WebAssembly.Suspending !== 'function' || typeof WebAssembly.promising !== 'function') {
      say('unsupported');
      return;
    }
    controller = new AbortController();
    const runtime = new URL('./runtime/', import.meta.url);
    boot.step('storage');
    const opfs = await opfsAvailable();
    visibleProject = seed;
    cloudBackup = saveInCloud === true;
    if (cloudBackup && archive) {
      try {
        const disk = createProjectFs(MemoryFs, seed);
        await restoreProject(disk, archive);
        project = disk;
      } catch {
        cloudBackup = false; // Never replace a failed restore with a partial backup.
        say('project-restore-error');
      }
    }
    project ??= createProjectFs(MemoryFs, seed);
    if (!archive && cloudBackup && (seed.files.length || seed.folders.length)) {
      archiveEpoch++;
      scheduleArchive();
    }
    project.onChange(({path, to}) => {
      if (cloudBackup && !stopping && (!isDependencyPath(path) || (to && !isDependencyPath(to)))) {
        archiveEpoch++;
        scheduleArchive();
      }
      if (publishTimer === undefined && !stopping) publishTimer = setTimeout(publishProject, 175);
    });
    boot.step('download');
    vm = await createKernel({
      onProgress: boot.onProgress,
      onOutput: bytes => { if (!boot.done) consoleRouter.write(bytes); },
      log: message => boot.append(message + '\n'),
      mounts: {[projectRoot]: project},
      kernel: new URL('unkernel.wasm', runtime).href,
      distro: new URL('ubuntu.erofs', runtime).href,
      disks: [{kind: 'data', template: 'bundled', backend: opfs ? 'opfs' : 'idb', name: 'gareev-workspace-ubuntu', size: 768 * 1024 ** 2}],
      cpus: 1, memoryMiB: 384, memoryFallbackMiB: [256],
      net: fetchRoutes(undefined, {
        [npmHost]: request => packageFetch(request, 'npm'),
        [ubuntuHost]: request => packageFetch(request, 'ubuntu'),
        [nodeHost]: request => packageFetch(request, 'node'),
      }),
      onDiskError: () => say('disk-error'),
    });
    if (stopping) return await stop();
    void vm.exited.then(result => {
      if (stopping) return;
      publishProject();
      if (result.kind === 'halt' && boot.done) say('closed', true);
      else {
        const error = new Error('Linux exited: ' + result.kind);
        finishBoot(error);
        failure(error);
      }
    });
    boot.step('shell');
    const identity = await vm.exec('/bin/cat', ['/etc/os-release'], {
      user: 'root', signal: controller.signal, maxBuffer: 4096,
    });
    if (identity.exitCode !== 0 || !/^ID=ubuntu$/m.test(identity.stdout)) {
      throw new Error('The Ubuntu guest did not boot.');
    }
    let codexReady = false;
    try { codexReady = await prepareCodex(vm); }
    catch { /* keep Ubuntu usable if the optional launcher fails */ }
    if (!codexReady) boot.append('[Workspace] Codex launcher could not be initialized.\n');
    if (stopping) return;
    const shellArgs = codexReady ? ['--noprofile', '--rcfile', '/run/gareev-workspace-codex.bashrc', '-i']
      : ['--noprofile', '--norc', '-i'];
    pty = await vm.spawn('/bin/bash', shellArgs, {...terminalSize, user: 'root', cwd: projectRoot, signal: controller.signal, env: {
      PATH: '/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:/run/kw/bin:/root/.local/bin',
      PS1: 'ubuntu:\\w# ',
      npm_config_registry: 'http://' + npmHost + '/',
      npm_config_audit: 'false', npm_config_fund: 'false',
      npm_config_replace_registry_host: 'always',
    }});
    if (stopping) { await pty.close(); return; }
    publishProject();
    finishBoot();
    say('ready', opfs ? 'OPFS' : 'IndexedDB');
    await pty.output.pipeTo(new WritableStream({write(bytes) {
      self.postMessage({type: 'output', detail: bytes});
    }}));
    if (!stopping) { publishProject(); say('shell-ended'); }
  } catch (error) {
    if (!stopping) {
      finishBoot(error);
      await vm?.stop().catch(() => {});
      failure(error);
    }
  }
}

async function installNode() {
  if (!vm || stopping || installing) return;
  say('installing');
  installing = vm.exec('/bin/sh', ['-ec', nodeInstaller], {user: 'root', signal: controller.signal, maxBuffer: 128 * 1024});
  try {
    const result = await installing;
    say('output-text', (result.stdout + result.stderr).replace(/\r?\n/g, '\r\n'));
    if (result.exitCode !== 0) say('install-failed');
    else {
      const saved = await vm.sync({timeout: 5000});
      if (!saved) say('disk-error');
      say('installed');
    }
  } catch (error) {
    if (!stopping) { failure(error); say('install-failed'); }
  } finally {
    installing = undefined;
  }
}

async function stop() {
  publishProject();
  stopping = true;
  await publishArchive();
  await publishArchive();
  codexListener?.close();
  codexListener = undefined;
  codexRoots?.release();
  controller?.abort();
  const current = vm;
  if (!current) { say('closed', true); return; }
  vm = undefined;
  let clean = false;
  try {
    if (installing) await installing.catch(() => {});
    clean = await current.sync({timeout: 5000});
  } finally {
    await current.stop().catch(() => {});
    say('closed', clean);
  }
}

async function runFile(entry) {
  if (!vm || !project || stopping || running || !validProjectPath(entry) ||
      project.stat('/' + entry)?.type !== 'file') return;
  const interpreter = /\.py$/i.test(entry) ? 'python3' : /\.[cm]?[jt]s$/i.test(entry) ? 'node' : null;
  if (!interpreter) return;
  const path = projectRoot + '/' + entry;
  const cwd = path.slice(0, path.lastIndexOf('/'));
  running = true;
  say('run-state', true);
  say('output-text', '\r\n$ ' + interpreter + ' ' + entry + '\r\n');
  try {
    // Upstream 9p name/size metadata may be cached for up to a second.
    while (Date.now() - lastEditorChange < 1100 && !stopping) {
      await new Promise(resolve => setTimeout(resolve, 1100 - (Date.now() - lastEditorChange)));
    }
    if (!vm || stopping) return;
    const result = await vm.exec('/bin/sh', ['-c', 'exec "$@"', 'workspace-run', interpreter, path], {
      cwd, user: 'root', env: {PATH: '/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin'},
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)]), maxBuffer: 128 * 1024,
    });
    say('output-text', (result.stdout + result.stderr).replace(/\r?\n/g, '\r\n') + '\r\n[exit ' + result.exitCode + ']\r\n');
  } catch (error) {
    if (!stopping) say('output-text', '\r\n' + String(error) + '\r\n');
  } finally {
    running = false;
    say('run-state', false);
  }
}

self.onmessage = ({data}) => {
  if (data.type === 'start' && !controller) void start(data.project, data.archive, data.cloudBackup);
  if (data.type === 'input' && pty && !stopping && typeof data.value === 'string' &&
      data.value.length <= 32768 && pendingInput < 64) {
    pendingInput += 1;
    void pty.write(data.value).catch(() => {}).finally(() => {pendingInput -= 1;});
  }
  if (data.type === 'resize' && Number.isInteger(data.cols) && Number.isInteger(data.rows) &&
      data.cols > 1 && data.cols < 1000 && data.rows > 0 && data.rows < 300) {
    terminalSize = {cols: data.cols, rows: data.rows};
    if (pty && !stopping) pty.resize(data.cols, data.rows);
  }
  if (data.type === 'edit-project' && project && !stopping) {
    acknowledged = data.id;
    try {
      editProject(project, data.edit);
      lastEditorChange = Date.now();
      if (data.edit.kind === 'mkdir') visibleProject.folders.push(data.edit.path);
      if (data.edit.kind === 'write' && data.edit.before === null) visibleProject.files.push({name: data.edit.path});
      publishProject();
    } catch (error) {
      publishProject(String(error.message || error));
    }
  }
  if (data.type === 'run-file') void runFile(data.entry);
  if (data.type === 'install-node') void installNode();
  if (data.type === 'capture-project' && project && cloudBackup && !stopping) {
    archiveEpoch++;
    scheduleArchive(0);
  }
  if (data.type === 'sync' && vm && !stopping) { publishProject(); void publishArchive(); void vm.sync().catch(() => {}); }
  if (data.type === 'stop' && !stopping) void stop();
};
