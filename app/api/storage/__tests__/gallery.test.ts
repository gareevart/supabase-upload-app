/** @jest-environment node */
import {NextRequest} from 'next/server';
import {list} from '@vercel/blob';
import {handleUpload} from '@vercel/blob/client';
import {GET} from '../list/route';
import {POST} from '../gallery-upload/route';

jest.mock('@vercel/blob', () => ({list: jest.fn(async () => ({blobs: [], hasMore: false}))}));
jest.mock('@vercel/blob/client', () => ({
  handleUpload: jest.fn(async () => ({type: 'blob.generate-client-token'})),
}));
jest.mock('@/app/auth/withApiAuth', () => ({
  withApiAuth:
    (handler: (request: NextRequest, user: {id: string}) => Promise<Response>) => (request: NextRequest) =>
      handler(request, {id: 'me'}),
}));

const uuid = 'a772eeea-800a-4361-a444-f91bd2bc9199';
const requestList = (prefix: string) =>
  GET(
    new NextRequest('https://example.com/api/storage/list?prefix=' + encodeURIComponent(prefix), {
      headers: {'x-user-id': 'other'},
    }),
  );
const requestToken = (pathname: string) =>
  POST(
    new NextRequest('https://example.com/api/storage/gallery-upload', {
      method: 'POST',
      body: JSON.stringify({type: 'blob.generate-client-token', payload: {pathname}}),
    }),
  );

beforeEach(() => jest.clearAllMocks());

it('does not list other galleries or private attachments by a client-provided id', async () => {
  for (const prefix of ['profiles/', 'profiles/other/', 'chat-attachments/me/', '']) {
    expect((await requestList(prefix)).status).toBe(403);
  }
  expect(list).not.toHaveBeenCalled();
  expect((await requestList('profiles/me/')).status).toBe(200);
  expect((await requestList('featured/')).status).toBe(200);
  expect(list).toHaveBeenCalledTimes(2);
});
it('accepts only generated paths in the signed-in gallery for direct uploads', async () => {
  for (const path of [
    'profiles/other/' + uuid,
    'profiles/me/inbox/' + uuid,
    'profiles/me/photo.png',
    'chat-attachments/me/' + uuid,
  ]) {
    expect((await requestToken(path)).status).toBe(400);
  }
  expect(handleUpload).not.toHaveBeenCalled();
  const path = 'profiles/me/' + uuid + '.png';
  expect((await requestToken(path)).status).toBe(200);
  const options = jest.mocked(handleUpload).mock.calls[0][0];
  expect(await options.onBeforeGenerateToken(path, null, false)).toMatchObject({
    allowedContentTypes: ['image/*'],
    allowOverwrite: false,
    addRandomSuffix: false,
  });
});
