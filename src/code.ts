export type Random = (bytes: number) => Uint8Array;

/** Sin 0/O ni 1/I/L. */
export const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const LENGTH = 5;
/** De ahí en adelante, unas letras saldrían más que otras. */
const FAIR = 256 - (256 % ALPHABET.length);

export function newCode(random: Random): string {
  let code = '';
  while (code.length < LENGTH) for (const byte of random(LENGTH - code.length)) if (byte < FAIR) code += ALPHABET[byte % ALPHABET.length];
  return code;
}

export const isCode = (text: string): boolean => text.length === LENGTH && [...text.toUpperCase()].every((letter) => ALPHABET.includes(letter));

/** Con ella, y solo con ella, se vuelve a un asiento. */
export const newKey = (random: Random): string => Array.from(random(16), (byte) => byte.toString(16).padStart(2, '0')).join('');

/** De 1 a 4294967295. */
export const newSeed = (random: Random): number => Math.max(1, random(4).reduce((sum, byte) => sum * 256 + byte, 0));
