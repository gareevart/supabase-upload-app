/** @jest-environment node */
import { POST as subscribe } from '@/app/api/newsletter/route';
import { GET as confirmPage, POST as confirm } from '@/app/api/newsletter/confirm/route';
import { GET as unsubscribePage, POST as unsubscribe } from '@/app/api/newsletter/unsubscribe/route';
import { hashConfirmation, readUnsubscribeToken, unsubscribeToken } from '@/lib/newsletter';
import { claimNewsletterBroadcast, NoNewsletterRecipients, sendNewsletterBroadcast } from '@/lib/newsletter-broadcast';

const mockRpc = jest.fn();
const mockMail = jest.fn();
const mockBatch = jest.fn();
jest.mock('@supabase/supabase-js', () => ({createClient: () => ({rpc: mockRpc})}));
jest.mock('@/lib/resend', () => ({
    getResend: () => ({emails: {send: mockMail}, batch: {send: mockBatch}}),
}));

const base = 'https://www.example.com';
const consent = '00000000-0000-4000-a000-000000000001';
const admin = '00000000-0000-4000-a000-000000000002';
const address = 'reader@example.net';
const secondAddress = 'second@example.net';
const subscribeRequest = (email: unknown) => new Request(base + '/api/newsletter', {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({email}),
});
const broadcast = (recipients: string[]) => ({
    id: admin, subject: 'Newsletter', recipients, status: 'sending', content_html: null, content: '',
    scheduled_for: null, created_at: '', updated_at: '', user_id: null, sent_at: null,
    broadcast_id: null, total_recipients: recipients.length, opened_count: null, clicked_count: null,
} as const);

beforeEach(() => {
    mockRpc.mockReset();
    mockMail.mockReset();
    mockBatch.mockReset();
    delete process.env.VERCEL_ENV;
    delete process.env.NEWSLETTER_TEST_RECIPIENT;
    process.env.NEWSLETTER_ORIGIN = base;
    process.env.NEWSLETTER_SECRET = 'fake-test-key-which-is-longer-than-32-characters';
    process.env.RESEND_FROM_EMAIL = 'News <news@example.com>';
});

test('validates input before touching the database or sending', async () => {
    expect((await subscribe(subscribeRequest('nonsense'))).status).toBe(400);
    expect((await subscribe(subscribeRequest('x'.repeat(4000)))).status).toBe(400);
    expect(mockRpc).not.toHaveBeenCalled();
    expect(mockMail).not.toHaveBeenCalled();
});

test('normalizes the address, sends to one mailbox, and confirms only on POST', async () => {
    mockRpc.mockResolvedValue({data: true, error: null});
    mockMail.mockResolvedValue({data: {id: 'test'}, error: null});
    expect((await subscribe(subscribeRequest('  READER@EXAMPLE.NET  '))).status).toBe(202);
    expect(mockMail.mock.calls[0][0].to).toBe(address);
    const link = mockMail.mock.calls[0][0].text.match(/https:\/\/[^\s]+/)[0];
    const token = new URL(link).searchParams.get('token')!;
    expect(mockRpc.mock.calls[0][1]).toMatchObject({p_email: address, p_token_hash: hashConfirmation(token)});
    expect(mockRpc.mock.calls[0][1].p_token_hash).not.toBe(token);
    expect((await confirmPage(new Request(link))).status).toBe(200);
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect((await confirm(new Request(link, {method: 'POST'}))).status).toBe(200);
    expect(mockRpc.mock.calls[1]).toEqual(['newsletter_confirm', {p_token_hash: hashConfirmation(token)}]);
});

test('throttled and already-confirmed addresses get the same response without another email', async () => {
    mockRpc.mockResolvedValue({data: false, error: null});
    const response = await subscribe(subscribeRequest(address));
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({accepted: true});
    expect(mockMail).not.toHaveBeenCalled();
});

