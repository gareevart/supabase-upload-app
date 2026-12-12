import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';

import { clientCors, discovery, opaque, origin as oauthOrigin, scope } from './oauth-protocol';

const origins = new Set(['https://gareev.work', 'https://www.gareev.work']);
const MAX_REQUEST_BYTES = 512_000;
export const MCP_KEY_NAME = 'Gareev MCP';

export type Identity = { userId: string; access?: 'oauth-read' } | { access: 'public-read' };
type Authorization = { status: 401 | 403 | 503 } | { identity: Identity };

export function mcpHandler(
  authorize: (key: string) => Promise<Authorization>,
  build: (identity: Identity) => McpServer,
  authorizeOAuth?: (token: string, browserOrigin?: string) => Promise<Authorization>,
) {
  return async (request: Request): Promise<Response> => {
    const fail = (status: number, error: string, headers: HeadersInit = {}) =>
      Response.json({ error }, { status, headers: { 'cache-control': 'no-store', ...headers } });
    const origin = request.headers.get('origin');
    const oauth = authorizeOAuth && new URL(request.url).origin === oauthOrigin;
    const external = origin !== null && !origins.has(origin);
    // A third-party browser may discover OAuth or use its own reader token.
    // Keep all API keys and personal grants restricted to the original origins.
    if (external && (!oauth || request.headers.has('x-api-key') ||
        (request.headers.has('authorization') && !/^Bearer gpub_/i.test(request.headers.get('authorization')!)))) {
      return fail(403, 'Origin not allowed.');
    }
    const challenge = (invalid = false) => ({ ...clientCors, 'www-authenticate': oauth
      ? `Bearer realm="gareev-mcp", resource_metadata="${discovery}", scope="${scope}"${invalid ? ', error="invalid_token"' : ''}`
      : 'Bearer realm="gareev-mcp"' });
    const authorization = request.headers.get('authorization');
    const apiKey = request.headers.get('x-api-key');
    if (authorization !== null && apiKey !== null) {
      return fail(400, 'Send either Authorization or x-api-key, not both.');
    }
    const bearer = authorization?.match(/^Bearer ([A-Za-z0-9_-]+)$/i)?.[1];
    const key = apiKey ?? bearer;
    const isKey = key && /^sk_[a-f0-9]{64}$/i.test(key);
    const isOAuth = oauth && bearer && opaque.test(bearer);
    if (!isKey && !isOAuth) {
      return fail(401, oauth ? 'A Gareev MCP credential is required.' : 'A Gareev MCP API key is required.',
        challenge(authorization !== null));
    }
    if (request.method !== 'POST') return fail(405, 'Use POST for Streamable HTTP.', { allow: 'POST' });
    if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return fail(415, 'Use application/json.');
    }
    if (Number(request.headers.get('content-length')) > MAX_REQUEST_BYTES) {
      return fail(413, 'Request is too large.');
    }

    let auth: Authorization;
    try { auth = isOAuth ? await authorizeOAuth!(bearer!,external ? origin : undefined) : await authorize(key!); }
    catch { return fail(503, 'Authentication unavailable.'); }
    if ('status' in auth) {
      if (auth.status === 401) return fail(401, isOAuth ? 'OAuth token is invalid, revoked or expired.' : 'API key is invalid, revoked or expired.', challenge(true));
      if (auth.status === 403) return fail(403, isOAuth ? 'This account or client is not authorized.' : 'An administrator key named Gareev MCP is required.');
      return fail(503, 'Authentication unavailable.');
    }

    if (external && auth.identity.access !== 'public-read') return fail(403,'Origin not allowed.');
    let parsedBody: unknown;
    const reader = request.body?.getReader();
    if (!reader) return fail(400, 'JSON body required.');
    try {
      const decoder = new TextDecoder('utf-8', { fatal: true });
      let bytes = 0;
      let text = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > MAX_REQUEST_BYTES) {
          void reader.cancel().catch(() => undefined);
          return fail(413, 'Request is too large.');
        }
        text += decoder.decode(value, { stream: true });
      }
      parsedBody = JSON.parse(text + decoder.decode()) as unknown;
    } catch {
      return fail(400, 'Invalid JSON.');
    } finally {
      reader.releaseLock();
    }

    const server = build(auth.identity);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    try {
      await server.connect(transport);
      const response = await transport.handleRequest(request, { parsedBody });
      const headers = new Headers(response.headers);
      if (auth.identity.access === 'public-read') {
        for (const [key,value] of Object.entries(clientCors)) headers.set(key,value);
      }
      headers.set('cache-control','no-store');
      if (!response.body) {
        await server.close();
        return new Response(null, { status: response.status, headers });
      }
      // JSON-only mode: consume the response before closing the per-request transport.
      const body = await response.arrayBuffer();
      headers.set('x-content-type-options', 'nosniff');
      await server.close();
      return new Response(body, { status: response.status, headers });
    } catch {
      await server.close().catch(() => undefined);
      return fail(500, 'The MCP request failed.');
    }
  };
}
