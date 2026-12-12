import {accessSeconds, codePattern, error, form, json, refreshPattern, pkce, resource, scope, registeredApp, verifierPattern} from '@/lib/gareev-mcp/oauth-protocol';
import {rotate} from '@/lib/gareev-mcp/oauth-store';

// Only fixed labels: no callback, credentials, request content, or account identifiers in logs.
const reject = (reason: 'invalid_request' | 'invalid_client' | 'invalid_target' | 'invalid_scope' |
  'invalid_grant' | 'unsupported_grant_type' | 'server_error', status = 400) => {
  console.warn('gareev-mcp oauth token rejected:', reason);
  return error(reason, status);
};

export async function POST(request: Request) {
  let values: URLSearchParams;
  try { values = await form(request); } catch { return reject('invalid_request'); }
  try {
    const client = values.get('client_id') ?? '';
    const app = registeredApp(client);
    if (request.headers.has('authorization') || values.has('client_secret') || !app) return reject('invalid_client');
    if (values.has('resource') && values.get('resource') !== resource) return reject('invalid_target');
    if (values.has('scope') && (values.get('scope') || '').split(/ +/).some((s) => s !== scope && s !== 'offline_access')) return reject('invalid_scope');
    let credential: string, challenge: string | null = null;
    switch (values.get('grant_type')) {
      case 'authorization_code': {
        credential = values.get('code') ?? '';
        const verifier = values.get('code_verifier') ?? '';
        if (values.get('redirect_uri') !== app.callback || !codePattern.test(credential)
          || !verifierPattern.test(verifier)) return reject('invalid_grant');
        challenge = pkce(verifier);
        break;
      }
      case 'refresh_token':
        credential = values.get('refresh_token') ?? '';
        if (!refreshPattern.test(credential)) return reject('invalid_grant');
        break;
      default: return reject('unsupported_grant_type');
    }
    const tokens = await rotate(client,credential,challenge);
    return tokens ? json({access_token:tokens.access, refresh_token:tokens.refresh,
      token_type:'Bearer', expires_in:accessSeconds, scope}) : reject('invalid_grant');
  } catch { return reject('server_error',503); }
}
export {clientOptions as OPTIONS} from '@/lib/gareev-mcp/oauth-protocol';
