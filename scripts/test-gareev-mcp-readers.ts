import {test, before} from 'node:test';
import assert from 'node:assert/strict';
import {canOfferPersonal, clients, digest, parseAuthorization, pkce, resource, serverMetadata} from '../lib/gareev-mcp/oauth-protocol';
import {authorizeMcpOAuth, createCode} from '../lib/gareev-mcp/oauth-store';
import {mcpHandler} from '../lib/gareev-mcp/http';
import {buildGareevMcp} from '../lib/gareev-mcp/db';
import {POST as register} from '../app/mcp/oauth/register/route';
import {POST as issue} from '../app/mcp/oauth/token/route';
import {POST as revoke} from '../app/mcp/oauth/revoke/route';

const callback = 'https://reader.example.org/oauth/callback';
const owner = '00000000-0000-4000-8000-000000000012';
const verifier = 'p'.repeat(64);
const registration = (url:string) => register(new Request(serverMetadata.registration_endpoint, {
  method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({redirect_uris:[url],client_name:'Claude',token_endpoint_auth_method:'none'}),
}));
const form = (address:string,data:Record<string,string>) =>
  new Request(address,{method:'POST',body:new URLSearchParams(data)});
const token = (data:Record<string,string>) => issue(form(serverMetadata.token_endpoint,data));
before(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL='https://project.example.org';
  process.env.SUPABASE_SERVICE_ROLE_KEY='fixture';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY='anon-fixture';
});

test('DCR signs one callback and never grants third-party clients personal access',async()=>{
  for(const uri of ['https://reader.example.org/oauth/callback?app=one','http://127.0.0.1:4123/callback','http://localhost:5678/return']) {
    const res = await registration(uri);
    assert.equal(res.status,201);
    const client = await res.json();
    assert.equal(client.client_name,new URL(uri).origin);
    const params = new URLSearchParams({client_id:client.client_id,redirect_uri:uri,resource,state:'reader',
      code_challenge_method:'S256',code_challenge:pkce(verifier),response_type:'code',scope:'mcp:read'});
    const auth = parseAuthorization(params)!;
    assert.equal(auth.app.callback,uri);
    assert.equal(canOfferPersonal(auth.app),false);
    params.set('redirect_uri',clients[0].callback);
    assert.equal(parseAuthorization(params),null);
    params.set('redirect_uri',uri);
    params.set('client_id',client.client_id+'X');
    assert.equal(parseAuthorization(params),null);
  }
  for (const uri of ['http://site.example.org/auth','file:///auth','https://example.org/#token',
    'https://user:pass@example.org/oauth','https://example.org/?state=other','https://gareev.work/redirect',
    clients[1].callback+'extra']) assert.equal((await registration(uri)).status,400);
});

