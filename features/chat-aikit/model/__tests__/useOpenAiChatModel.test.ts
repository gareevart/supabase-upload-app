import {act, renderHook, waitFor} from '@testing-library/react';
import {useOpenAiChatModel} from '../useOpenAiChatModel';

beforeEach(() => localStorage.clear());

it('saves a selection per user and chat and restores it on reopening', async () => {
  const {result, rerender, unmount} = renderHook(
    ({owner, chat}) => useOpenAiChatModel(owner, chat, 'gpt-5-mini'),
    {initialProps: {owner: 'alice', chat: 'chat-1'}},
  );
  await waitFor(() => expect(result.current.loaded).toBe(true));
  act(() => result.current.saveModel('gpt-4.1-mini'));
  expect(result.current.model).toBe('gpt-4.1-mini');

  rerender({owner: 'alice', chat: 'chat-2'});
  await waitFor(() => expect(result.current.loaded).toBe(true));
  expect(result.current.model).toBeUndefined();
  rerender({owner: 'bob', chat: 'chat-1'});
  await waitFor(() => expect(result.current.loaded).toBe(true));
  expect(result.current.model).toBeUndefined();
  unmount();

  const reopened = renderHook(() => useOpenAiChatModel('alice', 'chat-1', 'gpt-5-mini'));
  await waitFor(() => expect(reopened.result.current.loaded).toBe(true));
  expect(reopened.result.current.model).toBe('gpt-4.1-mini');
});
