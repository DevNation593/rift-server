import { randomBytes } from 'node:crypto';
import { createServer, STATUS_CODES } from 'node:http';
import { networkInterfaces } from 'node:os';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import { newCode } from './code.ts';
import { LIMITS } from './protocol.ts';
import { CROWD, Room, STEP_MS, type Conn } from './room.ts';
import { roomPath, refusal } from './route.ts';

/** Bytes sin entregar a partir de los cuales se da por perdida una conexión. */
const CLOGGED = 1_000_000;

/** Lo que se espera a que el otro lado se despida. */
const GRACE_MS = 2000;

interface Hall {
  room: Room;
  sockets: Set<WebSocket>;
}

/** Salas en la memoria de este proceso, para jugar por la wifi de casa y para las pruebas. */
export async function startServer({ port, host, rooms: max = 200 }: { port: number; host?: string; rooms?: number }): Promise<{ port: number; close(): Promise<void> }> {
  const halls = new Map<string, Hall>();
  const now = () => performance.now();

  /** Un fallo en una sala la cierra a ella, no al servidor. */
  const guarded = (code: string, hall: Hall, act: () => void) => {
    try {
      act();
    } catch (error) {
      console.error(`Sala ${code}:`, error);
      hall.room.closed = true;
      for (const socket of hall.sockets) socket.terminate();
    }
    if (hall.room.closed && halls.get(code) === hall) halls.delete(code);
  };

  const http = createServer((request, response) => {
    const ok = request.url === '/health';
    response.writeHead(ok ? 200 : 404, { 'content-type': 'text/plain' }).end(ok ? 'ok' : 'no');
  });
  const upgrader = new WebSocketServer({ noServer: true, maxPayload: LIMITS.copy });
  http.on('upgrade', (request, duplex, head) => {
    // Sin quien lo escuche, una conexión cortada aquí tiraría el proceso.
    duplex.on('error', () => duplex.destroy());
    const path = roomPath(request.url ?? '');
    if (path === null) {
      duplex.end(`HTTP/1.1 404 ${STATUS_CODES[404]}\r\nConnection: close\r\n\r\n`);
      return;
    }
    upgrader.handleUpgrade(request, duplex, head, (socket) => {
      // Sin quien lo escuche, un mensaje enorme tiraría el proceso.
      socket.on('error', () => socket.terminate());
      enter(socket, path);
    });
  });

  function enter(socket: WebSocket, asked: string): void {
    const turnAway = (code: 'missing' | 'full') => {
      socket.send(refusal(code));
      socket.close();
    };
    let code = asked;
    if (!code) {
      if (halls.size >= max) return turnAway('full');
      do code = newCode(randomBytes);
      while (halls.has(code));
      halls.set(code, { room: new Room(code, randomBytes), sockets: new Set() });
    }
    const hall = halls.get(code);
    if (!hall) return turnAway('missing');
    if (hall.sockets.size >= CROWD) return turnAway('full');
    hall.sockets.add(socket);
    const conn: Conn = {
      send: (text) => (socket.bufferedAmount > CLOGGED ? socket.terminate() : socket.send(text)),
      // Deja de contar ya, aunque el otro lado no conteste.
      close: () => {
        hall.sockets.delete(socket);
        socket.close();
        setTimeout(() => socket.terminate(), GRACE_MS).unref();
      },
    };
    const { room } = hall;
    guarded(code, hall, () => room.open(conn, now()));
    socket.on('message', (data, binary) => guarded(code, hall, () => room.receive(conn, binary ? '' : String(data), now())));
    socket.on('close', () => {
      hall.sockets.delete(socket);
      guarded(code, hall, () => room.drop(conn, now()));
    });
  }

  const clock = setInterval(() => {
    for (const [code, hall] of halls) guarded(code, hall, () => hall.room.pulse(now()));
  }, STEP_MS / 2);

  await new Promise<void>((resolve, reject) => http.once('error', reject).listen(port, host, resolve));
  return {
    port: (http.address() as AddressInfo).port,
    close: () => {
      clearInterval(clock);
      for (const socket of upgrader.clients) socket.terminate();
      return new Promise((resolve) => http.close(() => resolve()));
    },
  };
}

if (import.meta.main) {
  const { port } = await startServer({ port: Number(process.env.PORT ?? 8787) });
  const addresses = Object.values(networkInterfaces()).flat().filter((net) => net?.family === 'IPv4' && !net.internal);
  console.log([`ws://localhost:${port}`, ...addresses.map((net) => `ws://${net!.address}:${port}`)].join('\n'));
}
