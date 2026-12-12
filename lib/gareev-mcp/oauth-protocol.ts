import {createHash, createHmac, randomBytes, timingSafeEqual} from 'node:crypto';

export const origin = 'https://gareev.work';
export const resource = origin + '/mcp';
export const base = origin + '/mcp/oauth';
export const discovery = origin + '/.well-known/oauth-protected-resource/mcp';
// Only these exact registrations may offer existing administrators personal tools.
export const clients = [
  {prefix: 'claude', name: 'Claude', callback: 'https://claude.ai/api/mcp/auth_callback'},
  {prefix: 'dss', name: 'Design Self Service', callback: 'https://ui-builder-static.gareev-da.chatgpt.site/'},
] as const;
export type App = typeof clients[number] | {prefix:'reader'; name:string; callback:string};
export const scope = 'mcp:read';
export const accessSeconds = 600;
export const cookie = '__Host-gareev-mcp-consent';
export const b64 = (bytes = 32) => randomBytes(bytes).toString('base64url');
export const digest = (s: string) => createHash('sha256').update(s).digest('hex');
export const pkce = (s: string) => createHash('sha256').update(s).digest('base64url');
export const verifierPattern = /^[A-Za-z0-9._~-]{43,128}$/;
export const opaque = /^(?:gmcp|gpub)_[A-Za-z0-9_-]{43}$/;
export const refreshPattern = /^(?:gmcp|grfr)_[A-Za-z0-9_-]{43}$/;
export const codePattern = /^(?:gcode_)?[A-Za-z0-9_-]{43}$/;
export const compact = /^[A-Za-z0-9_-]{43}$/;
export const noStore = {'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff'};
// HTML form navigations with no-referrer send Origin: null even to the same site.
export const consentDocumentHeaders = ({callback,prefix}: App) => ({
  ...noStore,
  'content-type': 'text/html; charset=utf-8',
  'referrer-policy': 'same-origin',
  'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' ${prefix === 'reader' ? new URL(callback).origin : callback}; frame-ancestors 'none'; base-uri 'none'`,
});
// These protocol responses use explicit credentials only. Never enable CORS
// on the cookie-backed sign-in or HTML consent document.
export const clientCors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, MCP-Protocol-Version, MCP-Session-Id, Last-Event-ID',
  'Access-Control-Expose-Headers': 'WWW-Authenticate, MCP-Protocol-Version, MCP-Session-Id',
};
export function clientOptions() { return new Response(null,{status:204,headers:clientCors}); }
export const json = (data: object, status = 200) => Response.json(data, {status, headers: {...noStore,...clientCors}});
export const error = (name: string, status = 400) => json({error: name}, status);
export const redirect = (location: string) => new Response(null, {status: 303, headers: {...noStore, location}});
export const resourceMetadata = {
  resource, resource_name: 'Gareev MCP', authorization_servers: [origin],
  scopes_supported: [scope], bearer_methods_supported: ['header'],
};
export const serverMetadata = {
  issuer: origin, authorization_endpoint: base + '/authorize', token_endpoint: base + '/token',
  registration_endpoint: base + '/register', revocation_endpoint: base + '/revoke',
  response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'],
  code_challenge_methods_supported: ['S256'], scopes_supported: [scope, 'offline_access'],
  token_endpoint_auth_methods_supported: ['none'], revocation_endpoint_auth_methods_supported: ['none'],
  client_id_metadata_document_supported: false,
};

function mac(purpose: string, parts: string[]) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error('Missing server configuration');
  const derived = createHmac('sha256', key).update('gareev-mcp/oauth/v1/' + purpose).digest();
  return createHmac('sha256', derived).update(JSON.stringify(parts)).digest('base64url');
}
function equal(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
// Generic clients are named by their destination. No user-supplied display names,
// client metadata URLs, or callback documents are fetched by the server.
export function registrationApp(callback: unknown): App | null {
  const known = clients.find(entry => entry.callback === callback);
  if (known) return known;
  if (typeof callback !== 'string' || callback.length > 1024 ||
      !/^https?:\/\//.test(callback) || /[^!-~]|[\\#]/.test(callback) || !URL.canParse(callback)) return null;
  const url = new URL(callback);
  const loopback = ['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return null;
  if (url.username || url.password || url.origin === origin ||
      clients.some(entry => new URL(entry.callback).origin === url.origin) ||
      ['code','state','error'].some(key => url.searchParams.has(key))) return null;
  if (!loopback && (!/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/.test(url.hostname) ||
      /\.(localhost|local|internal|lan|onion)$/.test(url.hostname))) return null;
  return {prefix:'reader', name:url.origin, callback};
}

export function newClient(app: App) {
  const id = b64(18);
  if (app.prefix === 'reader') {
    const encoded = Buffer.from(app.callback).toString('base64url');
    return `reader_${id}.${encoded}.${mac('reader', [id, encoded])}`;
  }
  // Keep the existing signature format for previously registered Claude clients.
  return `${app.prefix}_${id}.${mac('client', [id, app.callback])}`;
}
export function registeredApp(client: string): App | null {
  const reader = /^reader_([\w-]{24})\.([\w-]{1,1366})\.([\w-]{43})$/.exec(client);
  if (reader) {
    if (!equal(reader[3],mac('reader',[reader[1],reader[2]]))) return null;
    const app = registrationApp(Buffer.from(reader[2],'base64url').toString());
    return app?.prefix === 'reader' ? app : null;
  }
  const m = /^([a-z]+)_([\w-]{24})\.([\w-]{43})$/.exec(client);
  if (!m) return null;
  const app = clients.find(entry => entry.prefix === m[1]);
  return app && equal(m[3], mac('client', [m[2], app.callback])) ? app : null;
}

export function parseAuthorization(params: URLSearchParams) {
  const client = params.get('client_id') ?? '';
  const app = registeredApp(client);
  const state = params.get('state') ?? '';
  const challenge = params.get('code_challenge') ?? '';
  const requested = (params.get('scope') || scope).split(/ +/);
  const target = params.get('resource');
  if (new Set(params.keys()).size !== [...params].length || !app
    || params.get('redirect_uri') !== app.callback || params.get('response_type') !== 'code'
    || params.get('code_challenge_method') !== 'S256' || !compact.test(challenge)
    || !state || state.length > 1024 || requested.some((s) => s !== scope && s !== 'offline_access')
    || target !== null && target !== resource) return null;
  // Older clients may omit resource; this issuer never issues tokens for any other resource.
  const canonical = new URLSearchParams({client_id:client, state, code_challenge:challenge,
    code_challenge_method:'S256', response_type:'code', redirect_uri:app.callback, resource, scope});
  if (canonical.toString().length > 4096) return null;
  return {client, app, state, challenge, canonical};
}

export const consentNonce = () => Date.now() + '.' + b64();
export function consentMac(user: string, query: string, nonce: string) {
  return mac('consent', [user, query, nonce]);
}
export function validConsent(user: string, query: string, nonce: string, sessionCookie: string) {
  const match = /^(\d{13})\.([A-Za-z0-9_-]{43})$/.exec(nonce);
  if (!match) return false;
  const age = Date.now() - Number(match[1]);
  return age >= 0 && age < 300_000 && equal(consentMac(user, query, nonce), sessionCookie);
}

async function read(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error('invalid request');
  try {
    const decoder = new TextDecoder('utf-8', {fatal: true});
    let body = '', size = 0;
    for (;;) {
      const {done, value} = await reader.read();
      if (done) return body + decoder.decode();
      size += value.byteLength;
      if (size > 8192) {
        void reader.cancel().catch(() => undefined);
        throw new Error('invalid request');
      }
      body += decoder.decode(value, {stream:true});
    }
  } finally { reader.releaseLock(); }
}
export async function form(request: Request) {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/x-www-form-urlencoded') throw new Error('invalid request');
  const params = new URLSearchParams(await read(request));
  if (new Set(params.keys()).size !== [...params].length) throw new Error('invalid request');
  return params;
}
export async function registration(request: Request) {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') throw new Error('invalid request');
  return JSON.parse(await read(request)) as unknown;
}

// Consent only offers personal tools for an administrator using a known app.
// Bind that choice to the consent cookie so a role change cannot expand a grant.
export function canOfferPersonal(app: App) {
  return app.prefix !== 'reader';
}
