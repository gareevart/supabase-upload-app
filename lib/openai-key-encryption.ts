import {createCipheriv, createDecipheriv, randomBytes} from 'node:crypto';

const INPUT_PATTERN = /^sk-[A-Za-z0-9_-]{17,509}$/;

export function normalizeOpenAiKey(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 520) return null;
  const key = value.trim();
  return INPUT_PATTERN.test(key) ? key : null;
}

export function openAiKeyConfig(value = process.env.OPENAI_KEY_ENCRYPTION_SECRET): Buffer | null {
  return value && /^[0-9a-f]{64}$/i.test(value) ? Buffer.from(value, 'hex') : null;
}

function ownerData(owner: string) {
  return Buffer.from('gareev:openai-key:v1:' + owner, 'utf8');
}

export function encryptOpenAiKey(key: string, owner: string, secret: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', secret, iv);
  cipher.setAAD(ownerData(owner));
  const ciphertext = Buffer.concat([cipher.update(key, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ciphertext.toString('base64url')].join('.');
}

export function decryptOpenAiKey(envelope: string, owner: string, secret: Buffer): string {
  const [version, iv, tag, ciphertext, extra] = envelope.split('.');
  if (version !== 'v1' || !iv || !tag || !ciphertext || extra !== undefined) throw new Error('Invalid credential envelope');
  const decipher = createDecipheriv('aes-256-gcm', secret, Buffer.from(iv, 'base64url'));
  decipher.setAAD(ownerData(owner));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64url')), decipher.final()]).toString('utf8');
}
