import { newsletterLanguage, newsletterSafetyHeaders } from '@/lib/newsletter';

export function newsletterActionParams(request: Request) {
  const params = new URL(request.url).searchParams;
  return { token: params.get('token') ?? '', lang: newsletterLanguage(params.get('lang')) };
}

export function newsletterActionPage(
  lang: 'en' | 'ru',
  message: string,
  status = 200,
  button?: string,
) {
  // All text is static application copy; never interpolate the token or email into HTML.
  const html = '<!doctype html><html lang="' + lang + '"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">'
    + '<title>Gareev Newsletter</title></head><body><main><h1>' + message + '</h1>'
    + (button ? '<form method="post"><button type="submit">' + button + '</button></form>' : '')
    + '</main></body></html>';
  return new Response(html, { status, headers: newsletterSafetyHeaders({
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  }) });
}
