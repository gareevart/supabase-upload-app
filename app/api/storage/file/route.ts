import { get } from '@vercel/blob';
import { NextRequest, NextResponse } from 'next/server';
import { withApiAuth } from '@/app/auth/withApiAuth';
import { isPublicBlogAssetPath, isPublicGalleryAssetPath } from '@/lib/blobUrl';

const PRIVATE_CACHE_CONTROL = 'private, no-cache';
const PUBLIC_CACHE_CONTROL = 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800';

async function serveBlob(request: NextRequest, isPublic: boolean) {
  const path = request.nextUrl.searchParams.get('path');
  if (!path) return NextResponse.json({ error: 'No file path provided' }, { status: 400 });

  const cacheControl = isPublic ? PUBLIC_CACHE_CONTROL : PRIVATE_CACHE_CONTROL;

  try {
    const result = await get(path, {
      access: 'private',
      ifNoneMatch: request.headers.get('if-none-match') ?? undefined,
    });

    if (!result) return new NextResponse('File not found', { status: 404 });
    if (result.statusCode === 304) {
      return new NextResponse(null, {
        status: 304,
        headers: { ETag: result.blob.etag, 'Cache-Control': cacheControl },
      });
    }

    return new NextResponse(result.stream, {
      headers: {
        'Content-Type': result.blob.contentType || 'application/octet-stream',
        ETag: result.blob.etag,
        'Cache-Control': cacheControl,
        ...(isPublicGalleryAssetPath(path) ? {
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        } : {}),
        ...(path.startsWith('chat-attachments/') ? {
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; sandbox",
          'Content-Disposition': /^image\/(png|jpeg|webp|gif)$/.test(result.blob.contentType) ? 'inline' : 'attachment',
        } : {}),
      },
    });
  } catch (error) {
    console.error('Error serving private Blob:', error);
    return NextResponse.json({ error: 'Failed to serve file' }, { status: 500 });
  }
}

const serveAuthenticatedBlob = withApiAuth(async (request, user) => {
  const path = request.nextUrl.searchParams.get('path') || '';
  if (path.startsWith('chat-attachments/') && path.split('/')[1] !== user.id) {
    return new NextResponse(null, {status: 404});
  }
  return request.method === 'HEAD' ? serveHead(request, false) : serveBlob(request, false);
});

async function serveHead(request: NextRequest, isPublic: boolean) {
  const path = request.nextUrl.searchParams.get('path');
  if (!path) return new NextResponse(null, { status: 400 });

  try {
    const result = await get(path, { access: 'private' });
    if (!result) return new NextResponse(null, { status: 404 });
    return new NextResponse(null, {
      status: 200,
      headers: {
        'Content-Type': result.blob.contentType || 'application/octet-stream',
        ETag: result.blob.etag,
        'Cache-Control': isPublic ? PUBLIC_CACHE_CONTROL : PRIVATE_CACHE_CONTROL,
      },
    });
  } catch {
    return new NextResponse(null, { status: 404 });
  }
}

export async function GET(request: NextRequest) {
  const path = request.nextUrl.searchParams.get('path');
  if (!path) return NextResponse.json({ error: 'No file path provided' }, { status: 400 });

  if (isPublicBlogAssetPath(path) || isPublicGalleryAssetPath(path)) return serveBlob(request, true);
  return serveAuthenticatedBlob(request);
}

export async function HEAD(request: NextRequest) {
  const path = request.nextUrl.searchParams.get('path');
  if (path && (isPublicBlogAssetPath(path) || isPublicGalleryAssetPath(path))) {
    return serveHead(request, true);
  }
  return serveAuthenticatedBlob(request);
}

export const dynamic = 'force-dynamic';
