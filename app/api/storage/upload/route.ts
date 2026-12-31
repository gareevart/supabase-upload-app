import {withApiAuth} from '@/app/auth/withApiAuth';
import {MAX_CHAT_FILE_BYTES} from '@/lib/chat-attachments';
import { put } from '@vercel/blob';
import { NextRequest, NextResponse } from 'next/server';

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const file = formData.get('file');
    const folder = (formData.get('folder') as string) || 'profiles';
    const userId = request.headers.get('x-user-id');

    if (!userId) {
      return NextResponse.json(
        { error: 'Для загрузки файлов необходимо авторизоваться' },
        { status: 401 },
      );
    }

    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 });
    }

    if (folder === 'chat-attachments' || folder === 'profiles') {
      return withApiAuth(async (_request, owner) => {
        if (owner.id !== userId) return NextResponse.json({error: 'Forbidden'}, {status: 403});
        if (folder === 'chat-attachments' && file.size > MAX_CHAT_FILE_BYTES) return NextResponse.json({error: 'File too large'}, {status: 413});
        return store(file, folder, owner.id);
      })(request);
    }
    return await store(file, folder, userId);
  } catch (error) {
    console.error('Error uploading file:', error);
    return NextResponse.json({error: 'Error uploading file'}, {status: 500});
  }
}

async function store(file: File, folder: string, userId: string) {
  const extension = file.name.match(/\.[\w-]+$/)?.[0] ?? '';
  const fileName = `${crypto.randomUUID()}${extension}`;
  const path = `${folder}/${userId}/${fileName}`;
  const blob = await put(path, file, {
    access: 'private',
    addRandomSuffix: false,
    contentType: file.type || 'application/octet-stream',
    cacheControlMaxAge: 3600,
  });

  return NextResponse.json({
    data: {
      path: blob.pathname,
      publicUrl: `/api/storage/file?path=${encodeURIComponent(blob.pathname)}`,
      directUrl: `/api/storage/file?path=${encodeURIComponent(blob.pathname)}`,
      url: `/api/storage/file?path=${encodeURIComponent(blob.pathname)}`,
    },
  });
}
