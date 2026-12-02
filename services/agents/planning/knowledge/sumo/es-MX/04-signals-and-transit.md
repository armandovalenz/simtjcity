# Semáforos y transporte público

Destinatario: Spín. Idioma: es-MX. Gemelo en inglés: `../en-US/04-signals-and-transit.md`.

> **Convención de lectura.** Cada sección, columna de tabla y oración lleva la etiqueta `[SUMO]` (cómo funciona SUMO, según la documentación oficial) o `[SimTJ City]` (cómo lo usa, renombra o limita este producto). Con frecuencia difieren. Nunca presentes un hecho `[SUMO]` como función de SimTJ City, ni al revés. Lee primero `00-sumo-vs-simtj-city.md`.

## [SUMO] Semáforos

### [SUMO] Estructura del programa

Un programa de semáforo (`tlLogic`) tiene un `id` (normalmente el id de la intersección), un `type`, un `programID` y un `offset`, seguidos de elementos `phase` en orden. El programa se repite como **ciclo**.

- `type`: `static` (duraciones fijas), `actuated` (el verde se prolonga según los huecos entre vehículos) o `delay_based` (según el tiempo perdido acumulado de los vehículos en cola).
- `phase duration`: segundos. En un programa actuado una fase también puede tener `minDur` y `maxDur`.
- **Duración del ciclo** = suma de las duraciones de las fases de un programa estático.
- `state`: un carácter por **señal** (índice de enlace), de izquierda a derecha, para toda la fase.

En SUMO el tiempo corre "hacia abajo": cada fase es un estado fijo durante una duración fija. Se necesita una fase nueva cada vez que cambia una sola señal. Es distinto de los diagramas de ingeniería, donde el tiempo corre en horizontal.

### [SUMO] Caracteres de estado de la señal

| Carácter | Significado |
|---|---|
| `r` | Rojo. Los vehículos deben detenerse. |
| `y` | Amarillo. Los vehículos lejanos empiezan a frenar; los cercanos pasan. |
| `G` | Verde con prioridad. |
| `g` | Verde sin prioridad (secundario): los vehículos pasan si ningún flujo de mayor prioridad usa la intersección; si no, ceden. Típico de una vuelta a la izquierda que cede al tránsito contrario. |
| `s` | Flecha de vuelta a la derecha que exige detenerse antes (solo con `traffic_light_right_on_red`). |
| `u` | Rojo y amarillo: viene el verde, los vehículos aún no pueden avanzar. |
| `o` | Apagado, intermitente: los vehículos deben ceder el paso. |
| `O` | Apagado, sin señal: los vehículos tienen el derecho de paso. |

Una señal controla **enlaces** (de un carril de entrada a uno de salida), no carriles. Un carril puede llevar varias señales, por ejemplo una para recto y otra para izquierda.

### [SUMO] Índice de una señal

Para una intersección, los índices de enlace corren en el sentido de las manecillas del reloj desde las 12 en punto, con las vueltas a la derecha antes que recto e izquierda. Los cruces peatonales van al final. Cuando un semáforo está **unido** entre varias intersecciones, los índices continúan intersección tras intersección en el orden del archivo. El atributo `linkIndex` de una conexión en la red indica qué señal la controla.

### [SUMO] Programas generados (valores por defecto de netconvert)

- Ciclo fijo de 90 s (`--tls.cycle.time`), con el verde repartido por igual entre las fases principales, lo que da unos 31 s por verde principal.
- A cada verde le sigue un amarillo cuya duración depende de la velocidad de las vías de entrada (`--tls.yellow.time` para cambiarla).
- Las vueltas a la izquierda que ceden (`g`) se permiten con velocidades menores a 70 km/h; en otro caso se construye una fase protegida. Un carril exclusivo de vuelta a la izquierda recibe una fase de verde adicional, de 6 s por defecto.
- Esquema por defecto `opposites`: una fase de recto, una fase de izquierda si hay carril de vuelta a la izquierda, y lo mismo para la dirección ortogonal. El esquema `incoming` da a cada vía de entrada su propio verde.
- Sin fase de todo rojo por defecto (`--tls.allred.time`).
- Con `--tls.default-type actuated`, los mismos planes reciben fases verdes de duración variable (de 5 a 50 s por defecto).

