import {withApiAuth} from '@/app/auth/withApiAuth';
import { list } from '@vercel/blob';
import { NextRequest, NextResponse } from 'next/server';

export async function GET(request: NextRequest) {
  const prefix = request.nextUrl.searchParams.get('prefix');
  if (prefix === 'featured/') return listPrefix(request, prefix);
  return withApiAuth(async (req, user) => {
    if (prefix !== 'profiles/' + user.id + '/') {
      return NextResponse.json({error: 'Forbidden'}, {status: 403});
    }
    return listPrefix(req, prefix);
  })(request);
}

async function listPrefix(request: NextRequest, prefix: string) {
  try {
    const {searchParams} = request.nextUrl;
    const blobs = [];
    let cursor: string | undefined;
    do {
      const page = await list({ prefix, cursor, limit: 1000 });
      blobs.push(...page.blobs);
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);

    const startDate = searchParams.get('startDate');
    const endDate = searchParams.get('endDate');
    const data = blobs
      .filter((blob) => !startDate || new Date(blob.uploadedAt) >= new Date(startDate))
      .filter((blob) => !endDate || new Date(blob.uploadedAt) <= new Date(endDate))
      .map((blob) => ({
        name: blob.pathname.replace(prefix, ''),
        pathname: blob.pathname,
        id: blob.etag,
        metadata: { size: blob.size },
        created_at: blob.uploadedAt.toISOString(),
        url: `/api/storage/file?path=${encodeURIComponent(blob.pathname)}`,
      }))
      .filter((file) => file.name && !file.name.endsWith('/'));

    return NextResponse.json({data}, {headers: {'Cache-Control': 'private, no-store'}});
  } catch (error) {
    console.error('Error listing files:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unknown error occurred while listing files' },
      { status: 500 },
    );
  }
}
