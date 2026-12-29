import { newKey, newSeed, type Random } from './code.ts';
import { SEATS, parseClient, type ClientMessage, type ErrorCode, type Moves, type Order, type ServerMessage } from './protocol.ts';

export const STEP_MS = 1000 / 30;
/** Conexiones a la vez en una sala, contando las que aún no se han presentado. Lo aplica cada arranque. */
export const CROWD = 12;
/** Pasos que se recuperan de golpe tras un parón. */
const CATCH_UP = 5;
/** Mensajes por segundo, y cuántos seguidos. */
const RATE = 60;
const BURST = 120;
/** Para presentarse. */
const HELLO_MS = 5000;
/** Botones que esperan turno. */
const QUEUE = 4;
/** Callado: se queda quieto; se va de la pelea; pierde el sitio. Antes de empezar se espera más, porque se sale a compartir el código. */
const STILL_MS = 500;
const AWAY_MS = 3000;
const LOBBY_AWAY_MS = 10_000;
const LEAVE_MS = 120_000;
/** Si uno se va, quien ya llevaba esto callado se va en el mismo paso: suele ser la misma red. */
const TOGETHER_MS = 1000;
const CHECK_STEPS = 150;
const COPY_STEPS = 600;
/** Lo que se espera una huella o una copia. */
const ANSWER_MS = 2000;
/** Sin copia buena durante tantos pasos, se pide. */
const LOG_STEPS = 3000;

/** Una conexión, sea cual sea el arranque. Tras `close` no se le envía nada. */
export interface Conn {
  send(text: string): void;
  close(): void;
}

interface Seat {
  key: string;
  card: string;
  ready: boolean;
  conn: Conn | null;
  /** Última vez que dio señales. */
  heardAt: number;
  /** Lo último que se contó a los demás antes de empezar. */
  here: boolean;
  queue: { f: number; h: number }[];
  hold: number | null;
  away: boolean;
  out: boolean;
  /** Va distinto y espera una copia. */
  fixing: boolean;
  /** Paso en que recibió la partida entera: sus huellas de antes no cuentan. */
  since: number;
}

interface Guest {
  seat: Seat | null;
  openedAt: number;
  tokens: number;
  countedAt: number;
}

interface Copy {
  n: number;
  hash: string;
  state: string;
}

type Hello = Extract<ClientMessage, { rules: string }>;

/** Una sala. No sabe la hora ni dónde se ejecuta: se la llama con cada mensaje y con cada pulso. */
export class Room {
  closed = false;
  private phase: 'empty' | 'lobby' | 'playing' = 'empty';
  private readonly code: string;
  private readonly random: Random;
  private readonly guests = new Map<Conn, Guest>();
  /** Antes de empezar, con huecos; después, sin ellos y para siempre. */
  private seats: (Seat | null)[] = Array.from({ length: SEATS }, () => null);
  private host = 0;
  private rules = '';
  private table = '';
  private seed = 0;

  private n = 0;
  private nextAt = 0;
  /** Nadie conectado: no se cuentan pasos. */
  private idle = false;
  private orders: [number, Order][] = [];
  private good: Copy | null = null;
  /** Los pasos que siguen a la copia buena. */
  private log: Moves[] = [];
  private readonly checks = new Map<number, { at: number; votes: Map<number, string> }>();
  private offer: Copy | null = null;
  private wanted = false;
  private asked: { seat: number; at: number } | null = null;

  constructor(code: string, random: Random) {
    this.code = code;
    this.random = random;
  }

  open(conn: Conn, now: number): void {
    this.guests.set(conn, { seat: null, openedAt: now, tokens: BURST, countedAt: now });
  }

  receive(conn: Conn, text: string, now: number): void {
    const guest = this.guests.get(conn);
    if (!guest) return;
    guest.tokens = Math.min(BURST, guest.tokens + ((now - guest.countedAt) * RATE) / 1000) - 1;
    guest.countedAt = now;
    if (guest.tokens < 0) return this.refuse(conn, 'flood', now);
    const message = parseClient(text);
    if (!message) return this.refuse(conn, 'bad', now);
    if (message.t === 'other') return this.refuse(conn, 'protocol', now);
    if ('rules' in message) return guest.seat ? this.refuse(conn, 'bad', now) : this.greet(conn, guest, message, now);
    if (!guest.seat) return this.refuse(conn, 'bad', now);
    guest.seat.heardAt = now;
    if (this.phase === 'lobby') this.prepare(guest.seat, message, now);
    else this.act(guest.seat, message, now);
  }

