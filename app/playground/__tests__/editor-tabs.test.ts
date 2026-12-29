import {reconcileTabs, restoreTabs} from '../editor-tabs';

const project = (...names: string[]) => ({
  files: names.map(name => ({name, content: ''})), folders: [], entry: names[0] ?? '',
});

it('restores only existing paths, deduplicates them and preserves an explicitly empty list', () => {
  const workspace = project('main.ts', 'a.ts', 'b.ts');
  expect(restoreTabs({paths: ['b.ts', 'gone.ts', 'a.ts', 'b.ts'], active: 'gone.ts'}, workspace))
    .toEqual({paths: ['b.ts', 'a.ts'], active: 'b.ts'});
  expect(restoreTabs({paths: [], active: ''}, workspace)).toEqual({paths: [], active: ''});
});

it('falls back to the entry for stale or malformed storage', () => {
  const workspace = project('main.ts', 'a.ts');
  for (const saved of [null, 5, {paths: [1], active: ''}, {paths: ['gone.ts'], active: 'gone.ts'}]) {
    expect(restoreTabs(saved, workspace)).toEqual({paths: ['main.ts'], active: 'main.ts'});
  }
});

it('does not open files created by a terminal or re-open closed files on sync', () => {
  const next = project('generated.ts', 'a.ts', 'b.ts', 'other.ts');
  expect(reconcileTabs(['a.ts', 'removed.ts', 'b.ts'], 'removed.ts', next))
    .toEqual({paths: ['a.ts', 'b.ts'], active: 'b.ts'});
  expect(reconcileTabs(['removed.ts'], 'removed.ts', next)).toEqual({paths: [], active: ''});
  expect(reconcileTabs([], '', next)).toEqual({paths: [], active: ''});
});

it('moves open files with their folder without changing a similar prefix', () => {
  const paths = ['src/a.ts', 'src/sub/b.ts', 'src2/c.ts'];
  const moved = ['app/src/a.ts', 'app/src/sub/b.ts', 'src2/c.ts'];
  expect(reconcileTabs(paths, paths[1], project(...moved), {
    kind: 'rename', path: 'src', to: 'app/src', directory: true,
  })).toEqual({paths: moved, active: moved[1]});
});
