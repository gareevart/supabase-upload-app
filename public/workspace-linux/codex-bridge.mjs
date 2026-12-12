export const CODEX_VSOCK_PORT = 18737;
const MAX_ENVELOPE = 2 * 1024 * 1024;
const MAX_BODY = 512 * 1024;
const routes = {
  '/status': ['GET', '/api/workspace-linux/codex/status'],
  '/v1/responses': ['POST', '/api/workspace-linux/codex/responses'],
};

async function readEnvelope(reader) {
  const decoder = new TextDecoder('utf-8', {fatal: true});
  let message = '', size = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) throw new Error('Missing request');
    const end = value.indexOf(10);
    const part = end < 0 ? value : value.subarray(0, end);
    size += part.byteLength;
    if (size > MAX_ENVELOPE || (end >= 0 && end !== value.byteLength - 1)) throw new Error('Invalid request size');
    message += decoder.decode(part, {stream: end < 0});
    if (end >= 0) return JSON.parse(message);
  }
}

export async function relayCodexConnection(connection, origin, fetcher = fetch, workspaceRoots) {
  const reader = connection.readable.getReader();
  const writer = connection.writable.getWriter();
  const abort = new AbortController();
  void connection.closed.then(() => abort.abort());
  let upstreamReader;
  let sent = false;
  let timer;
  try {
    const message = await Promise.race([
      readEnvelope(reader),
      new Promise((_r, reject) => {timer = setTimeout(() => reject(new Error('Request timed out')), 10_000);}),
    ]);
    clearTimeout(timer);
    if (workspaceRoots && message?.method === 'POST' && ['/prepare', '/release'].includes(message.path)) {
      const ok = message.path === '/prepare' ? workspaceRoots.acquire() : (workspaceRoots.release(), true);
      await writer.write(JSON.stringify({status: ok ? 200 : 409, type: 'application/json'}) + '\n{}');
      await writer.close();
      return;
    }
    const route = message && typeof message.path === 'string' && Object.hasOwn(routes, message.path) ? routes[message.path] : null;
    if (!route || message.method !== route[0]) throw new Error('Unsupported route');
    const body = route[0] === 'POST' ? message.body : undefined;
    if (route[0] === 'POST' && (typeof body !== 'string' ||
      new TextEncoder().encode(body).byteLength > MAX_BODY)) throw new Error('Invalid body');

    const response = await fetcher(origin + route[1], {
      method: route[0],
      credentials: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.any([abort.signal, AbortSignal.timeout(100_000)]),
      headers: {'X-Gareev-Workspace-Codex': '1', ...(body === undefined ? {} : {'Content-Type': 'application/json'})},
      body,
    });
    const type = response.headers.get('content-type')?.split(';')[0] === 'text/event-stream'
      ? 'text/event-stream' : 'application/json';
    await writer.write(JSON.stringify({status: response.status, type}) + '\n');
    sent = true;
    upstreamReader = response.body?.getReader();
    if (upstreamReader) {
      for (;;) {
        const chunk = await upstreamReader.read();
        if (chunk.done) break;
        await writer.write(chunk.value);
      }
    }
    await writer.close();
  } catch {
    if (!abort.signal.aborted) {
      if (sent) connection.reset(); // Don't turn an interrupted stream into a successful short response.
      else {
        try {
          await writer.write('{"status":502,"type":"application/json"}\n' +
            '{"error":{"message":"Workspace could not reach the Codex relay."}}');
          await writer.close();
        } catch {connection.reset();}
      }
    }
  } finally {
    clearTimeout(timer);
    abort.abort();
    void upstreamReader?.cancel().catch(() => {});
    // Closing both directions also resolves a read still pending after the deadline.
    connection.close();
    await reader.cancel().catch(() => {});
    reader.releaseLock();
    writer.releaseLock();
  }
}
