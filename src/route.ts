import { isCode } from './code.ts';
import type { ErrorCode, ServerMessage } from './protocol.ts';

/** El código de `/v1/room/CÓDIGO`, '' si es `/v1/room`, o null si no es ninguna de las dos. */
export function roomPath(url: string): string | null {
  const [, version, place, code = '', ...rest] = url.split('?')[0]!.split('/');
  if (version !== 'v1' || place !== 'room' || rest.length > 0) return null;
  return code === '' || isCode(code) ? code.toUpperCase() : null;
}

export const refusal = (code: ErrorCode): string => JSON.stringify({ t: 'error', code } satisfies ServerMessage);
