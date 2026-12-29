import { describe, expect, it } from 'vitest';
import examples from '../protocol/examples.json' with { type: 'json' };
import { LIMITS, PROTOCOL, ServerMessageSchema, parseClient } from '../src/protocol.ts';

const text = (value: unknown) => JSON.stringify(value);

describe('ejemplos', () => {
  it('son de esta versión', () => expect(examples.protocol).toBe(PROTOCOL));
  it.each(examples.client.valid)('se acepta $t', (message) => expect(parseClient(text(message))).toEqual(message));
  it.each(examples.client.invalid.map((message) => [text(message)]))('se rechaza %s', (message) => expect(parseClient(message)).toBeNull());
  it.each(examples.server.valid)('el servidor puede enviar $t', (message) => expect(ServerMessageSchema.parse(message)).toEqual(message));
});

describe('lo que llega de fuera', () => {
  it('JSON roto', () => {
    for (const broken of ['', '{', 'hola', '{"t":"start"', '\u0000']) expect(parseClient(broken)).toBeNull();
  });

  it('el tamaño se cuenta en bytes', () => {
    const card = (length: number, letter = 'a') => text({ t: 'card', card: letter.repeat(length), ready: true });
    expect(parseClient(card(1000))).not.toBeNull();
    expect(parseClient(card(1001))).toBeNull();
    expect(parseClient(card(1000, '語'))).toBeNull();
    expect(parseClient(`${text({ t: 'start' })}${' '.repeat(LIMITS.message)}`)).toBeNull();
    const copy = (bytes: number) => {
      const empty = text({ t: 'copy', n: 1, hash: 'a'.repeat(64), state: '' });
      return text({ t: 'copy', n: 1, hash: 'a'.repeat(64), state: 'x'.repeat(bytes - empty.length) });
    };
    expect(parseClient(copy(LIMITS.copy))).not.toBeNull();
    expect(parseClient(copy(LIMITS.copy + 1))).toBeNull();
  });

  it('de otra versión del protocolo solo se lee la versión', () => {
    expect(parseClient(text({ t: 'join', v: 2, algo: 'nuevo' }))).toEqual({ t: 'other' });
    expect(parseClient(text({ t: 'start', v: 2 }))).toBeNull();
  });
});
