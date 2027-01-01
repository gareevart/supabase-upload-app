/** @jest-environment node */
import sharp from 'sharp';
import {get} from '@vercel/blob';
import {chatFileUrl} from '@/lib/chat-attachments';
import {createClient} from '@supabase/supabase-js';
import {encryptOpenAiKey, openAiKeyConfig} from '@/lib/openai-key-encryption';
import {POST} from '../route';
import {WIDGET_GENERATION_REMINDER, WIDGET_GENERATION_SYSTEM_PROMPT} from '@/lib/widgetPrompt';
import {parseMessageSegments} from '@/features/widget-runtime/lib/parseWidgetBlock';

jest.mock('@vercel/blob', () => ({get: jest.fn()}));
jest.mock('@supabase/supabase-js', () => ({createClient: jest.fn()}));

const widgetContent = ['```widget', '<!--widget-manifest {"title":"Counter","permissions":[]}-->',
  '<!DOCTYPE html><html><body>0</body></html>', '```'].join('\n');

const secretA = 'sk-proj-credential-alice-only';
const secretB = 'sk-proj-credential-bob-only';
const select = jest.fn(), eq = jest.fn(), from = jest.fn();
const env = {...process.env};
let network: jest.SpyInstance;
function call(owner: string, extra = {}) {
  return POST(new Request('https://gareev.work/api/generate-text', {
    method: 'POST', headers: {authorization: 'Bearer ' + owner, 'content-type': 'application/json'},
    body: JSON.stringify({prompt:'Hello', model:'deepseek-flash', ...extra}),
  }));
}

beforeEach(() => {
  jest.resetAllMocks();
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'db-service-key';
  process.env.OPENAI_KEY_ENCRYPTION_SECRET = 'a2'.repeat(32);
  process.env.OPENAI_BYOK_MODEL = 'gpt-6-luna';
  process.env.DEEPSEEK_API_KEY = 'deepseek-test-key';
  const records: Record<string, string> = {
    alice: encryptOpenAiKey(secretA, 'alice', openAiKeyConfig()!),
    bob: encryptOpenAiKey(secretB, 'bob', openAiKeyConfig()!),
  };
  eq.mockImplementation((_field, uid) => ({maybeSingle: async () => ({
    data: records[uid] ? {encrypted_key: records[uid]} : null, error: null,
  })}));
  select.mockReturnValue({eq});
  from.mockReturnValue({select});
  (createClient as jest.Mock).mockImplementation((_url, token, opts) => {
    if (token === 'db-service-key') return {from};
    return {auth: {getUser: async () => {
      const owner = opts.global.headers.Authorization.slice(7);
      return {data: {user: owner === 'invalid' ? null : {id: owner}}, error:null};
    }}};
  });
  network = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url) => String(url).endsWith('/v1/models')
    ? Response.json({data: [{id: 'gpt-6-luna'}, {id: 'gpt-6.3-astra'}, {id: 'gpt-live-1.1'}]})
    : Response.json({
    choices: [{message:{content:'Fixture answer'}}],
    usage: {prompt_tokens:22, completion_tokens:8, total_tokens:30},
  }));
});

afterEach(() => {
  network.mockRestore();
  process.env = {...env};
});

it('uses only the signed-in user key and the server-configured OpenAI model for ordinary chat', async () => {
  const response = await call('alice', {user_id:'bob', apiKey:secretB});
  expect(await response.json()).toMatchObject({text:'Fixture answer', metadata:{provider:'openai', model:'gpt-6-luna'}, usage:{totalTokens:30}});
  expect(from).toHaveBeenCalledWith('user_openai_keys');
  expect(eq).toHaveBeenCalledWith('user_id', 'alice');
  expect(network).toHaveBeenCalledTimes(2);
  expect(network.mock.calls[0][1].headers.Authorization).toBe('Bearer ' + secretA);
  const [url, options] = network.mock.calls[1];
  expect(url).toBe('https://api.openai.com/v1/chat/completions');
  expect(options).toMatchObject({redirect:'error', headers:{Authorization:'Bearer ' + secretA}});
  expect(JSON.parse(options.body)).toMatchObject({model:'gpt-6-luna', store:false, max_completion_tokens:4096});
  expect(options.body).not.toContain(secretB);
});

