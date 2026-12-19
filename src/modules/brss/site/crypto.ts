/** Secrets of the website's accounts. The database only ever holds hashes of them. */
import { createHash, createHmac, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { ValidationError } from '@/core/errors';

const KEY_LENGTH = 32;
// 2^15 rounds: about 60 ms and 32 MB per attempt.
const COST = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => scrypt(password.normalize('NFKC'), salt, KEY_LENGTH, COST, (error, key) => (error ? reject(error) : resolve(key))));
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('base64url')}$${(await derive(password, salt)).toString('base64url')}`;
}

/** Checks a password. With no stored hash it does the same work and fails, so timing says nothing. */
export async function passwordMatches(password: string, stored: string | null | undefined): Promise<boolean> {
  const [scheme, salt, key] = (stored ?? '').split('$');
  if (scheme !== 'scrypt' || !salt || !key) {
    await derive(password, randomBytes(16));
    return false;
  }
  const expected = Buffer.from(key, 'base64url');
  const given = await derive(password, Buffer.from(salt, 'base64url'));
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export const newToken = (): string => randomBytes(32).toString('base64url');
export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');
/** Eight digits: emailed to prove an address, good for a short time and a few tries. */
export const newCode = (): string => String(randomInt(0, 100_000_000)).padStart(8, '0');

/** Keyed, because a short code's plain hash could be reversed by trying them all. */
export function hashCode(purpose: string, email: string, code: string): string {
  const secret = process.env.LINK_SIGNING_SECRET ?? '';
  if (secret.length < 32) throw new ValidationError('Codes are not set up on this server: LINK_SIGNING_SECRET is missing.');
  return createHmac('sha256', secret).update(`brss-site:${purpose}:${email}:${code}`).digest('hex');
}

export function sameHash(a: string, b: string): boolean {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
}
