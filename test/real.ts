import { expect } from 'vitest';
import { WebSocket } from 'ws';
import { ServerMessageSchema, type ClientMessage, type ServerMessage } from '../src/protocol.ts';

type Of<T extends ServerMessage['t']> = Extract<ServerMessage, { t: T }>;

/** Un teléfono con conexión de verdad. */
export async function connect(url: string, hello: ClientMessage) {
  const socket = new WebSocket(url);
  const got: ServerMessage[] = [];
  let wake = () => {};
  socket.on('message', (data) => {
    got.push(ServerMessageSchema.parse(JSON.parse(String(data))));
    wake();
  });
  const closed = new Promise<void>((resolve) => socket.on('close', () => resolve()));
  await new Promise((resolve, reject) => socket.on('open', resolve).on('error', reject));
  const say = (message: ClientMessage) => socket.send(JSON.stringify(message));
  /** El primero que cumpla, llegado ya o por llegar; quita los de antes. */
  const until = async <T extends ServerMessage['t']>(t: T, wanted: (message: Of<T>) => boolean): Promise<Of<T>> => {
    for (;;) {
      while (got.length > 0) {
        const message = got.shift()!;
        if (message.t === t && wanted(message as Of<T>)) return message as Of<T>;
      }
      await new Promise<void>((resolve) => (wake = resolve));
    }
  };
  say(hello);
  return { socket, got, say, until, closed, next: <T extends ServerMessage['t']>(t: T) => until(t, () => true) };
}

/** Crear, entrar, empezar, jugar un segundo, perder la conexión y volver. */
export async function shortGame(url: string): Promise<void> {
  const a = await connect(`${url}/v1/room`, { t: 'create', v: 1, rules: 'r', table: 'verdant', card: 'a' });
  const { code } = await a.next('room');
  const b = await connect(`${url}/v1/room/${code.toLowerCase()}`, { t: 'join', v: 1, rules: 'r', card: 'b' });
  const { key } = await b.next('room');
  a.say({ t: 'card', card: 'a', ready: true });
  b.say({ t: 'card', card: 'b', ready: true });
  await a.until('room', ({ seats }) => seats[0]!.ready && seats[1]?.ready === true);
  a.say({ t: 'start' });
  expect((await b.next('start')).cards).toEqual(['a', 'b']);
  a.say({ t: 'in', f: 7, h: 3 });
  const { n: from } = await a.until('s', ({ f }) => f[0] === 7);
  await new Promise((resolve) => setTimeout(resolve, 1000));
  const steps = a.got.filter(({ t }) => t === 's');
  expect(steps.length).toBeGreaterThanOrEqual(27);
  expect(steps.length).toBeLessThanOrEqual(33);
  b.socket.terminate();
  const again = await connect(`${url}/v1/room/${code}`, { t: 'back', v: 1, rules: 'r', key });
  const { log, seat } = await again.next('state');
  expect(seat).toBe(1);
  expect(log.length).toBeGreaterThanOrEqual(from + 27);
  expect((await again.next('s')).n).toBe(log.length + 1);
  for (const phone of [a, again]) {
    phone.say({ t: 'bye' });
    await phone.closed;
  }
}
