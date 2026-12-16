/** @jest-environment node */
import {NextRequest} from 'next/server';
import {createServerClient} from '@supabase/ssr';
import {readPersonalOpenAiKey} from '@/lib/openai-chat';
import {GET} from '../route';

jest.mock('@supabase/ssr', () => ({createServerClient:jest.fn()}));
jest.mock('@/lib/openai-chat', () => ({
  ...jest.requireActual('@/lib/openai-chat'),
  readPersonalOpenAiKey:jest.fn(),
}));

it('uses the authenticated owner and sends compatible model IDs only', async () => {
  jest.mocked(createServerClient).mockReturnValue({
    auth:{getUser:async () => ({data:{user:{id:'alice'}},error:null})},
  } as unknown as ReturnType<typeof createServerClient>);
  jest.mocked(readPersonalOpenAiKey).mockResolvedValue('owner-private-key');
  const network = jest.spyOn(globalThis,'fetch').mockResolvedValue(Response.json({
    data:[{id:'gpt-6-luna'},{id:'gpt-6.3-astra'},{id:'gpt-live-1.1'},{id:'gpt-5-mini'}],
  }));
  try {
    const result = await GET(new NextRequest('https://gareev.work/api/openai-key/models?owner=bob'));
    expect(readPersonalOpenAiKey).toHaveBeenCalledWith('alice');
    expect(network).toHaveBeenCalledWith('https://api.openai.com/v1/models',
      expect.objectContaining({headers:{Authorization:'Bearer owner-private-key'}}));
    expect(await result.json()).toEqual({models:['gpt-6-luna','gpt-6.3-astra'], defaultModel:'gpt-6-luna'});
    expect(result.headers.get('cache-control')).toBe('private, no-store');
  } finally {network.mockRestore();}
});
