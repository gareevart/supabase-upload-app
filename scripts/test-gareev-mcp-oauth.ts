import {before, test} from 'node:test';
import assert from 'node:assert/strict';
import {clients, consentDocumentHeaders, consentMac, consentNonce, discovery, newClient, parseAuthorization, pkce, redirect, resource, resourceMetadata, scope, serverMetadata, validConsent} from '../lib/gareev-mcp/oauth-protocol';
import {authorizeMcpOAuth} from '../lib/gareev-mcp/oauth-store';
import {mcpHandler} from '../lib/gareev-mcp/http';
import {buildGareevMcp} from '../lib/gareev-mcp/db';
import {POST as register} from '../app/mcp/oauth/register/route';
import {POST as token} from '../app/mcp/oauth/token/route';
import {POST as revoke} from '../app/mcp/oauth/revoke/route';

const [claude, editor] = clients;
const callback = claude.callback;
const uid = '00000000-0000-4000-8000-000000000042';
const verifier = 'a'.repeat(43), code = 'a'.repeat(43);
const formRequest = (url:string, fields:Record<string,string>) => new Request(url,{method:'POST',body:new URLSearchParams(fields)});
const mcpRequest = (url = resource, headers:Record<string,string> = {}) => new Request(url,{
  method:'POST', headers:{'content-type':'application/json',accept:'application/json, text/event-stream',...headers},
  body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'}),
});
before(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test-project.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'fixture-only';
});

test('discovery links the exact canonical resource to a PKCE-only OAuth server', async () => {
  const h = mcpHandler(async () => ({status:401}),buildGareevMcp,async () => ({status:401}));
  const anon = await h(mcpRequest());
  assert.equal(anon.status,401);
  assert.match(anon.headers.get('www-authenticate') ?? '', new RegExp(discovery.replaceAll('.','\\.')));
  assert.equal(resourceMetadata.resource,resource);
  assert.deepEqual(resourceMetadata.authorization_servers,[serverMetadata.issuer]);
  assert.deepEqual(serverMetadata.code_challenge_methods_supported,['S256']);
  assert.doesNotMatch((await h(mcpRequest('https://www.gareev.work/mcp'))).headers.get('www-authenticate') ?? '',/resource_metadata/);
});

test('registration accepts one approved callback for a public PKCE client', async () => {
  const req = (a:object) => new Request(serverMetadata.registration_endpoint,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(a)});
  const a = await register(req({redirect_uris:[callback],token_endpoint_auth_method:'none'}));
  assert.equal(a.status,201);
  const client = await a.json();
  assert.equal(client.client_secret,undefined);
  const b = await register(req({redirect_uris:[callback]}));
  assert.notEqual((await b.json()).client_id,client.client_id);
  const dss = await register(req({redirect_uris:[editor.callback],client_name:"Claude",token_endpoint_auth_method:"none"}));
  assert.equal(dss.status,201);
  const record = await dss.json();
  assert.equal(record.client_name,'Design Self Service');
  assert.deepEqual(record.redirect_uris,[editor.callback]);
  assert.equal(record.client_secret,undefined);
  assert.equal(editor.callback, 'https://ui-builder-static.gareev-da.chatgpt.site/');
  for (const bad of [{redirect_uris:[editor.callback+'extra']},{redirect_uris:[editor.callback+'?query']},
    {redirect_uris:[callback,editor.callback]},{redirect_uris:[editor.callback.slice(0,-1)]},{redirect_uris:[callback+'/']},{redirect_uris:[callback,'https://example.org']},
    {redirect_uris:[callback],token_endpoint_auth_method:'client_secret_post'}]) {
    assert.equal((await register(req(bad))).status,400);
  }
});

test('authorization and consent bind the intended client, redirect, scope, PKCE, browser, request, and user', () => {
  const input = {client_id:newClient(claude),redirect_uri:callback,state:'csrf-state',code_challenge:pkce(verifier),
    code_challenge_method:'S256',resource,response_type:'code',scope};
  const access = parseAuthorization(new URLSearchParams(input))!;
  const query = access.canonical.toString(), nonce = consentNonce();
  const browser = consentMac(uid,query,nonce);
  assert.ok(validConsent(uid,query,nonce,browser));
  assert.ok(!validConsent(uid,query,nonce,''));
  assert.ok(!validConsent(uid+'x',query,nonce,browser));
  assert.ok(!validConsent(uid,query+'x',nonce,browser));
  const expired = String(Date.now()-301000)+nonce.slice(13);
  assert.ok(!validConsent(uid,query,expired,consentMac(uid,query,expired)));
  for (const override of [{redirect_uri:callback+'?extra=1'}, {code_challenge_method:'plain'},
    {scope:'mcp:write'}, {resource:'https://example.org/mcp'}, {client_id:'forged'}, {state:''}]) {
    assert.equal(parseAuthorization(new URLSearchParams({...input,...override})),null);
  }
  assert.equal(parseAuthorization(new URLSearchParams(query+'&state=another')),null);
});

