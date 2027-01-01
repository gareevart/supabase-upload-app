import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act, renderHook, waitFor} from '@testing-library/react';
import type {ReactNode} from 'react';
import {type Message, useChat, GenerationRetry} from '../useChat';

const mockGenerateText = jest.fn();
const mockGenerateTitle = jest.fn();
const mockInsert = jest.fn();
const mockUpdate = jest.fn();
const mockRpc = jest.fn();
let mockMessages: Message[] = [];
jest.mock('@/hooks/useChatCompletion', () => ({
  useChatCompletion: () => ({generateText:mockGenerateText,generateChatTitle:mockGenerateTitle,isGenerating:false}),
}));
jest.mock('@/hooks/use-toast', () => ({useToast: () => ({toast:jest.fn()})}));
jest.mock('@/lib/client-supabase', () => ({supabase:{
  from: (table:string) => table === 'chat_messages'
    ? {select:() => ({eq:() => ({order:async()=>({data:[...mockMessages],error:null})})}),insert:mockInsert}
    : {select:() => ({eq:() => ({maybeSingle:async()=>({data:{id:'chat-fixture',title:'Новый чат'},error:null})})}),update:mockUpdate},
  rpc: (...args:unknown[]) => mockRpc(...args),
}}));

it('retries an incomplete widget without duplicating the user message or asking for a generated title', async () => {
  mockMessages = [];
  mockInsert.mockImplementation(([message]:Message[]) => {
    const saved = {...message,id:message.role+'-fixture'};
    mockMessages.push(saved);
    return message.role === 'user'
      ? {select:() => ({single:async()=>({data:saved,error:null})})}
      : Promise.resolve({error:null});
  });
  mockUpdate.mockReturnValue({eq:async()=>({error:null})});
  mockRpc.mockResolvedValue({error:null});
  mockGenerateText.mockResolvedValueOnce({text:'',error:'Incomplete',retryMode:'widget'})
    .mockResolvedValueOnce({text:[
      '```widget',
      '<!--widget-manifest {"title":"Counter","permissions":[]}-->',
      '<html><body><button>0</button></body></html>',
      '```',
    ].join('\n')});
  const client = new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}});
  const wrapper = ({children}:{children:ReactNode}) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const {result,unmount} = renderHook(() => useChat('chat-fixture'),{wrapper});
  await waitFor(() => expect(result.current.chat?.id).toBe('chat-fixture'));
  let error: unknown;
  await act(async () => {
    try { await result.current.sendMessage.mutateAsync({content:'Build a widget',useWidgetMode:true,openAiModel:'gpt-6-luna'}); }
    catch (cause) { error = cause; }
  });
  expect(error).toBeInstanceOf(GenerationRetry);
  expect((error as GenerationRetry).mode).toBe('widget');
  expect(mockMessages.map(message=>message.role)).toEqual(['user']);
  await waitFor(() => expect(result.current.messages).toHaveLength(1));
  await act(async () => {
    await result.current.sendMessage.mutateAsync({content:'Build a widget',useWidgetMode:true,
      openAiModel:'gpt-6-luna',retryMessage:(error as GenerationRetry).userMessage});
  });
  expect(mockMessages.map(message=>message.role)).toEqual(['user','assistant']);
  expect(mockGenerateText.mock.calls[1][2]).toEqual([{role:'user',text:'Build a widget'}]);
  expect(mockGenerateText.mock.calls[1].slice(3)).toEqual(['widget','gpt-6-luna']);
  expect(mockGenerateTitle).not.toHaveBeenCalled();
  await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith({title:'Counter'}));
  unmount();client.clear();
});
