# Protocolo 1

Mensajes de texto JSON por WebSocket. `/v1/room` crea una sala y `/v1/room/CÓDIGO` entra en ella. Los esquemas exactos están en `src/protocol.ts` y hay un ejemplo de cada mensaje en [examples.json](examples.json), que `rift-project` copia y también comprueba.

El servidor no interpreta el juego. `rules`, `table`, `card` y `state` son textos y los botones, números de 20 bits: los guarda, los compara o los reenvía.

## Del teléfono al servidor
| Mensaje | |
|---|---|
| `create {v, rules, table, card}` | Primer mensaje al crear. `rules`: versiones del juego; quien no traiga las mismas no entra. `table`: el mundo. `card`: la ficha del jugador |
| `join {v, rules, card}` | Primer mensaje al entrar |
| `back {v, rules, key}` | Primer mensaje al volver. Responde `room` si aún no se ha empezado y `state` si ya |
| `card {card, ready}` | Cambia la ficha y dice si está listo |
| `table {table}`, `start` | Solo quien manda |
| `in {f, h}` | `f` vale para un paso; `h` se repite en los siguientes. Al menos 10 por segundo en la partida, y uno cada 3 segundos antes de empezar: el silencio significa mala red. Antes de empezar se contesta con `room` |
| `retire` | Retirarse con el botín. Si vale o no lo deciden las reglas del juego |
| `bye` | Irse del todo; no se puede volver |
| `hash {n, hash}` | Huella de la partida tras el paso `n`, cada 150 pasos |
| `copy {n, hash, state}` | La partida tras el paso `n`: cada 600 la del conectado de número más bajo, o en la primera huella tras recibir `ask`. Va antes que la huella de ese paso, y solo vale si coincide con la de la mayoría |

## Del servidor al teléfono
| Mensaje | |
|---|---|
| `room {code, key, seat, host, table, seats}` | Cómo está la sala antes de empezar. `key` es secreta y solo la recibe su dueño |
| `start {seed, table, cards, seat}` | Los asientos vacíos desaparecen: el orden de `cards` es el definitivo |
| `s {n, f, o?}` | Un paso, 30 por segundo. `f`: los botones de cada uno, o `null` si está quieto. `o`: avisos `[asiento, tipo]`, que se aplican antes que los botones |
| `state {seed, table, cards, seat, key, copy, log}` | La partida entera. Con `copy` se sigue desde ella; sin ella, desde el principio. `log`: los pasos que faltan |
| `ask` | Pide una copia, junto a la huella siguiente |
| `error {code}` | Se cierra la conexión |

| `error` | |
|---|---|
| `protocol`, `version` | Hay que actualizar el juego |
| `missing` | No existe la sala, o la clave no es de nadie |
| `full`, `started` | No cabe nadie más; ya ha empezado |
| `taken` | Código ocupado al crear: lo resuelve el servidor probando otro |
| `bad`, `flood` | Mensaje incorrecto; demasiados mensajes |
| `replaced` | El mismo jugador ha entrado por otra conexión |

## Avisos
`away`: sin conexión durante 3 segundos. `back`: ha vuelto. `retire`: pide retirarse. `leave`: se fue, o lleva 2 minutos ausente.

## Cambiarlo
Un campo o mensaje nuevo rompe a los teléfonos ya instalados, porque los esquemas son estrictos: hay que subir `PROTOCOL`. Un cambio de héroes, enemigos o cifras no toca nada de esto.
