# Newsletter: safe rollout

## What changes

- A subscription request reserves a rate-limited confirmation in Postgres. It does not activate a subscription.
- Confirmation requires a POST from the link page, so a mail scanner's GET cannot opt in. Tokens expire after 24 hours and may only be used once.
- Both manual and scheduled sends recheck eligibility and hand Resend one message per address. Each message carries its own unsubscribe link and one-click headers. Old links cannot cancel a later confirmation.
- Existing subscriber and group records are preserved. Historical records have no verifiable confirmation, so they and manually entered addresses are excluded from delivery until they opt in. There is no automatic migration email or blanket activation. Review this audience change before promoting.
- A worker claims a broadcast once. After a partial failure or an interrupted send, verify individual Resend records by the `broadcast_id` tag before creating a follow-up campaign. Do not reset the claim or blindly resend; an interrupted worker may already have handed off messages in that batch.

## Checks and rollout order

1. Pause scheduled/manual newsletter sends for rollout (do not retry existing failed broadcasts). Keep unrelated blog, OTP and post publication flows unchanged.
2. On a disposable Postgres/Supabase database, apply `migrations/20261202_newsletter_consent.sql`, then run `migrations/tests/newsletter_consent.sql`. Run `npm test -- --runInBand lib/__tests__/newsletter.test.ts app/components/Subscribe/__tests__/Subscribe.test.tsx`.
3. For one real test message, use an isolated database and a preview restricted to the approved mailbox. Configure server-only `NEWSLETTER_SECRET` (random, at least 32 characters), `NEWSLETTER_TEST_RECIPIENT`, `NEWSLETTER_ORIGIN` (the preview HTTPS origin accessible to the tester), `RESEND_API_KEY` and `RESEND_FROM_EMAIL` (verified sender, no onboarding fallback). Disable campaign cron for this preview. Confirm receipt, activate via the link, and verify opt-out. Do not configure the test recipient in production. Keep the production signing secret stable so existing unsubscribe links remain valid.
4. Configure production variables and a verified sender. Apply the database migration before promoting the application: the prior public form is temporarily fail-closed after revoking old writes. Promote the reviewed build, verify only the authorized one-address scenario, then resume broadcasts.
5. If a rollback is needed, keep old direct database writes revoked and keep campaigns disabled until a safe build is restored. Do not restart the old multi-address sender.

The server-side limit is atomic across instances: 5-minute cooldown and at most 3 requests per address in 24 hours, up to 10 requests per hour per trusted Vercel IP (or a shared fallback bucket), and 50 per hour globally. Failed provider submissions still count.