Los semáforos reales de la ciudad pueden ser distintos de los generados. Di que un programa de semáforo es "como está modelado" y cita la revisión de red.

### [SUMO] Semáforos unidos

OSM no puede decir que intersecciones cercanas comparten un semáforo. `--tls.join` crea un solo controlador para ellas, de modo que un semáforo puede abarcar varias intersecciones. **[SimTJ City]** En la red de prueba de Zona Río, por eso hay menos semáforos que intersecciones con semáforo. No cites cifras de la red del usuario desde este archivo; léelas con `get_signal_programs`. Di "semáforo" para el controlador e "intersección" para el lugar.

### [SimTJ City] Ediciones de semáforos

Las operaciones que Spín puede explicar o redactar: fijar la duración de una fase, agregar un semáforo a una intersección que no tiene y quitar el semáforo de una intersección que sí tiene. Tras un cambio de fase, el **ciclo** es la suma de todas las fases y debe quedar dentro del rango permitido. Un semáforo agregado por un conjunto de cambios recibe un programa por defecto que se genera al correr el escenario, así que sus fases no se conocen de antemano. No las afirmes.

**[SUMO]** Cuando un semáforo se apaga, las reglas de prioridad de la intersección que están debajo toman el control.

## [SUMO] Transporte público

### [SUMO] Paradas y líneas

- Una **parada de autobús** (`busStop`) es un área en un carril: `lane`, `startPos`, `endPos` en metros, y opcionalmente `lines` y `name`. Las paradas se cargan como archivos adicionales. `trainStop` funciona igual.
- Se indica a un vehículo que se detenga con `<stop busStop="..." duration="20"/>`. El orden de las paradas en la ruta es el orden en que se detiene. `duration` es el tiempo en la parada en segundos. `until` es una hora absoluta antes de la cual el vehículo no puede salir, lo que da un horario. Con ambos, `duration` es el tiempo mínimo de parada.
- El atributo `line` de un vehículo identifica la línea de transporte público para viajes de personas.
- Una ruta incompleta (un `trip` con `from`/`to` y paradas) deja que SUMO encuentre la ruta más rápida que visita todas las paradas en orden. Con `departPos="stop"` el autobús se inserta en su primera parada.

### [SUMO] Frecuencia y flujos

La **frecuencia** (headway) de una línea es el tiempo entre dos vehículos consecutivos. En SUMO es un `flow` de autobuses con `period` en segundos; por ejemplo `period="900"` es un autobús cada 15 minutos. **[SimTJ City]** SimTJ City edita la frecuencia en minutos (`headwayMinutes`, minutos enteros) y el runner escribe el flujo con `begin` 0. Ojo: "headway" en SUMO también significa el intervalo con el vehículo de adelante (`tau`); ver `00-sumo-vs-simtj-city.md`.

### [SimTJ City] Transporte en el producto

- Operaciones: crear o reemplazar una ruta de autobús con paradas ordenadas y una frecuencia (`UPSERT_TRANSIT_ROUTE`), y quitar una ruta (`REMOVE_TRANSIT_ROUTE`). Las paradas nuevas no son una operación que Spín pueda redactar.
- El orden de las paradas debe ser enrutable en el sentido permitido. Invertir una calle puede invalidar una ruta de autobús.
- Los autobuses aparecen solo desde rutas de transporte. No forman parte de la demanda origen-destino.
- **[SUMO]** Los vehículos de transporte se detienen en las paradas y pierden tiempo que no es congestión. SUMO no cuenta una parada programada como tiempo de espera.
