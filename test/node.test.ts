import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { startServer } from '../src/node.ts';
import type { ClientMessage } from '../src/protocol.ts';
import { shortGame, connect } from './real.ts';

let server: Awaited<ReturnType<typeof startServer>>;
const start = async (options = {}) => {
  server = await startServer({ port: 0, host: '127.0.0.1', ...options });
  return `ws://127.0.0.1:${server.port}`;
};
afterEach(() => server.close());

const create: ClientMessage = { t: 'create', v: 1, rules: 'r', table: 'verdant', card: 'a' };

describe('servidor en el ordenador', () => {
  it('una partida corta', async () => {
    await shortGame(await start());
  });

  it('lo enorme cierra esa conexión y la sala sigue', async () => {
    const url = await start();
    const a = await connect(`${url}/v1/room`, create);
    const { code } = await a.next('room');
    const b = await connect(`${url}/v1/room/${code}`, { t: 'join', v: 1, rules: 'r', card: 'b' });
    await b.next('room');
    b.socket.send('x'.repeat(100_000));
    await b.closed;
    const room = await a.until('room', ({ seats }) => seats[1]?.here === false);
    expect(room.seats[0]!.here).toBe(true);
  });

  it('binario, direcciones raras y códigos que no existen', async () => {
    const url = await start();
    const a = await connect(`${url}/v1/room`, create);
    a.socket.send(Buffer.from([1, 2, 3]));
    expect((await a.next('error')).code).toBe('bad');
    const none = await connect(`${url}/v1/room/AAAAA`, { t: 'join', v: 1, rules: 'r', card: 'b' });
    expect((await none.next('error')).code).toBe('missing');
    for (const path of ['/', '/v1/room/AAAA', '/v1/room/AAAAA/x', '/v2/room', '/v1/room/%']) {
      await expect(new Promise((resolve, reject) => new WebSocket(url + path).on('open', resolve).on('error', reject))).rejects.toThrow(/404/);
    }
    const health = await fetch(`${url.replace('ws', 'http')}/health`);
    expect([health.status, await health.text()]).toEqual([200, 'ok']);
    expect((await fetch(url.replace('ws', 'http'))).status).toBe(404);
  });

  it('no pasa de su número de salas, y las cerradas dejan sitio', async () => {
    const url = await start({ rooms: 2 });
    const rooms = [await connect(`${url}/v1/room`, create), await connect(`${url}/v1/room`, create)];
    for (const room of rooms) await room.next('room');
    const third = await connect(`${url}/v1/room`, create);
    expect((await third.next('error')).code).toBe('full');
    rooms[0]!.say({ t: 'bye' });
    await rooms[0]!.closed;
    const again = await connect(`${url}/v1/room`, create);
    expect((await again.next('room')).seat).toBe(0);
  });

});
