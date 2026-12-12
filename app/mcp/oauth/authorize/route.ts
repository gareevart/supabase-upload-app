import {createServerClient, type CookieOptions} from '@supabase/ssr';
import {cookies} from 'next/headers';
import {canOfferPersonal, consentDocumentHeaders, consentMac, consentNonce, cookie, noStore, form, origin, parseAuthorization, redirect, validConsent} from '@/lib/gareev-mcp/oauth-protocol';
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

const error = (name:string, status = 400) => Response.json({error:name},{status,headers:noStore});
const csrfOptions = {path:'/', httpOnly:true, sameSite:'lax' as const, secure:true};
const escape = (s: string) => s.replace(/[&<>"']/g,(c) => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;',
})[c] ?? c);

function clientRedirect({app, state}: NonNullable<ReturnType<typeof parseAuthorization>>, result: {code:string} | {error:string}) {
  const url = new URL(app.callback);
  for (const [key,value] of Object.entries({...result,state})) url.searchParams.set(key,value);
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
    const personal = canOfferPersonal(access.app) && await isMcpAdmin(user.id);
    const nonce = consentNonce();
    jar.set(cookie,consentMac(user.id,query+'|'+personal,nonce),{...csrfOptions,maxAge:300});
    const ru = /^ru\b/i.test(request.headers.get('accept-language') ?? '');
    const name = escape(access.app.name);
    const copy = ru ? {
      title:`Подключить ${name} к Gareev?`,
      access:'Разрешите приложению читать список и тексты опубликованных статей на gareev.work. Оно не получит доступ к вашим личным данным и не сможет ничего изменить.',
      extra:'Дать доступ к моим записям и черновикам, метаданным рассылок, группам и изображениям вместо публичных статей',
      account:'Аккаунт', approve:'Разрешить чтение', deny:'Отмена',
    } : {
      title:`Connect ${name} to Gareev?`,
      access:'Allow this app to list and read published articles on gareev.work. This excludes private account data and editing.',
      extra:'Share my posts and drafts, newsletter metadata, groups and images instead of public articles',
      account:'Account', approve:'Allow read access', deny:'Cancel',
    };
    return new Response(`<!doctype html><html lang="${ru?'ru':'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>${copy.title}</title><style>
      *{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:20px;font:16px/1.5 system-ui,sans-serif;background:Canvas;color:CanvasText}main{width:100%;max-width:460px;border:1px solid color-mix(in srgb,CanvasText 20%,Canvas);border-radius:16px;padding:24px}h1{overflow-wrap:anywhere;font-size:1.45rem;line-height:1.25;margin:0}p{overflow-wrap:anywhere}.actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:20px}button{font:inherit;padding:10px 16px;border-radius:10px;border:1px solid;cursor:pointer}button[value=approve]{background:#ffda35;color:#171717;border-color:#ad930f;font-weight:650}</style></head>
      <body><main><h1>${copy.title}</h1><p>${copy.access}</p><p>${copy.account}: <strong>${escape(user.email ?? '')}</strong></p>
      <form method="post" action="/mcp/oauth/authorize"><input type="hidden" name="request" value="${escape(query)}"><input type="hidden" name="nonce" value="${nonce}">
      <input type="hidden" name="offer" value="${personal}">
      ${personal ? `<label><input type="checkbox" name="personal" value="yes"> ${copy.extra}</label>` : ''}
      <div class="actions"><button type="submit" name="decision" value="deny">${copy.deny}</button><button type="submit" name="decision" value="approve">${copy.approve}</button></div></form></main></body></html>`,{
      headers:consentDocumentHeaders(access.app),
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
    const offered = data.get('offer') === 'true';
    if (!user || !validConsent(user.id,access.canonical.toString()+'|'+offered,nonce,jar.get(cookie)?.value ?? '')) return error('access_denied',403);
    jar.set(cookie,'',{...csrfOptions,maxAge:0});
    const personal = data.get('personal') === 'yes';
    if (decision === 'deny' || (personal && (!offered || !canOfferPersonal(access.app) || !await isMcpAdmin(user.id)))) {
      return clientRedirect(access,{error:'access_denied'});
    }
    return clientRedirect(access,{code:await createCode(user.id,access.client,access.challenge,nonce,personal)});
  } catch { return error('server_error',503); }
}
