import {createServerClient, type CookieOptions} from '@supabase/ssr';
import {cookies} from 'next/headers';
import {callback, consentMac, consentNonce, cookie, error, form, noStore, origin, parseAuthorization, redirect, validConsent} from '@/lib/gareev-mcp/oauth-protocol';
import {createCode, isMcpAdmin} from '@/lib/gareev-mcp/oauth-store';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

async function session() {
  const jar = await cookies();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error('Missing site auth configuration');
  const supabase = createServerClient(url,key,{cookies:{
    getAll:() => jar.getAll(), setAll:(values: Array<{name:string;value:string;options:CookieOptions}>) => {
      for(const {name, value, options} of values) jar.set(name,value,options);
    },
  }});
  const {data, error} = await supabase.auth.getUser();
  if (error && error.name !== 'AuthSessionMissingError' && error.status !== 401 && error.status !== 403) throw error;
  return {jar,user:data.user};
}

const csrfOptions = {path:'/', httpOnly:true, sameSite:'lax' as const, secure:true};
const escape = (s: string) => s.replace(/[&<>"']/g,(c) => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;',
})[c] ?? c);

function clientRedirect(state: string, result: {code:string} | {error:string}) {
  const url = new URL(callback);
  url.search = new URLSearchParams({...result,state}).toString();
  return redirect(url.href);
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    // Pin the origin; valid application sessions are never portable to preview aliases.
    if (url.origin !== origin) return error('invalid_target');
    const access = parseAuthorization(url.searchParams);
    if (!access) return error('invalid_request');
    const query = access.canonical.toString();
    const {jar,user} = await session();
    if (!user) return redirect(origin+'/auth?'+new URLSearchParams({mcp_request:query}));
    if (!await isMcpAdmin(user.id)) return clientRedirect(access.state,{error:'access_denied'});
    const nonce = consentNonce();
    jar.set(cookie,consentMac(user.id,query,nonce),{...csrfOptions,maxAge:300});
    const ru = /^ru\b/i.test(request.headers.get('accept-language') ?? '');
    const copy = ru ? {
      title:'Подключить Claude к Gareev?', access:'Claude сможет читать список твоих записей и черновиков, метаданные рассылок, группы и изображения. Он не сможет публиковать, отправлять письма или менять данные.',
      account:'Аккаунт', approve:'Разрешить чтение', deny:'Отмена',
    } : {
      title:'Connect Claude to Gareev?', access:'Claude can read your list of posts and drafts, newsletter metadata, groups, and images. It cannot publish, send email, or change data.',
      account:'Account', approve:'Allow read access', deny:'Cancel',
    };
    return new Response(`<!doctype html><html lang="${ru?'ru':'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>${copy.title}</title><style>
      *{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:20px;font:16px/1.5 system-ui,sans-serif;background:Canvas;color:CanvasText}main{width:100%;max-width:460px;border:1px solid color-mix(in srgb,CanvasText 20%,Canvas);border-radius:16px;padding:24px}h1{font-size:1.45rem;line-height:1.25;margin:0}p{overflow-wrap:anywhere}form{display:flex;gap:8px;flex-wrap:wrap;margin-top:20px}button{font:inherit;padding:10px 16px;border-radius:10px;border:1px solid;cursor:pointer}button[value=approve]{background:#ffda35;color:#171717;border-color:#ad930f;font-weight:650}</style></head>
      <body><main><h1>${copy.title}</h1><p>${copy.access}</p><p>${copy.account}: <strong>${escape(user.email ?? '')}</strong></p>
      <form method="post" action="/mcp/oauth/authorize"><input type="hidden" name="request" value="${escape(query)}"><input type="hidden" name="nonce" value="${nonce}">
      <button type="submit" name="decision" value="deny">${copy.deny}</button><button type="submit" name="decision" value="approve">${copy.approve}</button></form></main></body></html>`,{
      headers:{...noStore,'content-type':'text/html; charset=utf-8',
        'content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"},
    });
  } catch { return error('server_error',503); }
}

export async function POST(request: Request) {
  if (new URL(request.url).origin !== origin || request.headers.get('origin') !== origin) return error('access_denied',403);
  let data: URLSearchParams;
  try { data = await form(request); } catch { return error('invalid_request'); }
  try {
    const access = parseAuthorization(new URLSearchParams(data.get('request') ?? ''));
    const decision = data.get('decision');
    const nonce = data.get('nonce') ?? '';
    if (!access || (decision !== 'approve' && decision !== 'deny')) return error('invalid_request');
    const {jar,user} = await session();
    if (!user || !validConsent(user.id,access.canonical.toString(),nonce,jar.get(cookie)?.value ?? '')) return error('access_denied',403);
    jar.set(cookie,'',{...csrfOptions,maxAge:0});
    if (decision === 'deny' || !await isMcpAdmin(user.id)) return clientRedirect(access.state,{error:'access_denied'});
    return clientRedirect(access.state,{code:await createCode(user.id,access.client,access.challenge,nonce)});
  } catch { return error('server_error',503); }
}
