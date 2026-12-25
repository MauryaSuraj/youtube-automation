import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { ServiceUnavailableException } from '@nestjs/common';

function key() {
  const raw = process.env.YOUTUBE_TOKEN_KEY ?? '';
  if (!/^[a-f0-9]{64}$/i.test(raw)) throw new ServiceUnavailableException('YOUTUBE_TOKEN_KEY must be 32 random bytes encoded as 64 hex characters');
  return Buffer.from(raw, 'hex');
}
export function encryptSecret(value: string, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  cipher.setAAD(Buffer.from(context));
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map(item => item.toString('base64url')).join('.');
}
export function decryptSecret(value: string, context: string): string {
  const [iv, tag, data] = value.split('.').map(part => Buffer.from(part, 'base64url'));
  const decipher = createDecipheriv('aes-256-gcm', key(), iv);
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}