test('reader OAuth uses single-use PKCE codes, public-only tools, rotation, revocation and anonymous publication policies',async()=>{
  const oldFetch = globalThis.fetch;
  const {client_id} = await (await registration(callback)).json();
  let grant:Record<string,string>|null = null;
  const calls:string[] = [];
  globalThis.fetch = async (input,init) => {
    const req = new Request(input,init);
    const u = new URL(req.url);
    const field = (name:string) => u.searchParams.get(name);
    if (u.pathname.endsWith('/blog_posts')) {
      assert.equal(req.headers.get('apikey'),'anon-fixture');
      assert.equal(field('published'),'eq.true');
      assert.doesNotMatch(field('select')!,/author_id|user_id|\*/);
      assert.equal(req.method,'GET');
      if(field('slug')==='eq.draft') return Response.json([]);
      const row = {slug:'one',title:'Article',content:'Published article',author_id:'must-not-leak'};
      return Response.json([row]);
    }
    assert.equal(u.pathname,'/rest/v1/gareev_mcp_reader_grants');
    calls.push(req.method);
    if(req.method==='POST') {
      grant=await req.json();
      return new Response(null,{status:201});
    }
    if(req.method==='PATCH') {
      assert.ok(field('expires_at')?.startsWith('gt.'));
      assert.equal(field('client_id'),'eq.'+client_id);
      if(!grant) return Response.json([]);
      if (field('code_hash')) {
        assert.ok(field('code_expires_at')?.startsWith('gt.'));
        if(field('code_hash')!=='eq.'+grant.code_hash || field('pkce_challenge')!=='eq.'+grant.pkce_challenge) return Response.json([]);
      } else if(field('refresh_hash')!=='eq.'+grant.refresh_hash) return Response.json([]);
      Object.assign(grant,await req.json());
      return Response.json([{id:'reader'}]);
    }
    if(req.method==='DELETE') {
      assert.equal(field('refresh_hash'),'eq.'+grant!.refresh_hash);
      assert.equal(field('client_id'),'eq.'+client_id);
      grant=null;
      return new Response(null,{status:204});
    }
    assert.ok(field('access_expires_at')?.startsWith('gt.'));
    assert.ok(field('expires_at')?.startsWith('gt.'));
    return Response.json(grant && field('access_hash')==='eq.'+grant.access_hash ? [{client_id}]:[]);
  };
  try {
    const code=await createCode(owner,client_id,pkce(verifier),'consent',false);
    assert.equal((grant as unknown as Record<string,string>).code_hash,digest(code));
    const fields={client_id,redirect_uri:callback,grant_type:'authorization_code',code,code_verifier:verifier};
    assert.equal((await token({...fields,code_verifier:'z'.repeat(64)})).status,400);
    const res=await token(fields);
    assert.equal(res.status,200);
    const issued=await res.json();
    assert.equal((await token(fields)).status,400);
    assert.doesNotMatch(JSON.stringify(grant),new RegExp(code+'|'+issued.access_token+'|'+issued.refresh_token));
    const handle=mcpHandler(async()=>({status:401}), buildGareevMcp, authorizeMcpOAuth);
    const send=(method:string,params:object={},bearer=issued.access_token,origin='https://reader.example.org')=>handle(new Request(resource,{
      method:'POST',headers:{'content-type':'application/json',accept:'application/json, text/event-stream',
        authorization:'Bearer '+bearer,origin},body:JSON.stringify({id:1,jsonrpc:'2.0',method,params}),
    }));
    const list=await send('tools/list');
    assert.equal(list.status,200);
    assert.equal(list.headers.get('access-control-allow-origin'),'*');
    assert.deepEqual((await list.json()).result.tools.map((tool:{name:string})=>tool.name).sort(),['get_blog_post','get_blog_posts']);
    assert.equal((await send('tools/list',{},issued.access_token,'https://other.example.org')).status,403);
    assert.equal((await send('tools/list',{},issued.refresh_token)).status,403);
    for (const name of ['get_blog_post','get_blog_posts']) {
      const r=await send('tools/call',{name,arguments:name==='get_blog_post'?{slug:'one'}:{}});
      const text=(await r.json()).result.content[0].text;
      assert.match(text,/Article/);
      assert.doesNotMatch(text,/must-not-leak/);
    }
    const draft=await send('tools/call',{name:'get_blog_post',arguments:{slug:'draft'}});
    assert.equal((await draft.json()).result.isError,true);
    const admin=await send('tools/call',{name:'get_broadcasts',arguments:{}});
    const body=await admin.json();
    assert.ok(body.error||body.result.isError);
    const refresh={client_id,grant_type:'refresh_token',refresh_token:issued.refresh_token};
    const rotated=await token(refresh);
    assert.equal(rotated.status,200);
    const next=await rotated.json();
    assert.equal((await token(refresh)).status,400);
    assert.equal((await send('tools/list')).status,401);
    assert.equal((await send('tools/list',{},next.access_token)).status,200);
    assert.equal((await revoke(form(serverMetadata.revocation_endpoint,{client_id,token:next.refresh_token}))).status,200);
    assert.equal((await send('tools/list',{},next.access_token)).status,401);
    assert.ok(calls.includes('DELETE'));
  } finally { globalThis.fetch=oldFetch; }
});
