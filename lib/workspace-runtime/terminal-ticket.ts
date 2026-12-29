import 'server-only';
import {createCipheriv, createDecipheriv, hkdfSync, randomBytes} from 'node:crypto';
import {z} from 'zod';

const state = z.strictObject({
  id: z.string().min(1).max(128),
  input: z.int().nonnegative(), output: z.int().nonnegative(),
  idleAt: z.int().positive(), endAt: z.int().positive(),
});
const payload = z.strictObject({session: state, expires: z.int().positive()});
export type TerminalSession = z.infer<typeof state>;

// Each new Vercel connection can land on a different process. The browser
// carries a short-lived opaque handoff, never the upstream session id. An
// authenticated upgrade is still mandatory. Keep tickets out of URLs/logs.
export function terminalTickets(secret: string, scope: string[]) {
  if (!secret) throw new Error('Missing terminal configuration');
  const key = Buffer.from(hkdfSync('sha256', secret, 'workspace-terminal-v1', JSON.stringify(scope), 32));
  return {
    issue(session: TerminalSession) {
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, nonce);
      const encrypted = cipher.update(JSON.stringify({session, expires: Date.now() + 20_000}));
      return Buffer.concat([nonce, encrypted, cipher.final(), cipher.getAuthTag()]).toString('base64url');
    },
    read(ticket: string): TerminalSession | undefined {
      try {
        const raw = Buffer.from(ticket, 'base64url');
        const cipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
        cipher.setAuthTag(raw.subarray(-16));
        const plain = Buffer.concat([cipher.update(raw.subarray(12, -16)), cipher.final()]);
        const data = payload.parse(JSON.parse(plain.toString('utf8')));
        if (data.expires > Date.now()) return data.session;
      } catch { /* Reject malformed tickets, including those from another binding. */ }
      return undefined;
    },
  };
}
