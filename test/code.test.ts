import { randomBytes } from 'node:crypto';
import { expect, it } from 'vitest';
import { ALPHABET, isCode, newCode, newKey, newSeed } from '../src/code.ts';

it('códigos de cinco caracteres que no se confunden, sin favoritos', () => {
  const counts = new Map<string, number>();
  for (let i = 0; i < 10_000; i++) {
    const code = newCode(randomBytes);
    expect(isCode(code)).toBe(true);
    for (const letter of code) counts.set(letter, (counts.get(letter) ?? 0) + 1);
  }
  expect([...counts.keys()].sort().join('')).toBe([...ALPHABET].sort().join(''));
  for (const count of counts.values()) expect(Math.abs(count / (50_000 / ALPHABET.length) - 1)).toBeLessThan(0.15);
});

it('descarta los bytes que sesgarían', () => {
  const bytes = [255, 254, 248, 0, 1, 2, 3, 30];
  let at = 0;
  expect(newCode((n) => Uint8Array.from({ length: n }, () => bytes[at++ % bytes.length]!))).toBe(`ABCD${ALPHABET[30]}`);
});

it('reconoce un código', () => {
  expect(['K7M4Q', 'k7m4q'].map(isCode)).toEqual([true, true]);
  expect(['K7M4', 'K7M4QQ', 'K7M4O', 'K7M41', 'K7M4 ', ''].map(isCode)).toEqual([false, false, false, false, false, false]);
});

it('claves de 128 bits y semillas que nunca son 0', () => {
  expect(newKey(randomBytes)).toMatch(/^[0-9a-f]{32}$/);
  expect(newKey(randomBytes)).not.toBe(newKey(randomBytes));
  expect(newSeed(() => Uint8Array.of(0, 0, 0, 0))).toBe(1);
  expect(newSeed(() => Uint8Array.of(255, 255, 255, 255))).toBe(4294967295);
});
