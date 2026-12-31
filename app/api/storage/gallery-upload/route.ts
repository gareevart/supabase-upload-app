import {handleUpload} from '@vercel/blob/client';
import {NextResponse} from 'next/server';
import {withApiAuth} from '@/app/auth/withApiAuth';

export const POST = withApiAuth(async (request, user) => {
  const body = await request.json();
  const path = body?.payload?.pathname;
  if (
    body?.type !== 'blob.generate-client-token' ||
    typeof path !== 'string' ||
    !path.startsWith('profiles/' + user.id + '/') ||
    !/^profiles\/[\w-]+\/[a-f\d-]{36}(?:\.[a-z\d]+)?$/i.test(path)
  ) {
    return NextResponse.json({error: 'Invalid gallery path'}, {status: 400});
  }
  const token = await handleUpload({
    request,
    body,
    onBeforeGenerateToken: async () => ({
      allowedContentTypes: ['image/*'],
      validUntil: Date.now() + 300_000,
      addRandomSuffix: false,
      allowOverwrite: false,
    }),
  });
  return NextResponse.json(token, {headers: {'Cache-Control': 'private, no-store'}});
});
