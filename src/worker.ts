import type { DurableObjectNamespace, Request as CloudRequest, Response as CloudResponse, WebSocket as CloudSocket } from '@cloudflare/workers-types';
import { newCode } from './code.ts';
import { CROWD, Room, STEP_MS, type Conn } from './room.ts';
import { refusal, roomPath } from './route.ts';

declare const WebSocketPair: new () => { 0: CloudSocket; 1: CloudSocket };
declare const Request: new (url: string, from: CloudRequest) => CloudRequest;
declare const Response: new (body: string | null, init: { status: number; webSocket?: CloudSocket }) => CloudResponse;

const random = (bytes: number) => crypto.getRandomValues(new Uint8Array(bytes));
const CODES = 5;

/**
 * Una sala por código. Vive solo en memoria: por eso acepta las conexiones con `accept` y no con las que se duermen.
 * Si Cloudflare reinicia el objeto, la sala se pierde y los teléfonos liquidan la partida.
 */
export class RoomObject {
  private room: Room | null = null;
  private readonly sockets = new Set<CloudSocket>();
  private clock: ReturnType<typeof setTimeout> | undefined;

  async fetch(request: CloudRequest): Promise<CloudResponse> {
    const [, purpose, code] = new URL(request.url).pathname.split('/');
    if (purpose === 'create') {
      if (this.room) return new Response(null, { status: 409 });
      this.room = new Room(code!, random);
      this.beat();
    }
    const { 0: client, 1: socket } = new WebSocketPair();
    socket.accept();
    if (this.room && this.sockets.size < CROWD) this.enter(socket);
    else {
      socket.send(refusal(this.room ? 'full' : 'missing'));
      socket.close();
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Se rearma cada vez: un temporizador antiguo deja de mantener vivo el objeto, y la sala debe esperar dos minutos a quien vuelva. */
  private beat(): void {
    this.clock = setTimeout(() => {
      this.guarded((room) => room.pulse(Date.now()));
      if (this.room) this.beat();
    }, STEP_MS / 2);
  }

  private enter(socket: CloudSocket): void {
    this.sockets.add(socket);
    const conn: Conn = {
      send: (text) => {
        try {
          socket.send(text);
        } catch {
          // Ya se ha cortado: enseguida llega su `close`.
        }
      },
      // Deja de contar ya, aunque el otro lado no conteste.
      close: () => {
        this.sockets.delete(socket);
        socket.close();
      },
    };
    this.guarded((room) => room.open(conn, Date.now()));
    socket.addEventListener('message', ({ data }) => this.guarded((room) => room.receive(conn, typeof data === 'string' ? data : '', Date.now())));
    socket.addEventListener('close', () => {
      this.sockets.delete(socket);
      this.guarded((room) => room.drop(conn, Date.now()));
    });
  }

  /** Un fallo cierra la sala. */
  private guarded(act: (room: Room) => void): void {
    const { room } = this;
    if (!room) return;
    try {
      act(room);
    } catch (error) {
      console.error('Sala rota:', error);
      room.closed = true;
      for (const socket of this.sockets) socket.close();
    }
    if (!room.closed) return;
    clearTimeout(this.clock);
    this.room = null;
  }
}

export default {
  async fetch(request: CloudRequest, { ROOMS }: { ROOMS: DurableObjectNamespace }): Promise<CloudResponse> {
    const { pathname } = new URL(request.url);
    if (pathname === '/health') return new Response('ok', { status: 200 });
    const path = roomPath(pathname);
    if (path === null) return new Response('no', { status: 404 });
    if (request.headers.get('upgrade') !== 'websocket') return new Response('no', { status: 426 });
    const go = (purpose: 'create' | 'join', code: string) => ROOMS.get(ROOMS.idFromName(code)).fetch(new Request(`https://room/${purpose}/${code}`, request) as never) as unknown as Promise<CloudResponse>;
    if (path) return go('join', path);
    for (let i = 0; i < CODES; i++) {
      const response = await go('create', newCode(random));
      if (response.status !== 409) return response;
    }
    return new Response('no', { status: 503 });
  },
};