  /** Se perdió la conexión. */
  drop(conn: Conn, now: number): void {
    const guest = this.guests.get(conn);
    if (!guest) return;
    this.guests.delete(conn);
    if (guest.seat) {
      guest.seat.conn = null;
      if (this.phase === 'lobby') this.announce(now);
      else this.rest(now);
    }
    this.settle();
  }

  /** Lo llama el arranque unas 30 veces por segundo. */
  pulse(now: number): void {
    for (const [conn, { seat, openedAt }] of this.guests) if (!seat && now - openedAt >= HELLO_MS) this.hangUp(conn);
    if (this.phase === 'lobby') this.waitForAll(now);
    else if (this.phase === 'playing') this.run(now);
    this.settle();
  }

  // ---- Entrar

  private greet(conn: Conn, guest: Guest, message: Hello, now: number): void {
    if (message.t === 'create') {
      if (this.phase !== 'empty') return this.refuse(conn, 'taken', now);
      Object.assign(this, { phase: 'lobby', rules: message.rules, table: message.table });
      return this.sit(conn, guest, 0, message.card, now);
    }
    if (this.phase === 'empty') return this.refuse(conn, 'missing', now);
    if (message.rules !== this.rules) return this.refuse(conn, 'version', now);
    if (message.t === 'join') {
      if (this.phase === 'playing') return this.refuse(conn, 'started', now);
      const free = this.seats.indexOf(null);
      return free === -1 ? this.refuse(conn, 'full', now) : this.sit(conn, guest, free, message.card, now);
    }
    const seat = this.seats.find((other) => other?.key === message.key && !other.out);
    if (!seat) return this.refuse(conn, 'missing', now);
    const old = seat.conn;
    Object.assign(seat, { conn, heardAt: now });
    guest.seat = seat;
    if (old) {
      this.tell(old, { t: 'error', code: 'replaced' });
      this.hangUp(old);
    }
    if (this.phase === 'lobby') return this.announce(now);
    this.sendState(seat);
    if (!this.idle) return;
    this.idle = false;
    this.nextAt = now + STEP_MS;
  }

  private sit(conn: Conn, guest: Guest, index: number, card: string, now: number): void {
    guest.seat = {
      key: newKey(this.random), card, ready: false, conn, heardAt: now, here: true,
      queue: [], hold: null, away: false, out: false, fixing: false, since: 0,
    };
    this.seats[index] = guest.seat;
    this.announce(now);
  }

  // ---- Antes de empezar

  private prepare(seat: Seat, message: ClientMessage, now: number): void {
    const hosting = this.seats[this.host] === seat;
    if (message.t === 'bye') return this.vacate(seat, now);
    if (message.t === 'card') Object.assign(seat, { card: message.card, ready: message.ready });
    else if (message.t === 'table' && hosting) this.table = message.table;
    else if (message.t === 'start' && hosting && this.start(now)) return;
    else if (seat.here) return;
    this.announce(now);
  }

  private vacate(seat: Seat, now: number): void {
    this.seats[this.seats.indexOf(seat)] = null;
    if (seat.conn) this.hangUp(seat.conn);
    if (!this.seats[this.host]) this.host = Math.max(0, this.seats.findIndex((other) => other !== null));
    this.announce(now);
    this.settle();
  }

  private waitForAll(now: number): void {
    for (const seat of this.seats) if (seat && now - seat.heardAt >= LEAVE_MS) this.vacate(seat, now);
    if (this.seats.some((seat) => seat && seat.here !== isHere(seat, now))) this.announce(now);
  }

  private announce(now: number): void {
    for (const seat of this.seats) if (seat) seat.here = isHere(seat, now);
    const seats = this.seats.map((seat) => seat && { card: seat.card, ready: seat.ready, here: seat.here });
    this.seats.forEach((seat, i) => {
      if (seat?.conn) this.tell(seat.conn, { t: 'room', code: this.code, key: seat.key, seat: i, host: this.host, table: this.table, seats });
    });
  }

