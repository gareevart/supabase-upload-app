/** @jest-environment node */
import {deflateRawSync} from 'node:zlib';
import {downloadWorkspace, importWorkspace} from '../project-transfer';
import {projectZip} from '@/lib/playground/project-transfer-zip';

const fromZip = (archive: BlobPart) => importWorkspace(new File([archive], 'my project.zip'));
const file = (path: string, content = 'test') => ({path, content});
const sha = 'a'.repeat(40);
const tree = 'b'.repeat(40);
const repo = 'https://github.com/example/demo';
const commitResponse = () => Response.json([{sha, commit: {tree: {sha: tree}}}]);

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it('downloads a portable ZIP and imports UTF-8, the BOM, CRLF, empty files and empty folders intact', async () => {
  const link = {href: '', download: '', click: jest.fn(), remove: jest.fn()};
  const create = jest.spyOn(URL, 'createObjectURL').mockReturnValue('blob:file');
  const revoke = jest.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  jest.useFakeTimers();
  Object.defineProperty(globalThis, 'document', {
    configurable: true, value: {createElement: () => link, body: {append: jest.fn()}},
  });
  try {
    await downloadWorkspace('моё / демо', {
      entry: 'index.html', folders: ['src', 'src/тест', 'dist', '.git', 'node_modules'],
      files: [
        {name: 'index.html', content: '\uFEFFПривет 🌏\r\n'}, {name: 'src/empty.ts', content: ''},
        {name: 'node_modules/a.ts', content: 'library'}, {name: 'src/.env.local', content: 'secret'},
        {name: 'id_rsa', content: 'private'}, {name: '.npmrc', content: 'secret'},
      ],
    });
    expect(link.download).toBe('моё _ демо.zip');
    expect(link.click).toHaveBeenCalledTimes(1);
    expect(link.remove).toHaveBeenCalledTimes(1);
    const archive = create.mock.calls[0][0];
    if (!(archive instanceof Blob)) throw new Error('Expected a ZIP Blob');
    expect(archive.type).toBe('application/zip');
    await expect(fromZip(archive)).resolves.toEqual({
      entry: 'index.html', folders: ['src', 'src/тест'],
      files: [{name: 'index.html', content: '\uFEFFПривет 🌏\r\n'}, {name: 'src/empty.ts', content: ''}],
    });
    jest.advanceTimersByTime(30_000);
    expect(revoke).toHaveBeenCalledWith('blob:file');
  } finally {
    Reflect.deleteProperty(globalThis, 'document');
  }
});

it('restores implicit parent directories, excludes generated/private files and selects the source entry', async () => {
  const archive = projectZip([file('README'), file('src/App.tsx'), file('src/icons/+add.svg'),
    file('docs/Dist/ignored'), file('secret.key'), file('.git/config'), file('NODE_MODULES/lib.js'), file('.env.production')]);
  await expect(fromZip(archive)).resolves.toEqual({
    folders: ['src', 'src/icons'], entry: 'src/App.tsx',
    files: ['README', 'src/App.tsx', 'src/icons/+add.svg'].map(name => ({name, content: 'test'})),
  });
  await expect(fromZip(projectZip([]))).resolves.toEqual({entry: '', files: [], folders: []});
  await expect(fromZip(projectZip([{path: 'empty'}]))).resolves.toEqual({entry: '', files: [], folders: ['empty']});
});

it.each([
  [file('../evil.ts')], [file('src/../outside')], [file('/root')], [file('C:\\x')],
  [file('src//x')], [file('a'), file('A')], [file('x'), file('x')], [file('dir'), file('dir/file.txt')],
  [file('x', 'a\0b')], [file('x.png')], [file('x', 'version https://git-lfs.github.com/spec/v1')],
])('does not partially import invalid paths, duplicate files, binary or LFS content (case %#)', async (...entries) => {
  await expect(fromZip(projectZip(entries))).rejects.toThrow('unsupportedFiles');
});

it('rejects invalid and corrupted archives, symlinks, and inconsistent local and central names', async () => {
  await expect(fromZip('not a ZIP')).rejects.toThrow('invalidArchive');
  const raw = new Uint8Array(await projectZip([file('x')]).arrayBuffer());
  const central = 31 + 4;
  raw[31] ^= 1;
  await expect(fromZip(raw)).rejects.toThrow('invalidArchive');
  raw[31] ^= 1;
  raw[30] ^= 1;
  await expect(fromZip(raw)).rejects.toThrow('invalidArchive');
  raw[30] ^= 1;
  raw[central + 41] = 0xa0;
  await expect(fromZip(raw)).rejects.toThrow('unsupportedFiles');
});

