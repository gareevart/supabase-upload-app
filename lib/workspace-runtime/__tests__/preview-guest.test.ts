/** @jest-environment node */
import {spawn, spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {PREVIEW_GUEST} from '../preview-guest';
import {SYNC_ROOT} from '../sync-guest';

const linux = process.platform === 'linux' ? test : test.skip;

linux('bundles the active nested Vite app and its public images without creating dist', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'vite-preview-'));
  const project = join(workspace, 'примеры', 'app 1.0');
  const modules = join(project, 'node_modules');
  mkdirSync(modules, {recursive: true});
  for (const name of ['vite', 'react', 'react-dom']) {
    symlinkSync(dirname(require.resolve(name + '/package.json')), join(modules, name), 'dir');
  }
  mkdirSync(join(project, 'public'));
  const put = (path: string, data: string) => writeFileSync(join(project, path), data);
  put('index.html', '<div id="root"></div><script type="module" src="/src.jsx"></script>');
  put('src.jsx', [
    'import React from "react"; import {createRoot} from "react-dom/client";',
    'import "./style.css"; import icon from "/vite.svg";',
    'createRoot(document.getElementById("root")).render(<p>Привет<img src={icon}/><svg><use href="/icons.svg#logo"/></svg></p>)',
  ].join('\n'));
  put('style.css', 'body { color: green }');
  put('public/vite.svg', '<svg xmlns="http://www.w3.org/2000/svg"><path d="M1 2"/></svg>');
  put('public/icons.svg', '<svg><symbol id="logo"><circle r="2"/></symbol></svg>');
  const vite = spawn(process.execPath, [join(modules, 'vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '0'], {
    cwd: project, env: {...process.env, NO_COLOR: '1'},
  });
  try {
    const port = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Vite startup timed out')), 10_000);
      vite.once('error', reject);
      vite.once('exit', () => { clearTimeout(timer); reject(new Error('Vite exited')); });
      vite.stdout.on('data', chunk => {
        const address = chunk.toString().match(/127\.0\.0\.1:(\d+)/);
        if (address) { clearTimeout(timer); resolve(address[1]); }
      });
    });
    const capture = (root: string, ...scoped: string[]) => spawnSync(process.execPath, ['--input-type=module', '-', ...scoped], {
      input: PREVIEW_GUEST.replace(SYNC_ROOT, root).replace('port = 5173', 'port = ' + port),
      encoding: 'utf8', timeout: 12_000, maxBuffer: 3 * 1024 * 1024,
    });
    expect(capture(project + '/public').status).toBe(70);
    expect(capture(workspace, project + '/public').status).toBe(70);
    const {status, stdout, stderr} = capture(project + '/public', workspace);
    expect(stderr).toBe('');
    expect(status).toBe(0);
    expect(stdout).toContain('Привет');
    expect(stdout).toContain('<script type="module">');
    expect(stdout).toContain('<style>');
    expect(stdout).toContain('data:image/svg+xml;base64,');
    expect(stdout).toContain('#logo');
    expect(stdout).toContain('<symbol id="logo">');
    expect(stdout).not.toMatch(/\/assets\/|\/icons\.svg|\/vite\.svg|\/@vite\/client/);
    expect(existsSync(join(project, 'dist'))).toBe(false);
    put('src.jsx', 'this is invalid jsx <');
    expect(capture(workspace).status).toBe(72);
  } finally {
    vite.kill();
    rmSync(workspace, {recursive: true, force: true});
  }
}, 35_000);
