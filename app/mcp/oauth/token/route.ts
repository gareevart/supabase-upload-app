import {accessSeconds, callback, compact, error, form, json, opaque, pkce, resource, scope, validClient, verifierPattern} from '@/lib/gareev-mcp/oauth-protocol';
import {rotate} from '@/lib/gareev-mcp/oauth-store';

export async function POST(request: Request) {
  let values: URLSearchParams;
  try { values = await form(request); } catch { return error('invalid_request'); }
  try {
    const client = values.get('client_id') ?? '';
    if (request.headers.has('authorization') || values.has('client_secret') || !validClient(client)) return error('invalid_client');
    if (values.has('resource') && values.get('resource') !== resource) return error('invalid_target');
    if (values.has('scope') && (values.get('scope') || '').split(/ +/).some((s) => s !== scope && s !== 'offline_access')) return error('invalid_scope');
    let credential: string, challenge: string | null = null;
    switch (values.get('grant_type')) {
      case 'authorization_code': {
        credential = values.get('code') ?? '';
        const verifier = values.get('code_verifier') ?? '';
        if (values.get('redirect_uri') !== callback || !compact.test(credential)
          || !verifierPattern.test(verifier)) return error('invalid_grant');
        challenge = pkce(verifier);
        break;
      }
      case 'refresh_token':
        credential = values.get('refresh_token') ?? '';
        if (!opaque.test(credential)) return error('invalid_grant');
        break;
      default: return error('unsupported_grant_type');
    }
    const tokens = await rotate(client,credential,challenge);
    return tokens ? json({access_token:tokens.access, refresh_token:tokens.refresh,
      token_type:'Bearer', expires_in:accessSeconds, scope}) : error('invalid_grant');
  } catch { return error('server_error',503); }
}
