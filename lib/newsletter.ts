import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/types';
import { getResend } from '@/lib/resend';

export type NewsletterLanguage = 'en' | 'ru';
export const newsletterLanguage = (value: unknown): NewsletterLanguage => value === 'ru' ? 'ru' : 'en';

export function normalizeNewsletterEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  const [local] = email.split('@');
  return email.length <= 254 && local.length <= 64 &&
    /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(email) ? email : null;
}

export const newsletterDb = () => createClient<Database>(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { autoRefreshToken: false, persistSession: false } }
);

function secret() {
  const key = process.env.NEWSLETTER_SECRET;
  if (!key || key.length < 32) throw new Error('Newsletter signing key is not configured');
  return key;
}

export function newsletterFrom() {
  const from = process.env.RESEND_FROM_EMAIL;
  if (!from || from.includes('@resend.dev')) throw new Error('Newsletter sender is not configured');
  return from;
}

export function newsletterLink(path: string) {
  if (process.env.VERCEL_ENV === 'preview' && !process.env.NEWSLETTER_ORIGIN) {
    throw new Error('Preview newsletter origin is not configured');
  }
  const origin = new URL(process.env.NEWSLETTER_ORIGIN || 'https://www.gareev.work');
  if (origin.protocol !== 'https:' || origin.username || origin.password) throw new Error('Invalid newsletter origin');
  return new URL(path, origin.origin);
}

export const hashConfirmation = (token: string) => createHash('sha256').update(token).digest('hex');
export const isConfirmationToken = (value: string) => /^[a-f0-9]{64}$/.test(value);
const sign = (purpose: string, value: string) =>
  createHmac('sha256', secret()).update(purpose + ':' + value).digest('base64url');

export function unsubscribeToken(consentId: string): string {
  return consentId + '.' + sign('unsubscribe', consentId);
}

export function readUnsubscribeToken(token: string): string | null {
  if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}\.[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const [id] = token.split('.');
  return timingSafeEqual(Buffer.from(token), Buffer.from(unsubscribeToken(id))) ? id : null;
}

export function newsletterSafetyHeaders(extra?: Record<string, string>) {
  return {
    'Cache-Control': 'private, no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex, nofollow',
    ...extra
  };
}

export async function readNewsletterJson(request: Request): Promise<Record<string, unknown> | null> {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '') || !request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 2048) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

export function canSendNewsletterTo(email: string) {
  return process.env.VERCEL_ENV !== 'preview'
    || normalizeNewsletterEmail(process.env.NEWSLETTER_TEST_RECIPIENT) === email;
}

export async function requestNewsletterConfirmation(email: string, language: NewsletterLanguage, request: Request) {
  if (!canSendNewsletterTo(email) || (process.env.VERCEL_ENV === 'preview' && !process.env.NEWSLETTER_ORIGIN)) {
    throw new Error('Newsletter preview sending is not enabled for this recipient');
  }
  // On Vercel use only its platform-owned header; when unavailable the global cap still applies.
  const clientIp = process.env.VERCEL === '1' ? request.headers.get('x-vercel-forwarded-for')?.trim() : null;
  const ipHash = sign('rate-limit', clientIp && isIP(clientIp) ? clientIp : 'unknown');
  const from = newsletterFrom();
  const link = newsletterLink('/api/newsletter/confirm');
  const token = randomBytes(32).toString('hex');
  link.searchParams.set('token', token);
  link.searchParams.set('lang', language);
  const hash = hashConfirmation(token);
  const { data: shouldSend, error } = await newsletterDb().rpc('newsletter_request', {
    p_email: email, p_ip_hash: ipHash, p_token_hash: hash,
  });
  if (error) throw new Error('Could not reserve newsletter confirmation');
  if (!shouldSend) return;
  const ru = language === 'ru';
  const { error: sendError } = await getResend().emails.send({
    from, to: email,
    subject: ru ? 'Подтвердите подписку на рассылку Gareev' : 'Confirm your Gareev newsletter subscription',
    text: (ru ? 'Подтвердите подписку по ссылке (действует 24 часа):' : 'Confirm your subscription using this link (valid for 24 hours):')
      + '\n\n' + link.toString() + '\n\n'
      + (ru ? 'Если вы не запрашивали подписку, проигнорируйте это письмо.' : 'If you did not request this subscription, ignore this email.'),
  }, { idempotencyKey: 'newsletter-confirm-' + hash });
  if (sendError) throw new Error('Could not send newsletter confirmation');
}
