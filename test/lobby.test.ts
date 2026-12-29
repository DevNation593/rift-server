import { describe, expect, it } from 'vitest';
import { RULES, Table, gather, play } from './support.ts';

const hello = { v: 1 as const, rules: RULES };

describe('entrar', () => {
  it('quien crea manda, y todos ven a todos sin ver claves ajenas', () => {
    const { phones } = gather(4);
    for (const [seat, phone] of phones.entries()) {
      expect(phone.last('room')).toMatchObject({ code: 'K7M4Q', seat, host: 0, table: 'verdant', key: phone.key });
      expect(phone.last('room')!.seats).toEqual(['0', '1', '2', '3'].map((card) => ({ card, ready: false, here: true })));
    }
    expect(new Set(phones.map(({ key }) => key)).size).toBe(4);
    for (const phone of phones) {
      const seen = JSON.stringify(phone.got);
      for (const other of phones) if (other !== phone) expect(seen).not.toContain(other.key);
    }
  });

  it('a quien no puede entrar se le dice por qué y se le cierra', () => {
    const { table, phones } = gather(4);
    const refused = (phone: { error: string | undefined; closed: boolean }) => (phone.closed ? phone.error : null);
    expect(refused(table.join())).toBe('full');
    expect(refused(table.phone().say({ t: 'join', ...hello, rules: 'otras', card: 'x' }))).toBe('version');
    expect(refused(table.phone().raw('{"t":"join","v":2}'))).toBe('protocol');
    expect(refused(table.phone().say({ t: 'create', ...hello, table: 't', card: 'x' }))).toBe('taken');
    expect(refused(table.back('f'.repeat(32)))).toBe('missing');
    expect(refused(new Table().join())).toBe('missing');
    expect(refused(play(2).table.join())).toBe('started');
    expect(phones.every(({ closed }) => !closed)).toBe(true);
  });

  it('un mensaje malo cierra solo esa conexión', () => {
    const { table, phones } = gather(2);
    phones[1]!.raw('basura');
    expect([phones[1]!.error, phones[1]!.closed, phones[0]!.closed]).toEqual(['bad', true, false]);
    expect(phones[0]!.last('room')!.seats[1]).toMatchObject({ here: false });
    // Antes de presentarse no se puede pedir nada, ni presentarse dos veces.
    expect(table.phone().say({ t: 'start' }).error).toBe('bad');
    expect(phones[0]!.say({ t: 'join', ...hello, card: 'x' }).error).toBe('bad');
  });

  it('demasiados mensajes seguidos, o ninguno', () => {
    const { table, phones } = gather(2);
    for (let i = 0; i < 200 && !phones[1]!.closed; i++) phones[1]!.press(0);
    expect(phones[1]!.error).toBe('flood');
    expect(phones[1]!.closed).toBe(true);
    // A 60 por segundo no pasa nada.
    for (let i = 0; i < 600; i++) {
      table.now += 17;
      phones[0]!.press(0);
    }
    expect(phones[0]!.closed).toBe(false);
    const mute = table.phone();
    table.pass(4900, [phones[0]!]);
    expect(mute.closed).toBe(false);
    table.pass(200, [phones[0]!]);
    expect(mute.closed).toBe(true);
  });
});

describe('prepararse', () => {
  it('solo quien manda cambia el mundo y empieza', () => {
    const { phones } = gather(2);
    phones.forEach((phone, i) => phone.say({ t: 'card', card: `n${i}`, ready: true }));
    phones[1]!.say({ t: 'table', table: 'neon' }).say({ t: 'start' });
    expect(phones[0]!.last('room')).toMatchObject({ table: 'verdant', seats: [{ card: 'n0', ready: true }, { card: 'n1', ready: true }, null, null] });
    expect(phones[0]!.last('start')).toBeUndefined();
    phones[0]!.say({ t: 'table', table: 'neon' }).say({ t: 'start' });
    expect(phones.map((phone) => phone.last('start'))).toEqual([0, 1].map((seat) => ({ t: 'start', seed: expect.any(Number), table: 'neon', cards: ['n0', 'n1'], seat })));
    expect(phones[0]!.last('start')!.seed).toBe(phones[1]!.last('start')!.seed);
  });

  it('se empieza con dos o más, todos listos y conectados', () => {
    const alone = gather(1).phones[0]!.say({ t: 'card', card: '0', ready: true }).say({ t: 'start' });
    expect(alone.last('start')).toBeUndefined();
    const { table, phones: [a, b] } = gather(2);
    a!.say({ t: 'card', card: '0', ready: true }).say({ t: 'start' });
    expect(a!.last('start')).toBeUndefined();
    b!.say({ t: 'card', card: '1', ready: true });
    b!.cut();
    a!.say({ t: 'start' });
    expect(a!.last('start')).toBeUndefined();
    table.back(b!.key);
    a!.say({ t: 'start' });
    expect(a!.last('start')).toBeDefined();
  });

  it('los huecos desaparecen al empezar', () => {
    const { phones: [a, b, c, d] } = gather(4);
    b!.say({ t: 'bye' });
    expect(b!.closed).toBe(true);
    for (const phone of [a!, c!, d!]) phone.say({ t: 'card', card: `de ${phone.last('room')!.seat}`, ready: true });
    a!.say({ t: 'start' });
    expect([a!, c!, d!].map((phone) => phone.last('start')!.seat)).toEqual([0, 1, 2]);
    expect(d!.last('start')!.cards).toEqual(['de 0', 'de 2', 'de 3']);
  });
});

describe('salir a compartir el código', () => {
  it('su sitio y su mando lo esperan dos minutos', () => {
    const { table, phones: [a, b] } = gather(2);
    a!.cut();
    expect(b!.last('room')).toMatchObject({ host: 0, seats: [{ here: false }, { here: true }, null, null] });
    table.pass(119_000, [b!]);
    const again = table.back(a!.key);
    expect(again.last('room')).toMatchObject({ seat: 0, host: 0, key: a!.key });
    expect(b!.last('room')!.seats[0]).toMatchObject({ here: true });
    again.cut();
    table.pass(121_000, [b!]);
    expect(b!.last('room')).toMatchObject({ host: 1, seats: [null, { here: true }, null, null] });
    expect(table.back(a!.key).error).toBe('missing');
  });

  it('dormido con la conexión abierta también sale como ausente, y vuelve al hablar', () => {
    const { table, phones: [a, b] } = gather(2);
    table.pass(11_000, [b!]);
    expect(b!.last('room')!.seats[0]).toMatchObject({ here: false });
    a!.press(0);
    expect(b!.last('room')!.seats[0]).toMatchObject({ here: true });
  });

  it('a cada señal se le contesta, y solo a quien la da: así sabe que la conexión sigue viva', () => {
    const { phones: [a, b] } = gather(2);
    const [before, other] = [a!.all('room').length, b!.all('room').length];
    a!.press(0);
    expect([a!.all('room').length, b!.all('room').length]).toEqual([before + 1, other]);
  });

  it('sin nadie dos minutos, se cierra; si se van todos, al momento', () => {
    const { table, phones } = gather(2);
    for (const phone of phones) phone.cut();
    table.pass(119_000);
    expect(table.room.closed).toBe(false);
    table.pass(2000);
    expect(table.room.closed).toBe(true);
    const other = gather(2);
    for (const phone of other.phones) phone.say({ t: 'bye' });
    expect(other.table.room.closed).toBe(true);
    // Quien llega a un código que no existe no deja nada detrás.
    const none = new Table();
    none.join();
    expect(none.room.closed).toBe(true);
  });
});