it('rejects oversize inputs, total contents over 1 MiB and excess file and folder counts', async () => {
  await expect(fromZip(new Uint8Array(4 * 1024 ** 2 + 1))).rejects.toThrow('projectTooLarge');
  await expect(fromZip(projectZip([file('a', 'x'.repeat(1024 ** 2)), file('b')]))).rejects.toThrow('projectTooLarge');
  const list = Array.from({length: 101}, (_, i) => file(String(i)));
  await expect(fromZip(projectZip(list))).rejects.toThrow('projectTooLarge');
  await expect(fromZip(projectZip(list.map(({path}) => ({path}))))).rejects.toThrow('projectTooLarge');
});

it('reads DEFLATE and stops when a forged entry exceeds its declared output size', async () => {
  const content = 'x'.repeat(95000);
  const stored = Buffer.from(await projectZip([file('x', content)]).arrayBuffer());
  const compressed = deflateRawSync(content);
  const offset = 31 + compressed.length;
  const data = Buffer.concat([stored.subarray(0, 31), compressed, stored.subarray(31 + content.length)]);
  data.writeUInt32LE(offset, data.length - 6);
  data.writeUInt16LE(8, 8);
  data.writeUInt16LE(8, offset + 10);
  data.writeUInt32LE(compressed.length, 18);
  data.writeUInt32LE(compressed.length, offset + 20);
  expect((await fromZip(data)).files[0].content).toBe(content);
  data.writeUInt32LE(1, 22);
  data.writeUInt32LE(1, offset + 24);
  await expect(fromZip(data)).rejects.toThrow('projectTooLarge');
});

it('imports only eligible files from a pinned GitHub revision with no credentials', async () => {
  const request = jest.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(commitResponse())
    .mockResolvedValueOnce(Response.json({truncated: false, tree: [
      {path: 'src', type: 'tree'}, {path: 'src/file #1.ts', type: 'blob', mode: '100644', size: 2},
      {path: 'node_modules/main.js', type: 'blob', mode: '100644', size: 3000000},
      {path: '.env', type: 'blob', mode: '100644', size: 100},
    ]})).mockResolvedValueOnce(new Response('ok'));
  await expect(importWorkspace(repo + '.git')).resolves.toEqual({
    entry: 'src/file #1.ts', folders: ['src'], files: [{name: 'src/file #1.ts', content: 'ok'}],
  });
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    'https://api.github.com/repos/example/demo/commits?per_page=1',
    'https://api.github.com/repos/example/demo/git/trees/' + tree + '?recursive=1',
    'https://raw.githubusercontent.com/example/demo/' + sha + '/src/file%20%231.ts',
  ]);
  for (const [, init] of request.mock.calls) {
    expect(init).toMatchObject({redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer'});
    expect(init?.headers).toBeUndefined();
  }
});

it('does not contact arbitrary URLs or import a truncated tree, symlinks or oversized blobs', async () => {
  const request = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected network request'));
  for (const bad of ['https://elsewhere.test/a/b', repo + '/tree/main', repo + '?token=bad']) {
    await expect(importWorkspace(bad)).rejects.toThrow('githubUnavailable');
  }
  expect(request).not.toHaveBeenCalled();
  for (const [listing, error] of [
    [{tree: [], truncated: true}, 'projectTooLarge'],
    [{tree: [{type: 'blob', mode: '120000', size: 1, path: 'link'}]}, 'unsupportedFiles'],
    [{tree: [{type: 'blob', mode: '100644', size: 2 ** 22, path: 'file.js'}]}, 'projectTooLarge'],
  ] as const) {
    request.mockResolvedValueOnce(commitResponse()).mockResolvedValueOnce(Response.json(listing));
    await expect(importWorkspace(repo)).rejects.toThrow(error);
  }
  expect(request).toHaveBeenCalledTimes(6);
  request.mockResolvedValueOnce(new Response('private', {status: 404}));
  await expect(importWorkspace(repo)).rejects.toThrow('githubUnavailable');
});
