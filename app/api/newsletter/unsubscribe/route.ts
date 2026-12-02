import { newsletterDb, newsletterSafetyHeaders, readUnsubscribeToken } from '@/lib/newsletter';
import { newsletterActionPage as page, newsletterActionParams } from '@/lib/newsletter-action';

export const runtime = 'nodejs';

// GET renders the footer link's confirmation screen; mailbox one-click uses POST.
export function GET(request: Request) {
  const { lang } = newsletterActionParams(request);
  return page(lang, lang === 'ru' ? 'Отписаться от рассылки?' : 'Unsubscribe from the newsletter?', 200,
    lang === 'ru' ? 'Отписаться' : 'Unsubscribe');
}

export async function POST(request: Request) {
  const { token, lang } = newsletterActionParams(request);
  try {
    const consentId = readUnsubscribeToken(token);
    if (!consentId) return page(lang, lang === 'ru' ? 'Ссылка недействительна' : 'This link is invalid', 400);
    const { data, error } = await newsletterDb().rpc('newsletter_unsubscribe', { p_consent_id: consentId });
    if (error) throw error;
    if (!data) return page(lang, lang === 'ru' ? 'Ссылка больше не действует' : 'This link is no longer valid', 400);
    if (/^(multipart\/form-data|application\/x-www-form-urlencoded)/i.test(request.headers.get('content-type') || '')
      && request.headers.get('sec-fetch-mode') !== 'navigate') {
      return new Response(null, { status: 204, headers: newsletterSafetyHeaders() });
    }
    return page(lang, lang === 'ru' ? 'Вы отписались' : 'You have unsubscribed');
  } catch {
    return page(lang, lang === 'ru' ? 'Попробуйте ещё раз позже' : 'Try again later', 503);
  }
}
