/** @jest-environment node */
import {spawnSync} from 'node:child_process';
import {linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {deflateSync} from 'node:zlib';
import {RUN_GUEST} from '../run-guest';
import {runCommand} from '../providers/run-session';

jest.mock('server-only', () => ({}), {virtual: true});

const linux = process.platform === 'linux' ? test : test.skip;
linux('builds isolated React TSX with Gravity UI and disk assets, caching only dependencies', () => {
  const home = mkdtempSync(join(tmpdir(), 'workspace-run-'));
  const root = 'примеры/my app';
  const disk = join(home, 'workspace', root);
  mkdirSync(join(disk, 'src'), {recursive: true});
  writeFileSync(join(disk, 'src', 'hero.png'), 'png-fixture');
  writeFileSync(join(disk, 'src', 'index.tsx'), 'must not be overwritten');
  symlinkSync(join(disk, 'src', 'index.tsx'), join(disk, 'src', 'link.png'));
  linkSync(join(disk, 'src', 'index.tsx'), join(disk, 'src', 'hardlink.png'));
  writeFileSync(join(disk, 'src', '.env.png'), 'sensitive');
  mkdirSync(join(home, 'other'));
  writeFileSync(join(home, 'other', 'private.png'), 'outside');
  symlinkSync(join(home, 'other'), join(disk, 'borrowed'), 'dir');
  const opts = {env: {...process.env, PATH: home + ':' + process.env.PATH}, timeout: 30_000, maxBuffer: 4 * 1024 ** 2};
  // Substitute just the network installer. Vite, React and Gravity UI are
  // the project's real dependencies and run through the production guest.
  const modules = join(process.cwd(), 'node_modules');
  writeFileSync(join(home, 'npm'), [
    '#!/usr/bin/env node',
    'const fs = require("node:fs");',
    'if (!process.argv.includes("--ignore-scripts")) process.exit(1);',
    'if (["src/link.png", "src/hardlink.png", "src/.env.png", "borrowed/private.png"].some(fs.existsSync)) process.exit(1);',
    'fs.appendFileSync(' + JSON.stringify(join(home, 'installs')) + ', "i");',
    'fs.mkdirSync("node_modules");',
    'for (const name of ["vite","react","react-dom","@gravity-ui"]) fs.symlinkSync(' +
      JSON.stringify(modules) + ' + "/" + name, "node_modules/" + name, "dir");',
  ].join('\n'), {mode: 0o700});
  const guest = RUN_GUEST.replaceAll('/home/sprite', home);
  const command = runCommand.map(arg => arg.replace('/home/sprite', home)
    .replace(deflateSync(RUN_GUEST).toString('base64'), deflateSync(guest).toString('base64')));
  const render = (title: string, version = 1, args: string[] = []) => {
    const files = [
      {name: root + '/package.json', content: JSON.stringify({version: '1.0.' + version, dependencies: {react: '18', vite: '6'}})},
      {name: root + '/index.html', content: '<div id="root"></div><script type="module" src="/src/index.tsx"></script>'},
      {name: root + '/src/index.tsx', content: title === 'Обновить' ? 'document.title = "Обновить"' : [
        'import React from "react"; import {createRoot} from "react-dom/client";',
        'import {Button, ThemeProvider} from "@gravity-ui/uikit";',
        'import "@gravity-ui/uikit/styles/styles.css"; import hero from "./hero.png";',
        'const label: string = ' + JSON.stringify(title) + ';',
        'createRoot(document.getElementById("root")!).render(<ThemeProvider theme="light"><Button>{label}</Button><img src={hero}/></ThemeProvider>);',
      ].join('\n')},
    ];
    const workspace = {entry: root + '/index.html', folders: ['примеры', root, root + '/src', root + '/borrowed'], files};
    return spawnSync(command[0], [...command.slice(1), ...args], {...opts, input: JSON.stringify({workspace, root}), encoding: 'utf8'});
  };
  try {
    const first = render('Запустить');
    expect(first.stderr).toMatch(/^\.*$/);
    expect(first.status).toBe(0);
    expect(first.stdout).toContain('Запустить');
    expect(first.stdout).toContain('g-button');
    expect(first.stdout).toContain('<style>');
    expect(first.stdout).toContain('data:image/png;base64,');
    expect(first.stdout).not.toContain('must not be overwritten');
    expect(render('Обновить').stdout).toContain('Обновить');
    expect(readFileSync(join(home, 'installs'), 'utf8')).toBe('i');
    expect(render('Обновить', 2).status).toBe(0);
    expect(readFileSync(join(home, 'installs'), 'utf8')).toBe('ii');
    // Same project files and manifest, but different local media and dependency cache.
    const sibling = join(home, 'workspace-second');
    const other = [sibling, join(home, '.workspace-vite-second')];
    mkdirSync(join(sibling, root, 'src'), {recursive: true});
    writeFileSync(join(sibling, root, 'src', 'hero.png'), 'second-image');
    const second = render('Second', 1, other);
    expect(second.status).toBe(0);
    expect(second.stdout).toContain(Buffer.from('second-image').toString('base64'));
    expect(second.stdout).not.toContain(Buffer.from('png-fixture').toString('base64'));
    expect(render('Обновить', 1, other).status).toBe(0);
    expect(readFileSync(join(home, 'installs'), 'utf8')).toBe('iii');
    expect(readFileSync(join(disk, 'src/index.tsx'), 'utf8')).toBe('must not be overwritten');
    expect(readdirSync(join(home, '.workspace-vite')).every(name => name.startsWith('deps-'))).toBe(true);
  } finally {
    rmSync(home, {recursive: true, force: true});
  }
}, 105_000);
