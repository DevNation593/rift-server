import { z } from 'zod';

/** Subirla si un teléfono con la versión anterior dejaría de entenderse con el servidor. */
export const PROTOCOL = 1;
/** Bytes por mensaje. Solo la copia de la partida puede ser mayor. */
export const LIMITS = { message: 2048, copy: 65_536 } as const;
export const SEATS = 4;

/** Lo que el servidor sabe de un jugador. Todo lo demás son números y textos que no interpreta. */
export const ORDERS = ['away', 'back', 'retire', 'leave'] as const;
export const ERRORS = ['protocol', 'version', 'missing', 'full', 'started', 'taken', 'bad', 'flood', 'replaced'] as const;

const opaque = z.string().min(1).max(1000);
const version = { v: z.literal(PROTOCOL), rules: z.string().min(1).max(200) };
const key = z.string().regex(/^[0-9a-f]{32}$/);
const step = z.int().min(1).max(2 ** 31);
const hash = z.string().regex(/^[0-9a-f]{64}$/);
/** Los botones, empaquetados por el teléfono en 20 bits. */
const press = z.int().min(0).max(2 ** 20 - 1);
const seat = z.int().min(0).max(SEATS - 1);

const ClientMessageSchema = z.discriminatedUnion('t', [
  z.strictObject({ t: z.literal('create'), ...version, table: opaque, card: opaque }),
  z.strictObject({ t: z.literal('join'), ...version, card: opaque }),
  z.strictObject({ t: z.literal('back'), ...version, key }),
  z.strictObject({ t: z.literal('card'), card: opaque, ready: z.boolean() }),
  z.strictObject({ t: z.literal('table'), table: opaque }),
  z.strictObject({ t: z.literal('start') }),
  z.strictObject({ t: z.literal('in'), f: press, h: press }),
  z.strictObject({ t: z.literal('retire') }),
  z.strictObject({ t: z.literal('bye') }),
  z.strictObject({ t: z.literal('hash'), n: step, hash }),
  z.strictObject({ t: z.literal('copy'), n: step, hash, state: z.string().min(1) }),
]);

const moves = { f: z.array(press.nullable()).min(1).max(SEATS), o: z.array(z.tuple([seat, z.enum(ORDERS)])).min(1).optional() };
const cards = z.array(opaque).min(1).max(SEATS);

export const ServerMessageSchema = z.discriminatedUnion('t', [
  z.strictObject({
    t: z.literal('room'), code: z.string().length(5), key, seat, host: seat, table: opaque,
    seats: z.array(z.strictObject({ card: opaque, ready: z.boolean(), here: z.boolean() }).nullable()).length(SEATS),
  }),
  z.strictObject({ t: z.literal('start'), seed: z.int().min(1).max(4294967295), table: opaque, cards, seat }),
  z.strictObject({ t: z.literal('s'), n: step, ...moves }),
  z.strictObject({
    t: z.literal('state'), seed: z.int().min(1).max(4294967295), table: opaque, cards, seat, key,
    copy: z.strictObject({ n: step, hash, state: z.string().min(1) }).nullable(),
    /** Los pasos que siguen a la copia, o todos si no la hay. */
    log: z.array(z.strictObject(moves)),
  }),
  z.strictObject({ t: z.literal('ask') }),
  z.strictObject({ t: z.literal('error'), code: z.enum(ERRORS) }),
]);

export type Order = (typeof ORDERS)[number];
export type ErrorCode = (typeof ERRORS)[number];
export type ClientMessage = z.infer<typeof ClientMessageSchema>;
export type ServerMessage = z.infer<typeof ServerMessageSchema>;
/** Lo que hace cada uno en un paso. */
export type Moves = Pick<Extract<ServerMessage, { t: 's' }>, 'f' | 'o'>;

const HELLO: unknown[] = ['create', 'join', 'back'];

/** null si no se entiende; `other`, si saluda con otra versión del protocolo. */
export function parseClient(text: string): ClientMessage | { t: 'other' } | null {
  if (text.length > LIMITS.copy) return null;
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > LIMITS.copy) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const { t, v } = value as { t?: unknown; v?: unknown };
  if (t !== 'copy' && bytes > LIMITS.message) return null;
  if (HELLO.includes(t) && Number.isInteger(v) && v !== PROTOCOL) return { t: 'other' };
  return ClientMessageSchema.safeParse(value).data ?? null;
}
