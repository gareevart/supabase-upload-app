import {act, renderHook} from '@testing-library/react';
import {useState} from 'react';
import {TextEncoder} from 'node:util';
import type {Workspace} from '@/lib/playground/workspace';
import {useServerSync} from '../useServerSync';

const original = {fetch: globalThis.fetch, TextEncoder: globalThis.TextEncoder};
const request = jest.fn();
const response = (workspace: Workspace) => ({ok: true, json: async () => ({workspace})});
const reply = (workspace: Workspace) => request.mockResolvedValueOnce(response(workspace));
const changes = (i: number) => JSON.parse(request.mock.calls[i][1].body).changes;
function draft(source: Record<string, string>): Workspace {
  const files = Object.entries(source).map(([name, content]) => ({name, content}));
  return {files, folders: [], entry: files[0]?.name ?? ''};
}
function delayReply() {
  let finish!: (workspace: Workspace) => void;
  request.mockReturnValueOnce(new Promise(resolve => { finish = workspace => resolve(response(workspace)); }));
  return async (workspace: Workspace) => act(async () => { finish(workspace); });
}
const tick = async (ms = 0) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });

function setup(initial: Workspace, connected = true) {
  const apply = jest.fn(() => true);
  const hook = renderHook(({connected, blocked}) => {
    const [workspace, setWorkspace] = useState(initial);
    const sync = useServerSync(connected, {workspace, blocked, apply: next => {
      if (!apply()) return false;
      setWorkspace(next);
      return true;
    }});
    return {...sync, workspace, setWorkspace};
  }, {initialProps: {connected, blocked: false}});
  const edit = (next: Workspace) => act(() => hook.result.current.setWorkspace(next));
  return {...hook, edit, apply};
}

beforeEach(() => {
  jest.useFakeTimers();
  request.mockReset().mockImplementation(() => new Promise(() => {}));
  Object.assign(globalThis, {fetch: request, TextEncoder});
});
afterEach(() => {
  jest.useRealTimers();
  Object.assign(globalThis, original);
});

test('waits for the connection and editor, then uploads only eligible changes and imports terminal files', async () => {
  const local = draft({'.env': 'token', 'id_rsa': 'key', data: 'a\0b', app: 'local'});
  const {rerender, result, apply} = setup(local, false);
  expect(result.current.state).toBe('off');
  rerender({connected: true, blocked: true});
  await tick(9000);
  expect(result.current.state).toBe('paused');
  expect(request).not.toHaveBeenCalled();

  reply(draft({other: 'terminal'}));
  reply(draft({other: 'terminal', app: 'local'}));
  rerender({connected: true, blocked: false});
  await tick();
  expect(request).toHaveBeenCalledTimes(2);
  expect(request).toHaveBeenCalledWith('/api/workspace-linux/sprites/sync', expect.objectContaining({
    mode: 'same-origin', credentials: 'same-origin', method: 'POST', redirect: 'error', cache: 'no-store',
  }));
  expect(changes(0)).toEqual([]);
  expect(changes(1)).toEqual([{kind: 'file', path: 'app', before: null, after: 'local'}]);
  expect(apply).toHaveBeenCalledTimes(1);
  expect(result.current.workspace.files).toEqual([...local.files, {name: 'other', content: 'terminal'}]);
  expect(result.current.state).toBe('synced');
  await tick(2999);
  expect(request).toHaveBeenCalledTimes(2);
});

test('polls sequentially without flashing a busy state, ignores selection and applies remote deletions', async () => {
  const original = draft({one: '1', two: '2'});
  reply(original);
  const {result, edit} = setup(original);
  await tick();
  edit({...original, entry: 'two'});
  const finish = delayReply();
  await tick(2999);
  expect(request).toHaveBeenCalledTimes(1);
  await tick(9001);
  expect(request).toHaveBeenCalledTimes(2);
  expect(result.current.state).toBe('synced');
  await finish(draft({two: 'new'}));
  expect(result.current.workspace).toEqual(draft({two: 'new'}));
  expect(request).toHaveBeenCalledTimes(2);
});

test('debounces typing and rebases further edits on a write that also returns new remote files', async () => {
  const start = draft({a: 'start'});
  reply(start);
  const {result, edit} = setup(start);
  await tick();
  edit(draft({a: '1'}));
  await tick(300);
  edit(draft({a: '12'}));
  await tick(399);
  expect(request).toHaveBeenCalledTimes(1);
  reply(start);
  const finish = delayReply();
  await tick(1);
  expect(changes(2)).toEqual([{kind: 'file', path: 'a', before: 'start', after: '12'}]);
  edit(draft({a: '123'}));
  await tick(5000);
  expect(request).toHaveBeenCalledTimes(3);
  const acknowledged = draft({a: '12', b: 'added'});
  await finish(acknowledged);
  const latest = draft({a: '123', b: 'added'});
  expect(result.current.workspace).toEqual(latest);
  expect(result.current.state).toBe('syncing');
  reply(acknowledged);
  reply(latest);
  await tick(400);
  expect(changes(4)).toEqual([{kind: 'file', path: 'a', before: '12', after: '123'}]);
  expect(result.current.state).toBe('synced');
});

