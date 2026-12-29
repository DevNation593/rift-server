import { describe, expect, it } from 'vitest';
import type { ClientMessage } from '../src/protocol.ts';
import type { Phone, Table } from './support.ts';
import { play } from './support.ts';

const hash = (letter: string) => letter.repeat(64);
const copy = (n: number, letter = 'a'): ClientMessage => ({ t: 'copy', n, hash: hash(letter), state: `partida ${letter}${n}` });
const vote = (phone: Phone, n: number, letter = 'a') => phone.say({ t: 'hash', n, hash: hash(letter) });
const stepOf = (phone: Phone) => phone.last('s')?.n ?? 0;
/** Avanza hasta ese paso exacto. */
function reach(table: Table, phones: readonly Phone[], n: number): void {
  while (stepOf(phones[0]!) < n) table.pass(20, phones);
}
/** Vota en cada comparación, y quien toca envía su copia. */
function agree(table: Table, phones: readonly Phone[], until: number): void {
  for (let n = (Math.floor(stepOf(phones[0]!) / 150) + 1) * 150; n <= until; n += 150) {
    reach(table, phones, n);
    if (n % 600 === 0) phones[0]!.say(copy(n));
    for (const phone of phones) vote(phone, n);
  }
}

describe('comparar', () => {
  it('iguales: nada', () => {
    const { table, phones } = play(3);
    agree(table, phones, 450);
    for (const phone of phones) expect([phone.last('state'), phone.last('ask')]).toEqual([undefined, undefined]);
  });

  it('a quien va distinto le llega al momento la última copia buena y lo que sigue', () => {
    const { table, phones } = play(4);
    agree(table, phones, 600);
    reach(table, phones, 750);
    phones.forEach((phone, i) => vote(phone, 750, i === 0 ? 'b' : 'a'));
    expect(phones.map((phone) => phone.all('state').length)).toEqual([1, 0, 0, 0]);
    const { copy: sent, log, seat } = phones[0]!.last('state')!;
    expect([sent, log.length, seat]).toEqual([{ n: 600, hash: hash('a'), state: 'partida a600' }, stepOf(phones[1]!) - 600, 0]);
  });

  it('sin copia todavía, desde el principio', () => {
    const { table, phones } = play(3);
    reach(table, phones, 150);
    phones.forEach((phone, i) => vote(phone, 150, i === 2 ? 'b' : 'a'));
    const { copy: none, log } = phones[2]!.last('state')!;
    expect([none, log.length]).toEqual([null, stepOf(phones[0]!)]);
  });

  it('en empate vale el grupo del asiento más bajo', () => {
    const { table, phones } = play(4);
    reach(table, phones, 150);
    phones.forEach((phone, i) => vote(phone, 150, i === 0 || i === 3 ? 'a' : 'b'));
    expect(phones.map((phone) => phone.all('state').length)).toEqual([0, 1, 1, 0]);
  });

  it('quien tarda más de dos segundos no cuenta', () => {
    const { table, phones } = play(3);
    reach(table, phones, 150);
    vote(phones[1]!, 150, 'a');
    vote(phones[2]!, 150, 'b');
    expect(phones[2]!.last('state')).toBeUndefined();
    table.pass(2100, phones);
    expect(phones.map((phone) => phone.all('state').length)).toEqual([0, 0, 1]);
  });

  it('a quien ya se ha arreglado no se le arregla otra vez por lo de antes', () => {
    const { table, phones } = play(3);
    reach(table, phones, 150);
    phones.forEach((phone, i) => vote(phone, 150, i === 2 ? 'b' : 'a'));
    vote(phones[2]!, 150, 'b');
    table.pass(2100, phones);
    expect(phones[2]!.all('state').length).toBe(1);
  });
});

