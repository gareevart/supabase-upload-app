import {createClient} from '@supabase/supabase-js';
import {accessSeconds, b64, digest, registeredApp} from './oauth-protocol';

function store() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !secret) throw new Error('Missing server database configuration');
  return createClient(url, secret, {auth:{persistSession:false, autoRefreshToken:false}});
}
export async function isMcpAdmin(userId: string) {
  const {data,error} = await store().from('user_roles').select('user_id').eq('user_id',userId).eq('role','admin').maybeSingle();
  if (error) throw error;
  return Boolean(data);
}
const readerGrants = 'gareev_mcp_reader_grants';

export async function createCode(userId: string, client: string, challenge: string, nonce: string, personal: boolean) {
  const code = (personal ? '' : 'gcode_') + b64();
  const {error} = await store().from(personal ? 'gareev_mcp_grants' : readerGrants).insert({
    user_id:userId, client_id:client, pkce_challenge:challenge, code_hash:digest(code), consent_hash:digest(nonce),
  });
  if (error) throw error;
  return code;
}
// One conditional UPDATE consumes either the original code or the current refresh
// token. Reader credentials never enter the administrator RPC or credential table.
async function rotateReader(client: string, old: string, challenge: string | null) {
  const access = 'gpub_' + b64(), refresh = 'grfr_' + b64();
  const now = new Date().toISOString();
  const query = store().from(readerGrants).update({
    code_hash:null, pkce_challenge:null, access_hash:digest(access),
    access_expires_at:new Date(Date.now()+accessSeconds*1000).toISOString(), refresh_hash:digest(refresh),
  }).eq('client_id',client).gt('expires_at',now);
  const match = challenge === null ? query.eq('refresh_hash',digest(old)) :
    query.eq('code_hash',digest(old)).eq('pkce_challenge',challenge).gt('code_expires_at',now);
  const {data,error} = await match.select('id').maybeSingle();
  if (error) throw error;
  return data ? {access,refresh} : null;
}

export async function rotate(client: string, old: string, challenge: string | null) {
  if (old.startsWith(challenge === null ? 'grfr_' : 'gcode_')) return rotateReader(client,old,challenge);
  const access = 'gmcp_' + b64(), refresh = 'gmcp_' + b64();
  const {data,error} = await store().rpc('rotate_gareev_mcp_grant',{
    p_client:client, p_old_hash:digest(old), p_challenge:challenge,
    p_access_hash:digest(access), p_refresh_hash:digest(refresh),
  });
  if (error) throw error;
  return data === true ? {access,refresh} : null;
}
export async function revoke(client: string, token: string) {
  if (token.startsWith('gpub_') || token.startsWith('grfr_')) {
    const field = token.startsWith('gpub_') ? 'access_hash' : 'refresh_hash';
    const {error} = await store().from(readerGrants).delete().eq('client_id',client).eq(field,digest(token));
    if (error) throw error;
    return;
  }
  const {error} = await store().rpc('revoke_gareev_mcp_grant',{p_client:client,p_hash:digest(token)});
  if (error) throw error;
}
export async function authorizeMcpOAuth(token: string, browserOrigin?: string) {
  if (token.startsWith('gpub_')) {
    const now = new Date().toISOString();
    const {data,error} = await store().from(readerGrants).select('client_id')
      .eq('access_hash',digest(token)).gt('access_expires_at',now).gt('expires_at',now).maybeSingle();
    if (error) return {status:503 as const};
    if (!data) return {status:401 as const};
    if (browserOrigin) {
      const app = registeredApp(data.client_id);
      if (!app || new URL(app.callback).origin !== browserOrigin) return {status:403 as const};
    }
    return {identity:{access:'public-read' as const}};
  }
  const {data,error} = await store().from('gareev_mcp_grants').select('user_id')
    .eq('access_hash',digest(token)).gt('access_expires_at',new Date().toISOString()).maybeSingle();
  if (error) return {status:503 as const};
  const userId: string | undefined = data?.user_id;
  if (!userId) return {status:401 as const};
  if (!await isMcpAdmin(userId)) return {status:403 as const};
  return {identity:{userId, access:'oauth-read' as const}};
}
