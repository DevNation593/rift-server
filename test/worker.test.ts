import { spawn, type ChildProcess } from 'node:child_process';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { connect, shortGame } from './real.ts';

let wrangler: ChildProcess;
let url = '';

// Todo en este ordenador: ni cuenta ni publicación.
beforeAll(async () => {
  wrangler = spawn('node_modules/.bin/wrangler', ['dev', '--local', '--ip', '127.0.0.1', '--port', '0', '--inspector-port', '0', '--show-interactive-dev-session=false'], {
    env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false', NO_COLOR: '1' }, detached: true,
  });
  let output = '';
  url = await new Promise((resolve, reject) => {
    const read = (data: Buffer) => {
      output += String(data);
      const ready = /Ready on http:\/\/([\d.]+:\d+)/.exec(output);
      if (ready) resolve(`ws://${ready[1]}`);
    };
    wrangler.stdout!.on('data', read);
    wrangler.stderr!.on('data', read);
    wrangler.on('exit', () => reject(new Error(output)));
  });
}, 60_000);
afterAll(() => void process.kill(-wrangler.pid!));

it('la misma partida corta que en el ordenador', () => shortGame(url));

it('códigos y direcciones que no existen', async () => {
  const none = await connect(`${url}/v1/room/AAAAA`, { t: 'join', v: 1, rules: 'r', card: 'b' });
  expect((await none.next('error')).code).toBe('missing');
  const http = url.replace('ws', 'http');
  expect((await fetch(`${http}/health`)).status).toBe(200);
  expect([(await fetch(`${http}/otra`)).status, (await fetch(`${http}/v1/room`)).status]).toEqual([404, 426]);
});

it('un código no se puede ocupar desde fuera', async () => {
  const chosen = await connect(`${url}/v1/room/AAAAA`, { t: 'create', v: 1, rules: 'r', table: 't', card: 'b' });
  expect((await chosen.next('error')).code).toBe('missing');
});
