import { describe, expect, it } from 'vitest';
import type { Phone } from './support.ts';
import { play } from './support.ts';

const frames = (phone: Phone, seat: number) => phone.all('s').map(({ f }) => f[seat]);
const orders = (phone: Phone) => phone.all('s').flatMap(({ n, o = [] }) => o.map(([seat, type]) => [n, seat, type] as const));
const kinds = (phone: Phone) => orders(phone).map(([, seat, type]) => [seat, type]);

describe('el reloj', () => {
  it('30 pasos por segundo, seguidos y para todos', () => {
    const { table, phones } = play(3);
    table.pass(10_000, phones);
    const steps = phones[0]!.all('s');
    expect(steps.map(({ n }) => n)).toEqual(steps.map((_, i) => i + 1));
    expect(Math.abs(steps.length - 300)).toBeLessThanOrEqual(1);
    expect(phones[2]!.all('s')).toEqual(steps);
    expect(steps.every(({ f }) => f.length === 3)).toBe(true);
  });

  it('tras un parón recupera cinco y sigue', () => {
    const { table, phones } = play(2);
    table.pass(1000, phones);
    const before = phones[0]!.all('s').length;
    table.now += 2000;
    for (const phone of phones) phone.press(0);
    table.room.pulse(table.now);
    expect(phones[0]!.all('s').length).toBe(before + 5);
    table.pass(1000, phones);
    expect(phones[0]!.all('s').length - before - 5).toBeGreaterThanOrEqual(29);
    expect(phones[0]!.all('s').length - before - 5).toBeLessThanOrEqual(31);
  });
});

describe('los botones', () => {
  it('lo inmediato vale un paso y lo demás se mantiene', () => {
    const { table, phones: [a] } = play(2);
    a!.press(7, 3);
    table.pass(200);
    expect(frames(a!, 0).slice(0, 4)).toEqual([7, 3, 3, 3]);
  });

  it('dos en el mismo paso salen en dos; de una avalancha quedan los cuatro últimos', () => {
    const { table, phones: [a] } = play(2);
    a!.press(1).press(2);
    table.pass(100);
    expect(frames(a!, 0).slice(0, 3)).toEqual([1, 2, 2]);
    for (let i = 10; i < 20; i++) a!.press(i);
    const from = frames(a!, 0).length;
    table.pass(200);
    expect(frames(a!, 0).slice(from, from + 5)).toEqual([16, 17, 18, 19, 19]);
  });

  it('de una avalancha no se pierde lo que solo vale una vez', () => {
    const { table, phones: [a] } = play(2);
    a!.press(9, 1);
    for (let i = 0; i < 12; i++) a!.press(1);
    a!.press(2);
    table.pass(300);
    expect(frames(a!, 0).filter((f) => f === 9)).toEqual([9]);
    expect(frames(a!, 0).at(-1)).toBe(2);
  });

  it('a los 500 ms de silencio se queda quieto, hasta que vuelve a hablar', () => {
    const { table, phones: [a, b] } = play(2);
    a!.press(5);
    table.pass(480, [b!]);
    expect(frames(b!, 0).at(-1)).toBe(5);
    table.pass(100, [b!]);
    expect(frames(b!, 0).at(-1)).toBeNull();
    a!.press(6);
    table.pass(40, [b!]);
    expect(frames(b!, 0).at(-1)).toBe(6);
  });
});

describe('ausencias', () => {
  it('a los tres segundos, con la conexión cortada o abierta', () => {
    for (const cut of [true, false]) {
      const { table, phones: [a, b] } = play(2);
      table.pass(1000, [a!, b!]);
      if (cut) b!.cut();
      table.pass(2900, [a!]);
      expect(kinds(a!)).toEqual([]);
      table.pass(200, [a!]);
      expect(kinds(a!)).toEqual([[1, 'away']]);
      if (cut) table.back(b!.key);
      else b!.press(9);
      table.pass(100, [a!]);
      expect(kinds(a!)).toEqual([[1, 'away'], [1, 'back']]);
    }
  });

  it('si la red se cae para varios, salen en el mismo paso', () => {
    const { table, phones: [a, b, c] } = play(3);
    table.pass(1000, [a!, b!, c!]);
    table.pass(900, [a!, b!]);
    table.pass(2200, [a!]);
    const away = orders(a!);
    expect(away.map(([, seat, type]) => [seat, type])).toEqual([[1, 'away'], [2, 'away']]);
    expect(away[0]![0]).toBe(away[1]![0]);
  });

  it('volver antes de tres segundos no es ausentarse', () => {
    const { table, phones: [a, b] } = play(2);
    b!.cut();
    table.pass(1000, [a!]);
    const again = table.back(b!.key);
    table.pass(4000, [a!, again]);
    expect(kinds(a!)).toEqual([]);
  });

  it('sin nadie, un último paso los marca y la partida espera; volver va en otro', () => {
    const { table, phones: [a, b] } = play(2);
    table.pass(1000, [a!, b!]);
    const count = a!.all('s').length;
    b!.cut();
    table.pass(500, [a!]);
    const alone = a!.all('s').length;
    a!.cut();
    table.pass(60_000);
    const again = table.back(a!.key);
    const { log, copy } = again.last('state')!;
    expect(copy).toBeNull();
    expect(count).toBeLessThan(alone);
    expect(log.length).toBe(alone + 1);
    expect(log.at(-1)).toEqual({ f: [null, null], o: [[0, 'away'], [1, 'away']] });
    table.pass(100, [again]);
    expect(again.all('s')[0]).toMatchObject({ n: alone + 2, o: [[0, 'back']] });
  });

  it('dos minutos ausente es irse; sin nadie, se cierra', () => {
    const { table, phones: [a, b] } = play(2);
    b!.cut();
    table.pass(119_000, [a!]);
    expect(kinds(a!)).toEqual([[1, 'away']]);
    table.pass(4500, [a!]);
    expect(kinds(a!)).toEqual([[1, 'away'], [1, 'leave']]);
    expect(table.back(b!.key).error).toBe('missing');
    a!.cut();
    table.pass(121_000);
    expect(table.room.closed).toBe(true);
  });

  it('retirarse e irse', () => {
    const { table, phones: [a, b] } = play(3);
    a!.say({ t: 'retire' });
    b!.say({ t: 'bye' });
    expect(b!.closed).toBe(true);
    table.pass(100, [a!]);
    expect(kinds(a!)).toEqual([[0, 'retire'], [1, 'leave']]);
    expect(a!.closed).toBe(false);
    expect(table.back(b!.key).error).toBe('missing');
  });

  it('si todos se van, se cierra', () => {
    const { table, phones } = play(2);
    for (const phone of phones) phone.say({ t: 'bye' });
    expect(table.room.closed).toBe(true);
  });
});
