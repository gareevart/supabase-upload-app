import { newsletterDb, hashConfirmation, isConfirmationToken } from '@/lib/newsletter';
import { newsletterActionPage as page, newsletterActionParams } from '@/lib/newsletter-action';

export const runtime = 'nodejs';

const invalid = (lang: 'en' | 'ru') =>
  page(lang, lang === 'ru' ? 'Ссылка недействительна или уже использована' : 'This link is invalid or already used', 400);

// A mail scanner's GET must not confirm a subscription.
export function GET(request: Request) {
  const { token, lang } = newsletterActionParams(request);
  if (!isConfirmationToken(token)) return invalid(lang);
  return lang === 'ru'
    ? page(lang, 'Подтвердите подписку на рассылку', 200, 'Подтвердить')
    : page(lang, 'Confirm your newsletter subscription', 200, 'Confirm subscription');
}

export async function POST(request: Request) {
  const { token, lang } = newsletterActionParams(request);
  if (!isConfirmationToken(token)) return invalid(lang);
  try {
    const { data, error } = await newsletterDb().rpc('newsletter_confirm', { p_token_hash: hashConfirmation(token) });
    if (error) throw error;
    return data ? page(lang, lang === 'ru' ? 'Подписка подтверждена' : 'Subscription confirmed') : invalid(lang);
  } catch {
    return page(lang, lang === 'ru' ? 'Попробуйте ещё раз позже' : 'Try again later', 503);
  }
}