it('uses the selected OpenAI model and rejects unsupported models before sending a request', async () => {
  const response = await call('alice', {openAiModel: 'gpt-4.1-mini'});
  expect((await response.json()).metadata).toEqual({provider: 'openai', model: 'gpt-4.1-mini'});
  expect(JSON.parse(network.mock.calls[0][1].body).model).toBe('gpt-4.1-mini');

  const invalid = await call('alice', {openAiModel: 'unsupported-model'});
  expect(invalid.status).toBe(400);
  expect(network).toHaveBeenCalledTimes(1);
});

it.each([false, true])('uses DeepSeek without a personal key, widget mode %s', async (widgetMode) => {
  if (widgetMode) network.mockResolvedValue(Response.json({choices:[{message:{content:widgetContent},finish_reason:'stop'}]}));
  const response = await call('no-key', {widgetMode});
  expect((await response.json()).metadata.provider).toBe('deepseek');
  expect(eq).toHaveBeenCalledWith('user_id', 'no-key');
  expect(network).toHaveBeenCalledTimes(1);
  const [url, options] = network.mock.calls[0];
  expect(url).toBe('https://api.deepseek.com/chat/completions');
  expect(options.headers.Authorization).toBe('Bearer deepseek-test-key');
  expect(JSON.parse(options.body).max_tokens).toBe(widgetMode ? 16384 : 4096);
});

it.each([
  {widgetMode: true},
  {prompt: 'Сделай виджет счётчика'},
  {messageContext: [{role:'user', text:'Create a counter widget'}]},
])('preserves the selected OpenAI model and widget format for %j', async (requestFields) => {
  const fixture = [
    'A counter.',
    '```widget',
    '<!--widget-manifest {"title":"Counter","permissions":[]}-->',
    '<!DOCTYPE html><html><body>0</body></html>',
    '```',
  ].join('\n');
  network.mockResolvedValue(Response.json({choices: [{message: {content:fixture}}]}));
  const response = await call('alice', {...requestFields, openAiModel:'gpt-4.1-mini'});
  expect(response.status).toBe(200);
  const data = await response.json();
  expect(data.metadata).toEqual({provider:'openai', model:'gpt-4.1-mini'});
  expect(eq).toHaveBeenCalledWith('user_id', 'alice');
  expect(network).toHaveBeenCalledTimes(1);
  const [url, options] = network.mock.calls[0];
  expect(url).toBe('https://api.openai.com/v1/chat/completions');
  expect(options.headers.Authorization).toBe('Bearer ' + secretA);
  const payload = JSON.parse(options.body);
  expect(payload).toMatchObject({model:'gpt-4.1-mini', store:false, max_completion_tokens:16384});
  expect(payload.messages[0]).toEqual({role:'system', content:WIDGET_GENERATION_SYSTEM_PROMPT.trim()});
  expect(payload.messages.at(-1)).toEqual({role:'system', content:WIDGET_GENERATION_REMINDER});
  expect(parseMessageSegments(data.text)).toContainEqual({type:'widget', widget:{
    html: expect.stringContaining('<!DOCTYPE html>'), manifest:{title:'Counter', permissions:[]},
  }});
});

it('uses the existing OpenAI catalog default when widget mode has no selected model', async () => {
  network.mockResolvedValueOnce(Response.json({data:[{id:'gpt-6-luna'}]}));
  network.mockResolvedValueOnce(Response.json({choices:[{message:{content:widgetContent},finish_reason:'stop'}]}));
  const response = await call('alice', {widgetMode:true});
  expect((await response.json()).metadata).toEqual({provider:'openai', model:'gpt-6-luna'});
  expect(network.mock.calls.map(([url]) => url)).toEqual([
    'https://api.openai.com/v1/models', 'https://api.openai.com/v1/chat/completions',
  ]);
});

