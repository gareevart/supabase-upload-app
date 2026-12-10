const MIRROR = 'https://ports.ubuntu.com/ubuntu-ports';
const metadata = /^dists\/noble(?:-updates|-security)?\/(?:(?:InRelease|Release(?:\.gpg)?)|(?:main|universe)\/binary-arm64\/(?:Release|Packages(?:\.(?:gz|xz|bz2|zst))?|by-hash\/(?:SHA256|SHA512)\/[0-9a-f]{64,128}))$/;
const archive = /^pool\/(?:main|universe)\/(?:[a-z0-9+][a-z0-9.+~-]*\/){2}[a-z0-9][a-z0-9.+_~%-]*_(?:arm64|all)\.deb$/i;
type Context = {params: Promise<{artifact: string[]}>};
export async function GET(_request: Request, {params}: Context) {
  if (process.env.VERCEL_ENV === 'production' && process.env.WORKSPACE_BROWSER_LINUX !== '1') {
    return new Response(null, {status: 404});
  }
  const path = (await params).artifact.join('/');
  const isPackage = archive.test(path);
  if (path.length > 350 || /%|\.\./.test(path) || (!isPackage && !metadata.test(path))) {
    return new Response(null, {status: 404});
  }
  try {
    // Don't forward guest URL, query, cookies, or authorization. APT checks
    // the official Ubuntu archive signature in the guest.
    const upstream = await fetch(MIRROR + '/' + path, {
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(25_000),
    });
    if (!upstream.ok) return new Response(null, {status: upstream.status === 404 ? 404 : 502});
    return new Response(upstream.body, {headers: {
      'Content-Type': 'application/octet-stream',
      'Cache-Control': isPackage || path.includes('/by-hash/')
        ? 'public, max-age=86400, s-maxage=86400'
        : 'public, max-age=300, s-maxage=300',
      'X-Content-Type-Options': 'nosniff',
    }});
  } catch {
    return new Response(null, {status: 502});
  }
}
