import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/types';
import { getResend } from '@/lib/resend';
import { canSendNewsletterTo, newsletterDb, newsletterFrom, newsletterLink, normalizeNewsletterEmail, unsubscribeToken } from '@/lib/newsletter';

type Broadcast = Database['public']['Tables']['sent_mails']['Row'];

export async function claimNewsletterBroadcast(
  db: SupabaseClient<Database>,
  id: string,
  dueAt?: string,
) {
  let query = db.from('sent_mails').update({
    status: 'sending', newsletter_delivery_claimed_at: new Date().toISOString(),
  }).eq('id', id).is('newsletter_delivery_claimed_at', null);
  query = dueAt ? query.eq('status', 'scheduled').lte('scheduled_for', dueAt)
    : query.in('status', ['draft', 'scheduled']);
  const { data, error } = await query.select('*').maybeSingle();
  if (error) throw new Error('Could not claim broadcast');
  return data;
}

export class NoNewsletterRecipients extends Error {}

export async function sendNewsletterBroadcast(broadcast: Broadcast, html: string) {
  const db = newsletterDb();
  const from = newsletterFrom();
  const recipients = Array.from(new Set(
    broadcast.recipients.map(normalizeNewsletterEmail).filter((email): email is string => email !== null)
  )).filter(canSendNewsletterTo).sort();
  const resend = getResend();
  let firstId: string | undefined;
  let sentCount = 0;

  for (let index = 0; index < recipients.length; index += 100) {
    // Resolve consent again immediately before handing each batch to the mail provider.
    const { data, error } = await db.rpc('newsletter_recipients', { p_emails: recipients.slice(index, index + 100) });
    if (error) throw new Error('Could not verify current recipient consent');
    if (!data.length) continue;

    const messages = data.map(({ email, consent_id }) => {
      const link = newsletterLink('/api/newsletter/unsubscribe');
      link.searchParams.set('token', unsubscribeToken(consent_id));
      const url = link.toString();
      const footer = '<p><a href="' + url + '">Unsubscribe / Отписаться</a></p>';
      const body = /<\/body\s*>/i.test(html) ? html.replace(/<\/body\s*>/i, footer + '</body>') : html + footer;
      return {
        from,
        to: [email],
        subject: broadcast.subject,
        html: body,
        headers: { 'List-Unsubscribe': '<' + url + '>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
        tags: [{ name: 'broadcast_id', value: broadcast.id }],
      };
    });
    const fingerprint = createHash('sha256').update(JSON.stringify(messages)).digest('hex');
    const result = await resend.batch.send(messages, { idempotencyKey: 'newsletter-' + broadcast.id + '-' + fingerprint });
    if (result.error || result.data?.data.length !== messages.length) {
      // Never automatically retry with a changed recipient set after a possibly successful call.
      throw new Error('Newsletter batch was not fully acknowledged');
    }
    firstId ??= result.data.data[0].id;
    sentCount += messages.length;
  }

  if (!firstId) throw new NoNewsletterRecipients('No confirmed recipients remain');
  return { id: firstId, sentCount };
}
