import {renderHook, waitFor} from '@testing-library/react';
import {authFetch} from '@/lib/auth-fetch';
import {useOpenAiChatCatalog} from '../useOpenAiChatCatalog';

jest.mock('@/lib/auth-fetch', () => ({authFetch: jest.fn()}));
const fetchMock = jest.mocked(authFetch);
const catalog = (models: string[], defaultModel: string | null) =>
  ({ok:true, json:async () => ({models, defaultModel})}) as Response;

beforeEach(() => fetchMock.mockReset());

it('filters the catalog and does not expose models from the last signed-in account', async () => {
  fetchMock.mockResolvedValueOnce(catalog(['gpt-6-luna', 'gpt-live-1.1'], 'gpt-6-luna'))
    .mockResolvedValueOnce(catalog(['gpt-6.3-astra'], null));
  const {result, rerender} = renderHook(({owner}) => useOpenAiChatCatalog(owner, 'revision'), {initialProps: {owner:'a'}});
  await waitFor(() => expect(result.current.catalog).toEqual({models:['gpt-6-luna'], defaultModel:'gpt-6-luna'}));
  rerender({owner:'b'});
  expect(result.current.catalog).toBeNull();
  await waitFor(() => expect(result.current.catalog).toEqual({models:['gpt-6.3-astra'], defaultModel:null}));
});
