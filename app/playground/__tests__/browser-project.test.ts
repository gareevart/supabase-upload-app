import {serverProjectEdits} from '../browser-project';

test('mirrors a server rename, folder removal and edit using the mounted filesystem guards', () => {
  const before = {files: [{name: 'a/b/c', content: 'keep'}, {name: 'f', content: 'old'}], folders: ['a','a/b'], entry: 'f'};
  const after = {files: [{name: 'x/y/c', content: 'keep'}, {name: 'f', content: ''}], folders: ['x/y','x'], entry: 'f'};
  expect(serverProjectEdits(before, after)).toEqual([
    {kind: 'remove', directory: true, path: 'a', expected: ['a', 'a/b', 'a/b/c'], contents: {'a/b/c': 'keep'}},
    {kind: 'mkdir', path: 'x'}, {kind: 'mkdir', path: 'x/y'},
    {kind: 'write', path: 'x/y/c', before: null, content: 'keep'},
    {kind: 'write', path: 'f', before: 'old', content: ''},
  ]);
  expect(serverProjectEdits(after, {...after, entry: 'x/y/c'})).toEqual([]);
});

test('keeps the expected content when replacing a file by a directory', () => {
  const previous = {files: [{name: 'x', content: 'old'}], folders: [], entry: 'x'};
  expect(serverProjectEdits(previous, {files: [], folders: ['x'], entry: ''})).toEqual([
    {kind: 'remove', directory: false, path: 'x', before: 'old', expected: [], contents: {}},
    {kind: 'mkdir', path: 'x'},
  ]);
});