describe('copias', () => {
  const logOf = (table: Table, phone: Phone) => {
    phone.cut();
    const again = table.back(phone.key);
    return again.last('state')!;
  };

  it('la buena es la que coincide con la mayoría, y olvida lo anterior', () => {
    const { table, phones } = play(3);
    agree(table, phones, 600);
    reach(table, phones, 610);
    const { copy: good, log } = logOf(table, phones[2]!);
    expect([good, log.length]).toEqual([{ n: 600, hash: hash('a'), state: 'partida a600' }, stepOf(phones[0]!) - 600]);
  });

  it('la de quien va distinto no vale: se pide a uno de la mayoría, con la huella siguiente', () => {
    const { table, phones } = play(3);
    reach(table, phones, 600);
    phones[0]!.say(copy(600, 'b'));
    phones.forEach((phone, i) => vote(phone, 600, i === 0 ? 'b' : 'a'));
    expect(phones.map((phone) => phone.all('ask').length)).toEqual([0, 1, 0]);
    expect(phones[0]!.last('state')!.copy).toBeNull();
    reach(table, phones, 750);
    phones[1]!.say(copy(750));
    for (const phone of phones) vote(phone, 750);
    expect(logOf(table, phones[2]!).copy!.state).toBe('partida a750');
  });

  it('una pedida tampoco vale si no coincide con la mayoría', () => {
    const { table, phones } = play(3);
    reach(table, phones, 600);
    for (const phone of phones) vote(phone, 600);
    const asked = phones.find((phone) => phone.last('ask'))!;
    reach(table, phones, 601);
    asked.say(copy(601, 'b'));
    reach(table, phones, 750);
    asked.say(copy(750, 'b'));
    phones.forEach((phone) => vote(phone, 750, phone === asked ? 'b' : 'a'));
    expect(asked.last('state')!.copy).toBeNull();
    expect(logOf(table, phones[2]!).copy).toBeNull();
  });

  it('si quien debe enviarla no lo hace, se pide a otro en la huella siguiente', () => {
    const { table, phones } = play(3);
    for (const n of [600, 750, 900]) {
      reach(table, phones, n);
      for (const phone of phones) vote(phone, n);
    }
    expect(phones.map((phone) => phone.all('ask').length)).toEqual([1, 1, 1]);
    reach(table, phones, 1050);
    phones[2]!.say(copy(1050));
    for (const phone of phones) vote(phone, 1050);
    reach(table, phones, 1150);
    expect(phones.map((phone) => phone.all('ask').length)).toEqual([1, 1, 1]);
  });

  it('una copia del futuro no vale', () => {
    const { table, phones } = play(2);
    reach(table, phones, 600);
    phones[0]!.say(copy(9999));
    for (const phone of phones) vote(phone, 600);
    expect(logOf(table, phones[1]!).copy).toBeNull();
  });
});

describe('volver', () => {
  it('a mitad de partida, con todo lo pasado y el aviso en el paso siguiente', () => {
    const { table, phones: [a, b] } = play(2);
    table.pass(500, [a!, b!]);
    b!.cut();
    table.pass(4000, [a!]);
    const again = table.back(b!.key);
    const { log, copy: none, seed, cards, seat, key } = again.last('state')!;
    const seen = a!.all('s').map(({ f, o }) => ({ f, ...(o && { o }) }));
    expect(none).toBeNull();
    expect(log).toEqual(seen);
    expect({ seed, cards, seat, key }).toEqual({ seed: b!.last('start')!.seed, cards: ['0', '1'], seat: 1, key: b!.key });
    table.pass(40, [a!, again]);
    expect(again.all('s')[0]).toMatchObject({ n: log.length + 1, o: [[1, 'back']] });
  });

  it('con la conexión vieja aún abierta queda solo la nueva', () => {
    const { table, phones: [a, b] } = play(2);
    table.pass(500, [a!, b!]);
    const again = table.back(b!.key);
    expect([b!.error, b!.closed]).toEqual(['replaced', true]);
    table.room.drop(b!, table.now);
    b!.press(3);
    table.pass(5000, [a!, again]);
    expect(a!.all('s').flatMap(({ o = [] }) => o)).toEqual([]);
    expect(again.closed).toBe(false);
  });
});