it.each([false, true])('does not silently switch providers with a rejected key, widget mode %s', async (widgetMode) => {
  network.mockResolvedValue(Response.json({error:secretA}, {status:401}));
  const response = await call('alice', {openAiModel: 'gpt-6-luna', widgetMode});
  expect(response.status).toBe(422);
  expect(await response.json()).toEqual({errorCode:'openaiInvalidKey'});
  expect(network).toHaveBeenCalledTimes(1);
});

it('does not forward another user key if a ciphertext is attached to the wrong account', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  eq.mockReturnValue({maybeSingle: async () => ({
    data: {encrypted_key: encryptOpenAiKey(secretB, 'bob', openAiKeyConfig()!)}, error:null,
  })});
  const response = await call('alice');
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({errorCode:'openaiCredentialUnavailable'});
  expect(network).not.toHaveBeenCalled();
  expect(warn).toHaveBeenCalledWith('[openai-key:read]', {step: 'decrypt'});
  warn.mockRestore();
});

it('logs the failure stage without exposing database errors or credentials', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  eq.mockReturnValue({maybeSingle: async () => ({data: null, error: {message: secretA}})});
  const response = await call('alice');
  expect(response.status).toBe(503);
  expect(warn).toHaveBeenCalledWith('[openai-key:read]', {step: 'database_read'});
  expect(JSON.stringify(warn.mock.calls)).not.toContain(secretA);
  warn.mockRestore();
});

it('never reads a provider key for an unauthenticated request', async () => {
  expect((await call('invalid')).status).toBe(401);
  expect(eq).not.toHaveBeenCalled();
  expect(network).not.toHaveBeenCalled();
});

it.each([
  [403, 'insufficient_permissions', 'insufficient_permissions'],
  [404, 'model_not_found', 'model_not_found'],
  [403, secretA, 'unknown'],
  [403, 'ip_not_authorized', 'unknown'],
])('logs only a safe OpenAI access reason for status %s', async (status, code, expected) => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    network.mockResolvedValue(Response.json({error: {
      code, message: code === 'ip_not_authorized' ? secretA.repeat(1024) : secretA,
    }}, {status}));
    const response = await call('alice', {openAiModel: 'gpt-4.1-mini'});
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({errorCode: 'openaiModelAccess'});
    expect(warn).toHaveBeenCalledWith('[openai-chat:access]', {status, providerCode: expected});
    expect(JSON.stringify(warn.mock.calls)).not.toContain(secretA);
    expect(network).toHaveBeenCalledTimes(1);
  } finally {
    warn.mockRestore();
  }
});

it('does not spend on a different model if the inexpensive default is unavailable', async () => {
  network.mockResolvedValue(Response.json({data: [{id:'gpt-6.3-astra'}, {id:'gpt-live-1.1'}]}));
  const response = await call('alice', {openAiModel:'gpt-5-mini'});
  expect(await response.json()).toEqual({errorCode:'openaiModelSelectionRequired'});
  expect(network).toHaveBeenCalledTimes(1);
  expect(network.mock.calls[0][0]).toBe('https://api.openai.com/v1/models');
});

it('lists models instead of calling a retired explicit selection from an old tab', async () => {
  const response = await call('alice', {openAiModel:'gpt-5-mini'});
  expect((await response.json()).metadata.model).toBe('gpt-6-luna');
  expect(JSON.parse(network.mock.calls[1][1].body).model).toBe('gpt-6-luna');
});

it.each([
  ['openai','alice','length','widgetIncomplete'],
  ['deepseek','no-key','length','widgetIncomplete'],
  ['openai','alice','stop','widgetInvalidOutput'],
  ['deepseek','no-key','stop','widgetInvalidOutput'],
])('rejects incomplete or non-widget %s output', async (provider, owner, finish_reason, errorCode) => {
  const warn = jest.spyOn(console,'warn').mockImplementation(() => {});
  try {
    network.mockResolvedValue(Response.json({choices:[{message:{content:'plain incomplete response'},finish_reason}]}));
    const response = await call(owner,{widgetMode:true,openAiModel:'gpt-6-luna'});
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({errorCode});
    expect(warn).toHaveBeenCalledWith('[widget-generation]', {code:errorCode, provider});
  } finally { warn.mockRestore(); }
});

