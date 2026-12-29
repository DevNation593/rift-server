# rift-server

Servidor del cooperativo de Project Rift: salas de hasta cuatro jugadores con un código de cinco letras.

No sabe nada del juego. Reúne las pulsaciones de todos y las reparte 30 veces por segundo; cada teléfono calcula la partida. También guarda en memoria una copia reciente, para quien se desconecta y vuelve, y compara huellas para arreglar al que vaya distinto. No escribe nada en disco ni anota quién se conecta.

## Usarlo
Node 24 o superior y pnpm 12.31.0. Sin instalar pnpm, sustituir `pnpm` por `npx pnpm@12.31.0`.

| Comando | Uso |
|---|---|
| `pnpm install` | Instalar dependencias |
| `pnpm dev` | Arrancarlo en el puerto 8787 (o el de `PORT`). Escribe las direcciones a las que se conectan los teléfonos de la misma wifi |
| `pnpm check` | Tipos, estilo y pruebas |

`GET /health` responde `ok`. Un reinicio pierde las salas abiertas.

## Publicarlo
`pnpm exec wrangler login` una vez y `pnpm exec wrangler deploy` tras cada cambio. Publicar puede cortar las partidas en curso.

## Cómo está hecho
- `src/room.ts`: la sala. Sin hora, red ni azar propios: se le pasan, y así se prueba sin esperar.
- `src/node.ts` y `src/worker.ts`: los dos arranques, en un ordenador y en Cloudflare (un Durable Object por sala). El de Cloudflare también se prueba en local.
- `src/protocol.ts` y [protocol/PROTOCOL.md](protocol/PROTOCOL.md): los mensajes.

## Cambiar los mensajes
Los teléfonos ya instalados no se actualizan a la vez que el servidor.

- Cambiar héroes, enemigos o cifras no toca nada de aquí.
- Cambiar un mensaje, aunque solo sea añadir un campo, exige subir `PROTOCOL` aquí y en `rift-project`, y copiar `protocol/examples.json` a su `packages/coop-net/test/`. A quien traiga la versión anterior se le pide actualizar.
- Después, `pnpm test:net` en `rift-project` comprueba los dos juntos.
