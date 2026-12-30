import {handleUpload} from '@vercel/blob/client';
import {NextResponse} from 'next/server';
import {withApiAuth} from '@/app/auth/withApiAuth';
import {MAX_CHAT_FILE_BYTES} from '@/lib/chat-attachments';

// Large files bypass the serverless request-body limit. Issue a short-lived,
// non-overwriting token for a single object in the authenticated user's folder.
export const POST = withApiAuth(async (request, user) => {
  const body = await request.json();
  const path = body?.payload?.pathname;
  if (body?.type !== 'blob.generate-client-token' || typeof path !== 'string' ||
    !path.startsWith('chat-attachments/' + user.id + '/') ||
    !/^chat-attachments\/[\w-]+\/[a-f\d-]{36}$/.test(path)) {
    return NextResponse.json({error: 'Invalid attachment path'}, {status: 400});
  }
  const token = await handleUpload({
    request, body,
    onBeforeGenerateToken: async () => ({
      maximumSizeInBytes: MAX_CHAT_FILE_BYTES, validUntil: Date.now() + 300_000,
      addRandomSuffix: false, allowOverwrite: false,
    }),
  });
  return NextResponse.json(token, {headers: {'Cache-Control': 'private, no-store'}});
});
