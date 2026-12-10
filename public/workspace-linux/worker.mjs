import {createKernel, fetchRoutes, opfsAvailable} from './runtime/web.mjs';

const npmHost = 'npm.workspace.test';
const ubuntuHost = 'ubuntu.workspace.test';
const nodeHost = 'node.workspace.test';
const nodeArchive = 'node-v24.22.3-linux-arm64.tar.gz';
let vm, pty, installing, controller;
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
    referrerPolicy: 'no-referrer', signal: AbortSignal.any([request.signal, AbortSignal.timeout(30_000)]),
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

async function start() {
  try {
    if (typeof WebAssembly.Suspending !== 'function' || typeof WebAssembly.promising !== 'function') {
      say('unsupported');
      return;
    }
    controller = new AbortController();
    const runtime = new URL('./runtime/', import.meta.url);
    const opfs = await opfsAvailable();
    vm = await createKernel({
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
      if (!stopping) result.kind === 'halt' ? say('closed', true) : failure(new Error('Linux exited: ' + result.kind));
    });
    const identity = await vm.exec('/bin/cat', ['/etc/os-release'], {
      user: 'root', signal: controller.signal, maxBuffer: 4096,
    });
    if (identity.exitCode !== 0 || !/^ID=ubuntu$/m.test(identity.stdout)) {
      throw new Error('The Ubuntu guest did not boot.');
    }
    // The data disk is intentionally separate from Workspace editor files.
    pty = await vm.spawn('/bin/bash', ['--noprofile', '--norc', '-i'], {...terminalSize, user: 'root', signal: controller.signal, env: {
      PATH: '/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:/run/kw/bin:/root/.local/bin',
      PS1: 'ubuntu:\\w# ',
      npm_config_registry: 'http://' + npmHost + '/',
      npm_config_audit: 'false', npm_config_fund: 'false',
      npm_config_replace_registry_host: 'always',
    }});
    if (stopping) { await pty.close(); return; }
    say('ready', opfs ? 'OPFS' : 'IndexedDB');
    await pty.output.pipeTo(new WritableStream({write(bytes) {
      self.postMessage({type: 'output', detail: bytes});
    }}));
    if (!stopping) say('shell-ended');
  } catch (error) {
    if (!stopping) {
      await vm?.stop().catch(() => {});
      failure(error);
    }
  }
}

async function installNode() {
  if (!vm || stopping || installing) return;
  say('installing');
  installing = vm.exec('/bin/sh', ['-ec', [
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
  ].join('\n')], {user: 'root', signal: controller.signal, maxBuffer: 128 * 1024});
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
  stopping = true;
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

self.onmessage = ({data}) => {
  if (data.type === 'start' && !controller) void start();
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
  if (data.type === 'install-node') void installNode();
  if (data.type === 'sync' && vm && !stopping) void vm.sync().catch(() => {});
  if (data.type === 'stop' && !stopping) void stop();
};