it('wraps complete plain HTML as a widget only in widget mode', async () => {
  const content = ['```html','<!DOCTYPE html><html><body>0</body></html>','```'].join('\n');
  network.mockImplementation(async () => Response.json({choices:[{message:{content},finish_reason:'stop'}]}));
  const options = {openAiModel:'gpt-6-luna'};
  const plain = await (await call('alice', options)).json();
  const widget = await (await call('alice', {...options,widgetMode:true})).json();
  expect(parseMessageSegments(plain.text).map(s => s.type)).toEqual(['text']);
  expect(parseMessageSegments(widget.text).map(s => s.type)).toEqual(['widget']);
});

it('does not let widget text in history hijack a title request', async () => {
  const response = await call('alice', {intent:'title',openAiModel:'gpt-6-luna',systemPrompt:'Title only',
    messageContext:[{role:'user',text:'Сделай виджет счётчика'}]});
  expect(response.status).toBe(200);
  expect(JSON.parse(network.mock.calls[0][1].body)).toMatchObject({
    messages:[{role:'system',content:'Title only'},{role:'user',content:'Сделай виджет счётчика'}],
    max_completion_tokens:4096,
  });
});

it.each(['alice', 'no-key'])('sends private image bytes and complete text, including on follow-up for %s', async owner => {
  const image = await sharp({create: {width: 32, height: 32, channels: 3, background: 'blue'}}).png().toBuffer();
  const text = Buffer.from('prefix '.repeat(500) + 'END-554');
  (get as jest.Mock).mockImplementation(async (path: string) => {
    const data = path.endsWith('.png') ? image : text;
    return {statusCode: 200, blob: {size: data.length}, stream: new Response(new Uint8Array(data)).body};
  });
  const attachments = ['text.txt', 'photo.png'].map(name => ({
    name, url: chatFileUrl('chat-attachments/' + owner + '/' + name), type: '', size: 1,
  }));
  const messageContext = [{role: 'user', text: 'Read', attachments}];
  for (const context of [messageContext, [...messageContext, {role: 'user', text: 'Repeat'}]]) {
    const result = await call(owner, {openAiModel: 'gpt-4.1', messageContext: context});
    expect(result.status).toBe(200);
    const [url, options] = network.mock.calls.at(-1)!;
    expect(url).toContain(owner === 'alice' ? 'api.openai.com' : 'api.deepseek.com');
    expect(options.body).not.toContain('/api/storage');
    const {content} = JSON.parse(options.body).messages[1];
    expect(content[1].text).toContain('END-554');
    expect(content[3].image_url.url).toMatch(/^data:image\/jpeg;base64,/);
  }
});

it.each([
  ['alice', 'openai', {prompt: 'Создай презентацию про виджеты'}],
  ['no-key', 'deepseek', {intent: 'presentation', prompt: 'Quarterly update'}],
])('returns a validated artifact on the selected provider for %s', async (owner, provider, extra) => {
  const deck = {title: 'Review', slides: [{layout: 'cover', title: 'Review'}]};
  network.mockResolvedValueOnce(Response.json({
    choices: [{message: {content: JSON.stringify(deck)}, finish_reason: 'stop'}],
    usage: {prompt_tokens: 12, completion_tokens: 18, total_tokens: 30},
  }));
  const response = await call(owner, {openAiModel: 'gpt-4.1-mini', ...extra});
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    text: 'Review', usage: {totalTokens: 30},
    metadata: {provider, artifacts: [{type: 'presentation', version: 1, ...deck}]},
  });
  expect(network).toHaveBeenCalledTimes(1);
  const request = JSON.parse(network.mock.calls[0][1].body);
  expect(request.messages[0].content).toContain('16:9');
  expect(request.max_tokens || request.max_completion_tokens).toBe(16384);
});

it.each([['stop', 'artifactInvalidOutput'], ['length', 'artifactIncomplete']])(
  'rejects non-deck content for finish reason %s without leaking model output', async (finish_reason, errorCode) => {
    network.mockResolvedValueOnce(Response.json({choices: [{message: {content: widgetContent}, finish_reason}]}));
    const response = await call('no-key', {prompt: 'Make a presentation'});
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({errorCode, artifactType: 'presentation'});
  },
);
