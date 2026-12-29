import {act, renderHook} from '@testing-library/react';
import {TextEncoder} from 'node:util';
import {useWorkspaceBackup} from '../useWorkspaceBackup';

const original = {fetch: globalThis.fetch, TextEncoder: globalThis.TextEncoder, AbortSignal: globalThis.AbortSignal};
afterEach(() => { Object.assign(globalThis, original); });

test.each([false, true])('undo before the next snapshot clears Saving without another upload (limited=%s)', async limited => {
  const workspace = {entry: '', files: [], folders: []};
  const backup = {workspace, archive: null, limited};
  const project = {backup, revision: 'aabbbccc-1111-4222-8333-444455556666'};
  const request = jest.fn().mockResolvedValue({ok: true, json: async () => ({owner: 'owner', project})});
  const signal = new AbortController().signal;
  // The test DOM lacks AbortSignal.any and timeout. The mock GET resolves immediately.
  Object.assign(globalThis, {fetch: request, TextEncoder, AbortSignal: {any: () => signal, timeout: () => signal}});
  const {result} = renderHook(() => useWorkspaceBackup(true));
  await act(async () => { await result.current.load(workspace, signal); });
  expect(result.current.cloud).toBe(true);
  act(() => result.current.markDirty());
  expect(result.current.status).toBe('saving');
  act(() => result.current.save(backup));
  expect(result.current.status).toBe(limited ? 'partial' : 'saved');
  expect(request).toHaveBeenCalledTimes(1);
});
