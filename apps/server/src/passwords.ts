import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

// Passwords: scrypt from node:crypto (no native addon), stored as scrypt$<saltB64>$<keyB64>.

const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 } as const;
const SALT_BYTES = 32;
const KEY_BYTES = 64;
const SCHEME = 'scrypt';

function derive(plain: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(plain, salt, KEY_BYTES, SCRYPT_PARAMS, (error, key) =>
      error === null ? resolve(key) : reject(error),
    );
  });
}

export async function hashPassword(plain: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await derive(plain, salt);
  return [SCHEME, salt.toString('base64'), key.toString('base64')].join('$');
}

/** False for the unusable '!' hash and for any malformed stored value. */
export async function verifyPassword(plain: string, stored: string): Promise<boolean> {
  const [scheme, saltB64, keyB64, extra] = stored.split('$');
  if (scheme !== SCHEME || saltB64 === undefined || keyB64 === undefined || extra !== undefined) {
    return false;
  }
  const salt = Buffer.from(saltB64, 'base64');
  const expected = Buffer.from(keyB64, 'base64');
  if (salt.length !== SALT_BYTES || expected.length !== KEY_BYTES) return false;
  const actual = await derive(plain, salt);
  return timingSafeEqual(actual, expected);
}