  private start(now: number): boolean {
    const players = this.seats.filter((seat) => seat !== null);
    if (players.length < 2 || !players.every((seat) => seat.ready && isHere(seat, now))) return false;
    Object.assign(this, { phase: 'playing', seats: players, seed: newSeed(this.random), nextAt: now + STEP_MS });
    players.forEach((player, seat) => {
      player.heardAt = now;
      this.tell(player.conn!, { t: 'start', seed: this.seed, table: this.table, cards: players.map(({ card }) => card), seat });
    });
    return true;
  }

  // ---- La partida

  private get players(): Seat[] {
    return this.seats as Seat[];
  }

  private act(seat: Seat, message: ClientMessage, now: number): void {
    const index = this.players.indexOf(seat);
    if (message.t === 'in') {
      seat.queue.push({ f: message.f, h: message.h });
      if (seat.queue.length > QUEUE) seat.queue.shift();
    } else if (message.t === 'retire') {
      if (!this.orders.some(([who, type]) => who === index && type === 'retire')) this.orders.push([index, 'retire']);
    } else if (message.t === 'bye') {
      this.dismiss(index);
      this.rest(now);
      this.settle();
    } else if (message.t === 'hash') {
      this.checks.get(message.n)?.votes.set(index, message.hash);
      this.compare(now);
    } else if (message.t === 'copy') this.receiveCopy(index, message, now);
  }

  /** Se va del todo. */
  private dismiss(index: number): void {
    const seat = this.players[index]!;
    seat.out = true;
    this.orders.push([index, 'leave']);
    if (seat.conn) this.hangUp(seat.conn);
    seat.conn = null;
  }

  /** Si no queda nadie conectado, un último paso los marca ausentes y se deja de contar. */
  private rest(now: number): void {
    if (this.idle || this.players.some(({ conn }) => conn)) return;
    this.step(now, true);
    this.idle = true;
    this.asked = null;
  }

  private run(now: number): void {
    if (this.idle) {
      if (this.players.every(({ out, heardAt }) => out || now - heardAt >= LEAVE_MS)) this.closed = true;
      return;
    }
    for (let i = 0; i < CATCH_UP && this.nextAt <= now && !this.idle; i++) {
      this.step(now, false);
      this.nextAt += STEP_MS;
    }
    if (this.nextAt <= now) this.nextAt = now + STEP_MS;
    this.compare(now);
    if (this.n - (this.good?.n ?? 0) > LOG_STEPS) this.wanted = true;
    if (this.wanted && (!this.asked || now - this.asked.at >= ANSWER_MS)) this.ask(now);
  }

  private step(now: number, everyone: boolean): void {
    this.n++;
    const orders = this.orders.splice(0);
    const quiet = (seat: Seat, ms: number) => !seat.out && !seat.away && now - seat.heardAt >= ms;
    if (everyone || this.players.some((seat) => quiet(seat, AWAY_MS))) {
      this.players.forEach((seat, i) => {
        if (!quiet(seat, everyone ? 0 : TOGETHER_MS)) return;
        Object.assign(seat, { away: true, queue: [], hold: null });
        orders.push([i, 'away']);
      });
    } else {
      // Nunca en el mismo paso en que otros se van: las reglas los aplican en orden.
      this.players.forEach((seat, i) => {
        if (seat.out || !seat.away || !seat.conn || now - seat.heardAt >= TOGETHER_MS) return;
        seat.away = false;
        orders.push([i, 'back']);
      });
    }
    this.players.forEach((seat, i) => {
      if (seat.out || !seat.away || now - seat.heardAt < LEAVE_MS) return;
      this.dismiss(i);
      orders.push(...this.orders.splice(0));
    });
    const f = this.players.map((seat) => {
      if (seat.out || seat.away) return null;
      const press = seat.queue.shift();
      if (press) seat.hold = press.h;
      else if (now - seat.heardAt >= STILL_MS) return null;
      return press ? press.f : seat.hold;
    });
    const moves: Moves = { f, ...(orders.length > 0 && { o: orders }) };
    this.log.push(moves);
    for (const { conn } of this.players) if (conn) this.tell(conn, { t: 's', n: this.n, ...moves });
    if (this.n % CHECK_STEPS === 0) this.checks.set(this.n, { at: now, votes: new Map() });
  }

