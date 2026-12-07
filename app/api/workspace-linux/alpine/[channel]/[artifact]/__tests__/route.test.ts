/** @jest-environment node */
import {GET} from '../route';

describe('the Workspace Alpine mirror', () => {
  const previous = process.env.VERCEL_ENV;
  const previousFlag = process.env.WORKSPACE_BROWSER_LINUX;
  const request = new Request('https://gareev.work/api/workspace-linux/alpine/main/test.apk?url=http://example.test',
    {headers: {Cookie: 'synthetic-test=not-forwarded'}});
  const get = (channel: string, artifact: string) => GET(request, {params: Promise.resolve({channel, artifact})});
  const upstream = jest.fn();
  const original = global.fetch;
  beforeEach(() => {
    process.env.VERCEL_ENV = 'preview';
    delete process.env.WORKSPACE_BROWSER_LINUX;
    upstream.mockReset();
    global.fetch = upstream;
  });
  afterEach(() => {
    global.fetch = original;
    if (previous === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = previous;
    if (previousFlag === undefined) delete process.env.WORKSPACE_BROWSER_LINUX;
    else process.env.WORKSPACE_BROWSER_LINUX = previousFlag;
  });
  test('does not call the mirror when the pilot is disabled in production', async () => {
    process.env.VERCEL_ENV = 'production';
    expect((await get('main', 'test.apk')).status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });
  test.each([['..', 'test.apk'], ['main', 'scheme:path.apk'], ['main', 'folder/test.apk'], ['community', 'other.tar.gz']])(
    'rejects unrecognized mirror path %s/%s', async (channel, artifact) => {
      expect((await get(channel, artifact)).status).toBe(404);
      expect(upstream).not.toHaveBeenCalled();
    },
  );
  test('uses the exact official mirror and strips guest credentials and queries', async () => {
    upstream.mockResolvedValue(new Response('apk fixture', {headers: {'Set-Cookie': 'fixture=hidden'}}));
    const res = await get('main', 'test.apk');
    expect(await res.text()).toBe('apk fixture');
    expect(res.headers.has('Set-Cookie')).toBe(false);
    expect(upstream).toHaveBeenCalledWith('https://dl-cdn.alpinelinux.org/alpine/v3.24/main/aarch64/test.apk',
      {redirect: 'error', cache: 'no-store', signal: expect.any(AbortSignal)});
  });
  test('fails closed if the mirror cannot be reached', async () => {
    upstream.mockRejectedValue(new TypeError('network unavailable'));
    expect((await get('community', 'APKINDEX.tar.gz')).status).toBe(502);
  });
});
