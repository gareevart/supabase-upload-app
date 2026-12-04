import {createClient} from '@supabase/supabase-js';
import {b64, digest} from './oauth-protocol';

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
export async function createCode(userId: string, client: string, challenge: string, nonce: string) {
  const code = b64();
  const {error} = await store().from('gareev_mcp_grants').insert({
    user_id:userId, client_id:client, pkce_challenge:challenge, code_hash:digest(code), consent_hash:digest(nonce),
  });
  if (error) throw error;
  return code;
}
export async function rotate(client: string, old: string, challenge: string | null) {
  const access = 'gmcp_' + b64(), refresh = 'gmcp_' + b64();
  const {data,error} = await store().rpc('rotate_gareev_mcp_grant',{
    p_client:client, p_old_hash:digest(old), p_challenge:challenge,
    p_access_hash:digest(access), p_refresh_hash:digest(refresh),
  });
  if (error) throw error;
  return data === true ? {access,refresh} : null;
}
export async function revoke(client: string, token: string) {
  const {error} = await store().rpc('revoke_gareev_mcp_grant',{p_client:client,p_hash:digest(token)});
  if (error) throw error;
}
export async function authorizeMcpOAuth(token: string) {
  const {data,error} = await store().from('gareev_mcp_grants').select('user_id')
    .eq('access_hash',digest(token)).gt('access_expires_at',new Date().toISOString()).maybeSingle();
  if (error) return {status:503 as const};
  const userId: string | undefined = data?.user_id;
  if (!userId) return {status:401 as const};
  if (!await isMcpAdmin(userId)) return {status:403 as const};
  return {identity:{userId, access:'oauth-read' as const}};
}