  // ---- Comparar y copiar

  /** Quien puede votar y enviar copias. */
  private trusted(index: number): boolean {
    const { conn, out, away, fixing } = this.players[index]!;
    return conn !== null && !out && !away && !fixing;
  }

  private compare(now: number): void {
    for (const [n, { at, votes }] of this.checks) {
      const voters = this.players.flatMap((seat, i) => (this.trusted(i) && seat.since < n ? [i] : []));
      if (voters.some((i) => !votes.has(i)) && now - at < ANSWER_MS) continue;
      this.checks.delete(n);
      this.judge(n, new Map(voters.flatMap((i) => (votes.has(i) ? [[i, votes.get(i)!]] : []))), now);
    }
  }

  private judge(n: number, votes: Map<number, string>, now: number): void {
    const groups = new Map<string, number[]>();
    for (const [i, hash] of votes) groups.set(hash, [...(groups.get(hash) ?? []), i]);
    // Van por orden de asiento: en empate queda el del más bajo.
    const [truth] = [...groups].sort(([, a], [, b]) => b.length - a.length || a[0]! - b[0]!);
    const offer = this.offer?.n === n ? this.offer : null;
    if (n % COPY_STEPS === 0) {
      if (offer && offer.hash === truth?.[0]) this.keep(offer);
      else this.wanted = true;
    }
    for (const [i, hash] of votes) {
      if (hash === truth![0]) continue;
      this.players[i]!.fixing = true;
      this.wanted = true;
      if (this.asked?.seat === i) this.asked = null;
    }
    if (this.wanted && !this.asked) this.ask(now, truth?.[1][0]);
  }

  private ask(now: number, first?: number): void {
    const from = first ?? (this.asked ? this.asked.seat + 1 : 0);
    const count = this.players.length;
    const next = this.players.map((_, i) => (from + i) % count).find((i) => this.trusted(i));
    if (next === undefined) return;
    this.asked = { seat: next, at: now };
    this.tell(this.players[next]!.conn!, { t: 'ask' });
  }

  private receiveCopy(index: number, { n, hash, state }: Copy, now: number): void {
    if (n > this.n || n <= (this.good?.n ?? 0) || !this.trusted(index)) return;
    const copy = { n, hash, state };
    if (this.asked?.seat === index) this.keep(copy);
    else if (n % COPY_STEPS === 0) this.offer = copy;
    this.compare(now);
  }

  private keep(copy: Copy): void {
    this.log.splice(0, copy.n - (this.good?.n ?? 0));
    Object.assign(this, { good: copy, offer: null, wanted: false, asked: null });
    for (const seat of this.players) if (seat.fixing && seat.conn) this.sendState(seat);
  }

  private sendState(seat: Seat): void {
    Object.assign(seat, { fixing: false, since: this.n });
    this.tell(seat.conn!, {
      t: 'state', seed: this.seed, table: this.table, cards: this.players.map(({ card }) => card), seat: this.players.indexOf(seat), key: seat.key,
      copy: this.good, log: this.log,
    });
  }

  // ---- Conexiones

  private tell(conn: Conn, message: ServerMessage): void {
    conn.send(JSON.stringify(message));
  }

  private refuse(conn: Conn, code: ErrorCode, now: number): void {
    this.tell(conn, { t: 'error', code });
    conn.close();
    this.drop(conn, now);
  }

  /** Cierra sin contarlo como desconexión. */
  private hangUp(conn: Conn): void {
    this.guests.delete(conn);
    conn.close();
  }

  private settle(): void {
    if (this.guests.size > 0) return;
    if (this.phase === 'empty' || this.seats.every((seat) => !seat || seat.out)) this.closed = true;
  }
}

const isHere = ({ conn, heardAt }: Seat, now: number): boolean => conn !== null && now - heardAt < LOBBY_AWAY_MS;
