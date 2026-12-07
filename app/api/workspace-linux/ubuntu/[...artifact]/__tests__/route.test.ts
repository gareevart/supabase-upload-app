/** @jest-environment node */
import {GET} from '../route';

const request = new Request('https://preview.example/api/workspace-linux/ubuntu/test?target=http://example.test', {
  headers: {Cookie: 'fixture=private', Authorization: 'fixture'},
});
const run = (path: string) => GET(request, {params: Promise.resolve({artifact: path.split('/')})});

test('serves only pinned Ubuntu suites and ARM64 archive paths', async () => {
  const fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async () => new Response('fixture'));
  try {
    for (const artifact of ['dists/noble/InRelease', 'dists/noble-updates/main/binary-arm64/by-hash/SHA256/' + 'a'.repeat(64),
      'pool/main/c/coreutils/coreutils_9.4-3ubuntu6_arm64.deb']) {
      expect((await run(artifact)).status).toBe(200);
      expect(fetchMock).toHaveBeenLastCalledWith('https://ports.ubuntu.com/ubuntu-ports/' + artifact,
        {redirect: 'error', cache: 'no-store', signal: expect.any(AbortSignal)});
    }
    fetchMock.mockClear();
    for (const artifact of ['dists/jammy/InRelease', 'dists/noble/main/binary-amd64/Packages.xz', 'pool/main/c/coreutils/../../bad_arm64.deb', '//example.test']) {
      expect((await run(artifact)).status).toBe(404);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  } finally {fetchMock.mockRestore();}
});
