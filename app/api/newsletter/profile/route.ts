import { NextResponse } from 'next/server';
import { withApiAuth } from '@/app/auth/withApiAuth';
import {
  newsletterDb, newsletterLanguage, newsletterSafetyHeaders, normalizeNewsletterEmail,
  readNewsletterJson, requestNewsletterConfirmation
} from '@/lib/newsletter';

export const runtime = 'nodejs';
const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: newsletterSafetyHeaders() });

async function accountEmail(id: string) {
  const { data, error } = await newsletterDb().auth.admin.getUserById(id);
  if (error) throw error;
  return data.user?.email_confirmed_at ? normalizeNewsletterEmail(data.user.email) : null;
}

export const GET = withApiAuth(async (_request, user) => {
  const email = await accountEmail(user.id);
  if (!email) return json({ subscribed: false });
  const { data, error } = await newsletterDb().rpc('newsletter_recipients', { p_emails: [email] });
  if (error) throw error;
  return json({ subscribed: data.length > 0 });
});

export const POST = withApiAuth(async (request, user) => {
  const body = await readNewsletterJson(request);
  if (typeof body?.enabled !== 'boolean') return json({ error: 'invalid_request' }, 400);
  const email = await accountEmail(user.id);
  if (!email) return json({ error: 'email_not_verified' }, 403);
  if (!body.enabled) {
    const { error } = await newsletterDb().rpc('newsletter_optout', { p_email: email, p_consent_id: null });
    if (error) throw error;
    return json({ subscribed: false });
  }
  await requestNewsletterConfirmation(email, newsletterLanguage(body.language), request);
  return json({ accepted: true }, 202);
});
