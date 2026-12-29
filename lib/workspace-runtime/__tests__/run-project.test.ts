/** @jest-environment node */
import {joinPath, parseWorkspaceDraft, type Workspace} from '../../playground/workspace';
import {buildSnapshot, isReactProject, reactProjectRoot} from '../run-project';

function project(root = ''): Workspace {
  const entry = joinPath(root, 'main.tsx');
  return {
    folders: root ? [root] : [],
    entry,
    files: [
      {name: joinPath(root, 'package.json'), content: '{"dependencies":{"react":"19"},"devDependencies":{"vite":"8"}}'},
      {name: joinPath(root, 'index.html'), content: '<main></main>'},
      {name: entry, content: 'export default function App() { return <div />; }'},
    ],
  };
}

test('detects the nearest React app without requiring any package script', () => {
  const workspace = project();
  const child = project('ui');
  workspace.folders.push(...child.folders);
  workspace.files.push(...child.files);
  expect(reactProjectRoot(workspace, null)).toBe('');
  expect(reactProjectRoot(workspace, 'ui')).toBe('ui');
  workspace.entry = child.entry;
  expect(reactProjectRoot(workspace, null)).toBe('ui');
  child.files[0].content = '{}';
  expect(reactProjectRoot(workspace, null)).toBeNull();
});

test('requires an index, valid dependencies and a permitted project path', () => {
  for (const content of ['{', 'null', '{"dependencies":{"react":"19"}}', '{"devDependencies":{"react":" ","vite":"8"}}']) {
    const workspace = project();
    workspace.files[0].content = content;
    expect(isReactProject(workspace, '')).toBe(false);
  }
  const workspace = project();
  workspace.files.splice(1, 1);
  expect(isReactProject(workspace, '')).toBe(false);
  for (const root of ['../bad', '.git', 'ui/node_modules/demo']) {
    expect(isReactProject(project(root), root)).toBe(false);
  }
});

test('prefers an open standalone script or HTML file and never guesses between multiple apps', () => {
  const workspace = project('ui');
  for (const entry of ['main.js', 'index.html', 'main.py', 'ui/demo.py']) {
    workspace.files.push({name: entry, content: ''});
    expect(reactProjectRoot({...workspace, entry}, null)).toBeNull();
  }
  workspace.entry = 'README.md';
  workspace.files.push({name: workspace.entry, content: ''});
  expect(reactProjectRoot(workspace, null)).toBe('ui');
  workspace.folders.push('other');
  workspace.files.push(...project('other').files);
  expect(reactProjectRoot(workspace, null)).toBeNull();
  expect(reactProjectRoot(workspace, 'other')).toBe('other');
});

test('sends only selected project text, keeping required parent folders and omitting neighboring and excluded files', () => {
  const workspace = project('apps/ui');
  const expected = {...workspace, entry: 'apps/ui/index.html', folders: ['apps', 'apps/ui']};
  const result = buildSnapshot({
    entry: 'apps/other.ts',
    folders: [...expected.folders, 'apps/ui-old', 'apps/ui/dist'],
    files: [
      ...workspace.files,
      ...['apps/other.ts', 'apps/ui-old/entry.ts', 'apps/ui/.env.secret', 'apps/ui/dist/index.html']
        .map(name => ({name, content: 'ignored'})),
      {name: 'apps/ui/file.bin', content: '\0'},
    ],
  }, 'apps/ui');
  expect(parseWorkspaceDraft(result)).toEqual(expected);
});