test('authorization and token exchange reject another registered application’s callback',async () => {
  for (const app of clients) {
    const other = app === claude ? editor : claude;
    const client = newClient(app);
    const request = {client_id:client, redirect_uri:app.callback, state:'xyz', response_type:'code',
      code_challenge:pkce(verifier),code_challenge_method:'S256',resource,scope};
    const auth = parseAuthorization(new URLSearchParams(request))!;
    assert.equal(auth.app, app);
    assert.equal(auth.canonical.get('redirect_uri'), app.callback);
    assert.equal(parseAuthorization(new URLSearchParams({...request,redirect_uri:other.callback})),null);
    const swapped = client.replace(app.prefix+'_',other.prefix+'_');
    assert.equal(parseAuthorization(new URLSearchParams({...request,client_id:swapped,redirect_uri:other.callback})),null);
    const response = await token(formRequest(serverMetadata.token_endpoint,
      {grant_type:'authorization_code',client_id:client,code,code_verifier:verifier,redirect_uri:other.callback,resource}));
    assert.equal(response.status,400);
    assert.equal((await response.json()).error,'invalid_grant');
  }
});

for (const app of clients) test(app.name+' token exchange enforces the audience, PKCE, one-use code, and rotating refresh',async() => {
  const oldFetch=globalThis.fetch, client=newClient(app);
  let refreshHash:string|undefined, exchangeCount=0, revoked=false;
  const hash = (await import('../lib/gareev-mcp/oauth-protocol')).digest;
  globalThis.fetch=async (input, init) => {
    const u = new URL(input instanceof Request ? input.url : input);
    const body = JSON.parse(init?.body as string);
    if (u.pathname.endsWith('/rpc/revoke_gareev_mcp_grant')) {
      revoked = body.p_client===client && body.p_hash===refreshHash;
      return Response.json(null);
    }
    assert.ok(u.pathname.endsWith('/rpc/rotate_gareev_mcp_grant'));
    assert.equal(body.p_client,client);
    if (body.p_challenge !== null) {
      const valid = body.p_challenge===pkce(verifier) && body.p_old_hash===hash(code) && exchangeCount===0;
      if (!valid) return Response.json(false);
    } else if (body.p_old_hash!==refreshHash || revoked) return Response.json(false);
    exchangeCount++;
    refreshHash = body.p_refresh_hash;
    return Response.json(true);
  };
  try {
    const codeFields={grant_type:'authorization_code',client_id:client,code,code_verifier:verifier,redirect_uri:app.callback,resource};
    const doToken=(fields:Record<string,string>)=>token(formRequest(serverMetadata.token_endpoint,fields));
    assert.equal((await doToken({...codeFields,resource:'https://example.org'})).status,400);
    assert.equal((await doToken({...codeFields,code_verifier:'b'.repeat(43)})).status,400);
    const issued=await doToken(codeFields);
    assert.equal(issued.status,200);
    assert.equal(issued.headers.get('cache-control'),'no-store');
    const grants=await issued.json();
    assert.equal(grants.scope,scope);
    assert.equal((await doToken(codeFields)).status,400);
    const refresh={grant_type:'refresh_token',client_id:client,refresh_token:grants.refresh_token,resource};
    const refreshed=await doToken(refresh);
    assert.equal(refreshed.status,200);
    assert.equal((await doToken(refresh)).status,400);
    const current=(await refreshed.json()).refresh_token;
    const r=await revoke(formRequest(serverMetadata.revocation_endpoint,{client_id:client,token:current}));
    assert.equal(r.status,200);
    assert.equal((await doToken({...refresh,refresh_token:current})).status,400);
  } finally { globalThis.fetch=oldFetch; }
});

test('OAuth only lists four read-only tools; no CLI key downgrade, other host, or access after role removal',async() => {
  const access='gmcp_'+'b'.repeat(43), headers={authorization:'Bearer '+access};
  const oldFetch=globalThis.fetch;
  let admin=true, active=true;
  globalThis.fetch=async (input) => {
    const u=new URL(input instanceof Request?input.url:input);
    if (u.pathname.endsWith('/gareev_mcp_grants')) {
      assert.ok(u.searchParams.has('access_hash'));
      assert.ok(u.searchParams.get('access_expires_at')?.startsWith('gt.'));
      return Response.json(active?[{user_id:uid}]:[]);
    }
    if (u.pathname.endsWith('/user_roles')) return Response.json(admin?[{user_id:uid}]:[]);
    throw Error('Unexpected database request');
  };
  try {
    const h=mcpHandler(async () => ({status:401}),buildGareevMcp,authorizeMcpOAuth);
    const res=await h(mcpRequest(resource,headers));
    assert.equal(res.status,200);
    const {result}=await res.json();
    assert.deepEqual(result.tools.map((t:{name:string}) => t.name).sort(),
      ['get_blog_posts','get_broadcast_groups','get_broadcasts','get_images']);
    assert.equal((await h(mcpRequest(resource,{'x-api-key':access}))).status,401);
    assert.equal((await h(mcpRequest('https://www.gareev.work/mcp',headers))).status,401);
    admin=false;
    assert.equal((await h(mcpRequest(resource,headers))).status,403);
    active=false;
    assert.equal((await h(mcpRequest(resource,headers))).status,401);
  } finally { globalThis.fetch=oldFetch; }
});


for (const app of clients) test(app.name+' consent uses its own callback and preserves browser POST Origin', () => {
  const callback = app.callback;
  const headers = consentDocumentHeaders(app);
  assert.equal(headers['referrer-policy'], 'same-origin');
  const directives=headers['content-security-policy'].split('; ');
  assert.deepEqual(directives.filter((v)=>v.startsWith('form-action ')), [`form-action 'self' ${callback}`]);
  assert.equal(headers['cache-control'], 'no-store');
  assert.equal(redirect(callback).headers.get('referrer-policy'), 'no-referrer');
});
