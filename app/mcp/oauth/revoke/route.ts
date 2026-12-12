import {error, form, json, opaque, refreshPattern, registeredApp} from '@/lib/gareev-mcp/oauth-protocol';
import {revoke} from '@/lib/gareev-mcp/oauth-store';

export async function POST(request: Request) {
  let p: URLSearchParams;
  try { p = await form(request); } catch { return error('invalid_request'); }
  try {
    const client = p.get('client_id') ?? '', token = p.get('token') ?? '';
    if (request.headers.has('authorization') || p.has('client_secret') || !registeredApp(client)) return error('invalid_client');
    if (!token) return error('invalid_request');
    if (opaque.test(token) || refreshPattern.test(token)) await revoke(client,token);
    return json({});
  } catch { return error('server_error',503); }
}
export {clientOptions as OPTIONS} from '@/lib/gareev-mcp/oauth-protocol';
