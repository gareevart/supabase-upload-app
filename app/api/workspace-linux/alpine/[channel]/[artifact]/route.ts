const ALPINE = 'https://dl-cdn.alpinelinux.org/alpine/v3.24';
type Context = { params: Promise<{ channel: string; artifact: string }> };

// Only signed Alpine aarch64 repository artifacts. Never forward guest headers,
// cookies, query strings, redirects or arbitrary paths.
export async function GET(_request: Request, {params}: Context) {
  if (process.env.VERCEL_ENV === 'production' && process.env.WORKSPACE_BROWSER_LINUX !== '1') {
    return new Response(null, {status: 404});
  }
  const {channel, artifact} = await params;
  if (!['main', 'community'].includes(channel) ||
      (artifact !== 'APKINDEX.tar.gz' && !/^[a-zA-Z0-9][a-zA-Z0-9_.+~-]{0,180}\.apk$/.test(artifact))) {
    return new Response(null, {status: 404});
  }
  try {
    const upstream = await fetch(ALPINE + '/' + channel + '/aarch64/' + artifact, {
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(20_000),
    });
    if (!upstream.ok) return new Response(null, {status: upstream.status === 404 ? 404 : 502});
    return new Response(upstream.body, {headers: {
      'Content-Type': 'application/octet-stream',
      'Cache-Control': artifact === 'APKINDEX.tar.gz'
        ? 'public, max-age=300, s-maxage=300'
        : 'public, max-age=86400, s-maxage=86400',
      'X-Content-Type-Options': 'nosniff',
    }});
  } catch {
    return new Response(null, {status: 502});
  }
}
