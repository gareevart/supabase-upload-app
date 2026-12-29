import {act, renderHook} from '@testing-library/react';
import {TextEncoder} from 'node:util';
import {PREVIEW_PREFIX} from '@/lib/workspace-runtime/preview-document';
import {useProjectPreview} from '../useProjectPreview';

const original = {fetch: globalThis.fetch, TextEncoder: globalThis.TextEncoder};
afterEach(() => { Object.assign(globalThis, original); });

test('prevents showing another project’s build at the same relative path', async () => {
  const second = 'b4d99cd6-713f-4bb3-9914-f2935d1d9f4d';
  const response = {ok: true, json: async () => ({html: PREVIEW_PREFIX + '<p>First</p>'})};
  const request = jest.fn().mockResolvedValueOnce(response).mockResolvedValueOnce({ok: false, json: async () => ({})});
  Object.assign(globalThis, {fetch: request, TextEncoder});
  const workspace = {
    entry: 'index.html', folders: [], files: [
      {name: 'index.html', content: '<h1>Hello</h1>'},
      {name: 'package.json', content: '{"dependencies":{"react":"19","vite":"8"}}'},
    ],
  };
  const {result, rerender} = renderHook(({id}) => useProjectPreview('owner', id), {initialProps: {id: 'default'}});
  await act(async () => { await result.current.run(workspace, ''); });
  expect(result.current.build?.result?.html).toContain('First');
  rerender({id: second});
  expect(result.current.build).toBeUndefined();
  await act(async () => { await result.current.run(workspace, ''); });
  expect(request.mock.calls[1][0]).toBe('/api/workspace-linux/sprites/run?projectId=' + second);
  expect(result.current.build?.error).toBe('projectRunFailed');
  expect(result.current.build?.result).toBeUndefined();
});
