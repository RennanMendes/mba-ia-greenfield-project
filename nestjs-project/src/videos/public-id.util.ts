import { randomBytes } from 'node:crypto';
import { PUBLIC_ID_LENGTH } from './video.constants';

const ALPHABET =
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
// Largest multiple of 62 below 256: bytes above it are discarded to avoid
// modulo bias when mapping a random byte onto the alphabet.
const MAX_UNBIASED_BYTE = 256 - (256 % ALPHABET.length);

/** Generates an 11-character base62 identifier from a CSPRNG (TD-07). */
export function generatePublicId(): string {
  let id = '';
  while (id.length < PUBLIC_ID_LENGTH) {
    for (const byte of randomBytes(PUBLIC_ID_LENGTH * 2)) {
      if (byte >= MAX_UNBIASED_BYTE) continue;
      id += ALPHABET[byte % ALPHABET.length];
      if (id.length === PUBLIC_ID_LENGTH) break;
    }
  }
  return id;
}

export const PUBLIC_ID_PATTERN = new RegExp(
  `^[0-9A-Za-z]{${PUBLIC_ID_LENGTH}}$`,
);