test('unsubscribe rejects tampering and only applies valid links on POST', async () => {
    mockRpc.mockResolvedValue({data: true, error: null});
    const token = unsubscribeToken(consent);
    const url = base + '/api/newsletter/unsubscribe?token=' + token;
    expect(readUnsubscribeToken(token)).toBe(consent);
    expect((await unsubscribePage(new Request(url))).status).toBe(200);
    expect(mockRpc).not.toHaveBeenCalled();
    expect((await unsubscribe(new Request(url + 'x', {method: 'POST'}))).status).toBe(400);
    expect(mockRpc).not.toHaveBeenCalled();
    const response = await unsubscribe(new Request(url, {
        method: 'POST', body: new URLSearchParams({'List-Unsubscribe': 'One-Click'}),
    }));
    expect(response.status).toBe(204);
    expect(mockRpc).toHaveBeenCalledWith('newsletter_unsubscribe', {p_consent_id: consent});
});

test('sends one message per currently eligible recipient without exposing other addresses', async () => {
    mockRpc.mockResolvedValue({data: [
        {email: address, consent_id: consent},
        {email: secondAddress, consent_id: admin},
    ], error: null});
    mockBatch.mockResolvedValue({data: {data: [{id: 'first'}, {id: 'second'}]}, error: null});
    const recipients = ['blocked@example.net', address, secondAddress, ' READER@EXAMPLE.NET '];
    await expect(sendNewsletterBroadcast(broadcast(recipients), '<body>Hello</body>')).resolves.toEqual({id: 'first', sentCount: 2});
    expect(mockRpc).toHaveBeenCalledWith('newsletter_recipients', {p_emails: ['blocked@example.net', address, secondAddress]});
    const [messages, options] = mockBatch.mock.calls[0];
    expect(messages.map((m: {to: string[]}) => m.to)).toEqual([[address], [secondAddress]]);
    expect(JSON.stringify(messages[0])).not.toContain(secondAddress);
    expect(messages[0].headers['List-Unsubscribe']).not.toBe(messages[1].headers['List-Unsubscribe']);
    expect(messages[0].headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect(messages[0].html).toMatch(/Unsubscribe.+<\/body>$/);
    expect(options.idempotencyKey).toMatch(/^newsletter-/);
});

test('does not call Resend if no addresses have consent or consent cannot be verified', async () => {
    mockRpc.mockResolvedValueOnce({data: [], error: null}).mockResolvedValueOnce({data: null, error: {}});
    await expect(sendNewsletterBroadcast(broadcast([address]), 'Hello')).rejects.toBeInstanceOf(NoNewsletterRecipients);
    await expect(sendNewsletterBroadcast(broadcast([address]), 'Hello')).rejects.toThrow('Could not verify');
    expect(mockBatch).not.toHaveBeenCalled();
});

test('scheduled and manual send both require an unclaimed row', async () => {
    let claimed = false;
    const update = jest.fn(() => ({
        eq: () => query, is: () => query, lte: () => query, in: () => query, select: () => query,
        maybeSingle: async () => {
            if (claimed) return {data: null, error: null};
            claimed = true;
            return {data: broadcast([address]), error: null};
        },
    }));
    const query = update();
    const db = {from: () => ({update})} as unknown as Parameters<typeof claimNewsletterBroadcast>[0];
    const results = await Promise.all([
        claimNewsletterBroadcast(db, admin),
        claimNewsletterBroadcast(db, admin, '2026-12-02T00:00:00Z'),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(update).toHaveBeenCalledWith(expect.objectContaining({status: 'sending', newsletter_delivery_claimed_at: expect.any(String)}));
});

test('preview only sends to the explicitly configured test mailbox', async () => {
    process.env.VERCEL_ENV = 'preview';
    process.env.NEWSLETTER_TEST_RECIPIENT = address;
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
        expect((await subscribe(subscribeRequest(secondAddress))).status).toBe(503);
        expect(mockRpc).not.toHaveBeenCalled();
        expect(mockMail).not.toHaveBeenCalled();
        mockRpc.mockResolvedValue({data: false, error: null});
        expect((await subscribe(subscribeRequest(address))).status).toBe(202);
    } finally {
        log.mockRestore();
    }
});