test('detects an edit during a snapshot and waits for an explicit retry after a conflict', async () => {
  const start = draft({a: 'start'});
  reply(start);
  const {result, edit, apply} = setup(start);
  await tick();
  const finish = delayReply();
  await tick(3000);
  edit(draft({a: 'local'}));
  const remote = draft({a: 'terminal'});
  await finish(remote);
  expect(result.current).toMatchObject({state: 'conflict', path: 'a', workspace: draft({a: 'local'})});
  expect(apply).not.toHaveBeenCalled();
  edit(remote);
  await tick(10_000);
  expect(request).toHaveBeenCalledTimes(2);
  reply(remote);
  act(() => result.current.retry());
  await tick();
  expect(result.current.state).toBe('synced');
  expect(request).toHaveBeenCalledTimes(3);
});

test('aborts on pause, disconnect and unmount and ignores late replies and timeouts', async () => {
  const finish = delayReply();
  const local = draft({a: 'local'});
  const {result, rerender, unmount, apply} = setup(local);
  rerender({connected: true, blocked: true});
  expect(request.mock.calls[0][1].signal.aborted).toBe(true);
  rerender({connected: true, blocked: false});
  rerender({connected: false, blocked: false});
  expect(request.mock.calls[1][1].signal.aborted).toBe(true);
  await finish(draft({b: 'late'}));
  await tick(65_000);
  expect(result.current.state).toBe('off');
  expect(apply).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(2);
  rerender({connected: true, blocked: false});
  unmount();
  expect(request.mock.calls[2][1].signal.aborted).toBe(true);
  expect(jest.getTimerCount()).toBe(0);
});

test.each([['conflict', 'conflict'], ['unsupported', 'unsupported'], ['offline', 'failed']])(
  'stops automatic requests after %s', async (error, state) => {
    request.mockResolvedValueOnce({ok: false, json: async () => ({error})});
    const {result, edit} = setup(draft({a: 'local'}));
    await tick();
    edit(draft({a: 'new'}));
    await tick(9000);
    expect(result.current.state).toBe(state);
    expect(request).toHaveBeenCalledTimes(1);
  },
);

test('fails closed if the server did not acknowledge the write or saving to the editor failed', async () => {
  reply(draft({}));
  reply(draft({a: 'unexpected'}));
  const local = draft({a: 'local'});
  const {result, apply} = setup(local);
  await tick();
  expect(result.current).toMatchObject({state: 'conflict', path: 'a', workspace: local});
  expect(apply).not.toHaveBeenCalled();
  reply(draft({a: 'local', b: 'new'}));
  apply.mockReturnValueOnce(false);
  act(() => result.current.retry());
  await tick();
  expect(result.current).toMatchObject({state: 'failed', workspace: local});
  expect(request).toHaveBeenCalledTimes(3);
});

test('rejects oversized input and combined drafts before overwriting either side', async () => {
  const limit = 'я'.repeat(1024 ** 2 / 2);
  const tooLarge = draft({big: limit + 'x'});
  const small = draft({a: 'x'});
  for (const [local, remote] of [[tooLarge, small], [small, tooLarge], [small, draft({big: limit})]]) {
    request.mockReset();
    reply(remote);
    const {result, apply, unmount} = setup(local);
    await tick();
    expect(result.current.state).toBe('unsupported');
    expect(apply).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(local === tooLarge ? 0 : 1);
    unmount();
  }
});

test('times out a stalled request and never applies its late response', async () => {
  const finish = delayReply();
  const {result, apply} = setup(draft({}));
  await tick(65_000);
  expect(request.mock.calls[0][1].signal.aborted).toBe(true);
  await finish(draft({a: 'late'}));
  expect(result.current.state).toBe('failed');
  expect(apply).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(1);
});

test('drops late responses and switches the sync destination when the project changes', async () => {
  const second = 'b4d99cd6-713f-4bb3-9914-f2935d1d9f4d';
  const apply = jest.fn(() => true);
  const finish = delayReply();
  const {rerender, result} = renderHook(({projectId}) => useServerSync(true, {
    workspace: draft({app: projectId}), blocked: false, apply,
  }, projectId), {initialProps: {projectId: 'default'}});
  reply(draft({}));
  reply(draft({app: second}));
  rerender({projectId: second});
  await tick();
  await finish(draft({other: 'from the first project'}));
  expect(request.mock.calls[0][1].signal.aborted).toBe(true);
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    '/api/workspace-linux/sprites/sync',
    '/api/workspace-linux/sprites/sync?projectId=' + second,
    '/api/workspace-linux/sprites/sync?projectId=' + second,
  ]);
  expect(changes(2)).toEqual([{kind: 'file', path: 'app', before: null, after: second}]);
  expect(apply).not.toHaveBeenCalled();
  expect(result.current.state).toBe('synced');
});
