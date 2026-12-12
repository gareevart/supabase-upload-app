import {registrationApp, error, json, newClient, registration} from '@/lib/gareev-mcp/oauth-protocol';

export async function POST(request: Request) {
  let input: unknown;
  try { input = await registration(request); } catch { return error('invalid_client_metadata'); }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return error('invalid_client_metadata');
  const fields = input as Record<string, unknown>;
  const uris = fields.redirect_uris;
  if (!Array.isArray(uris) || uris.length !== 1) return error('invalid_redirect_uri');
  const app = registrationApp(uris[0]);
  if (!app) return error('invalid_redirect_uri');
  if (fields.token_endpoint_auth_method !== undefined && fields.token_endpoint_auth_method !== 'none') return error('invalid_client_metadata');
  if (fields.response_types !== undefined && (!Array.isArray(fields.response_types)
    || fields.response_types.length !== 1 || fields.response_types[0] !== 'code')) return error('invalid_client_metadata');
  if (fields.grant_types !== undefined && (!Array.isArray(fields.grant_types)
    || !fields.grant_types.includes('authorization_code') || fields.grant_types.some((g) => g !== 'authorization_code' && g !== 'refresh_token'))) return error('invalid_client_metadata');
  try {
    return json({client_id: newClient(app), client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: app.name, redirect_uris:[app.callback], token_endpoint_auth_method:'none',
      grant_types:['authorization_code','refresh_token'], response_types:['code']}, 201);
  } catch { return error('server_error',503); }
}
export {clientOptions as OPTIONS} from '@/lib/gareev-mcp/oauth-protocol';
