import { NextResponse } from 'next/server';
import {
  newsletterLanguage, newsletterSafetyHeaders, normalizeNewsletterEmail, readNewsletterJson, requestNewsletterConfirmation
} from '@/lib/newsletter';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const headers = newsletterSafetyHeaders();
  const body = await readNewsletterJson(request);
  const email = normalizeNewsletterEmail(body?.email);
  if (!email) return NextResponse.json({ error: 'invalid_email' }, { status: 400, headers });

  try {
    await requestNewsletterConfirmation(email, newsletterLanguage(body?.language), request);
    return NextResponse.json({ accepted: true }, { status: 202, headers });
  } catch {
    console.error('Newsletter confirmation request failed');
    return NextResponse.json({ error: 'unavailable' }, { status: 503, headers });
  }
}
