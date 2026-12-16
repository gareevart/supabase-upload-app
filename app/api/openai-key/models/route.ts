import {NextResponse} from 'next/server';
import {withApiAuth} from '@/app/auth/withApiAuth';
import {listPersonalOpenAiChatModels, OpenAiChatError, readPersonalOpenAiKey} from '@/lib/openai-chat';

export const runtime = 'nodejs';
const json = (body: object, status = 200) =>
  NextResponse.json(body, {status, headers: {'Cache-Control': 'private, no-store'}});

export const GET = withApiAuth(async (req, user) => {
  try {
    if (req.headers.get('sec-fetch-site') === 'cross-site') return json({error: 'Forbidden'}, 403);
    const key = await readPersonalOpenAiKey(user.id);
    return json(key ? await listPersonalOpenAiChatModels(key, req.signal) : {models: [], defaultModel: null});
  } catch (error) {
    return error instanceof OpenAiChatError
      ? json({errorCode: error.code}, error.status)
      : json({errorCode: 'openaiModelCatalogUnavailable'}, 503);
  }
});
