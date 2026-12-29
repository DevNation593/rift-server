import { Room, type Conn } from '../src/room.ts';
import { ServerMessageSchema, type ClientMessage, type ServerMessage } from '../src/protocol.ts';

export type Of<T extends ServerMessage['t']> = Extract<ServerMessage, { t: T }>;
export const RULES = 'g1/w1/c1';

/** Un teléfono de mentira: apunta lo que recibe. */
export class Phone implements Conn {
  readonly got: ServerMessage[] = [];
  closed = false;
  key = '';
  readonly table: Table;
  constructor(table: Table) {
    this.table = table;
    table.room.open(this, table.now);
  }
  send(text: string): void {
    if (this.closed) throw new Error('Cerrada');
    // Todo lo que envía el servidor cumple el protocolo.
    const message = ServerMessageSchema.parse(JSON.parse(text));
    if ('key' in message) this.key = message.key;
    this.got.push(message);
  }
  close(): void {
    this.closed = true;
  }
  say(message: ClientMessage): this {
    return this.raw(JSON.stringify(message));
  }
  raw(text: string): this {
    this.table.room.receive(this, text, this.table.now);
    return this;
  }
  /** Se corta la conexión. */
  cut(): void {
    this.closed = true;
    this.table.room.drop(this, this.table.now);
  }
  all<T extends ServerMessage['t']>(t: T): Of<T>[] {
    return this.got.filter((message): message is Of<T> => message.t === t);
  }
  last<T extends ServerMessage['t']>(t: T): Of<T> | undefined {
    return this.all(t).at(-1);
  }
  get error(): string | undefined {
    return this.last('error')?.code;
  }
  press(f: number, h = f): this {
    return this.say({ t: 'in', f, h });
  }
}

export class Table {
  now = 1000;
  private seed = 1;
  readonly room = new Room('K7M4Q', (bytes) => Uint8Array.from({ length: bytes }, () => (this.seed = (this.seed * 16807) % 2147483647) & 255));

  phone(): Phone {
    return new Phone(this);
  }
  join(card = 'x'): Phone {
    return this.phone().say({ t: 'join', v: 1, rules: RULES, card });
  }
  back(key: string): Phone {
    return this.phone().say({ t: 'back', v: 1, rules: RULES, key });
  }
  /** Pasa el tiempo; `alive` dan señales cada 100 ms. */
  pass(ms: number, alive: readonly Phone[] = []): void {
    const until = this.now + ms;
    while (this.now < until) {
      this.now = Math.min(until, this.now + 20);
      if (this.now % 100 === 0) for (const phone of alive) if (!phone.closed) phone.press(0);
      this.room.pulse(this.now);
    }
  }
}

/** Una sala con esos jugadores, que mandan su número como ficha. */
export function gather(count: number): { table: Table; phones: Phone[] } {
  const table = new Table();
  const phones = [table.phone().say({ t: 'create', v: 1, rules: RULES, table: 'verdant', card: '0' })];
  for (let i = 1; i < count; i++) phones.push(table.join(String(i)));
  return { table, phones };
}

export function play(count: number): { table: Table; phones: Phone[] } {
  const made = gather(count);
  made.phones.forEach((phone, i) => phone.say({ t: 'card', card: String(i), ready: true }));
  made.phones[0]!.say({ t: 'start' });
  return made;
}
