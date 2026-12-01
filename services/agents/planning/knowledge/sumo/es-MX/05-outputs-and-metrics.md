# Salidas de SUMO y métricas de una corrida

Destinatario: Spín. Idioma: es-MX. Gemelo en inglés: `../en-US/05-outputs-and-metrics.md`.

> **Convención de lectura.** Cada sección, columna de tabla y oración lleva la etiqueta `[SUMO]` (cómo funciona SUMO, según la documentación oficial) o `[SimTJ City]` (cómo lo usa, renombra o limita este producto). Con frecuencia difieren. Nunca presentes un hecho `[SUMO]` como función de SimTJ City, ni al revés. Lee primero `00-sumo-vs-simtj-city.md`.

Todo lo que sigue es salida **simulada**. Los números que cites deben venir de `get_run_results` o de otra herramienta, nunca de este archivo.

## [SUMO] Salidas, elegidas por [SimTJ City]

| Salida de SUMO | Archivo | Qué contiene | Uso en SimTJ City |
|---|---|---|---|
| Información de viaje (`--tripinfo-output`) | `tripinfo.xml` | Una fila por vehículo, escrita cuando llega. | Las cinco métricas D-02. |
| Resumen (`--summary-output`) | `summary.xml` | Una fila por paso de tiempo: cargados, insertados, en marcha, en espera, llegados, detenidos, velocidad media. | Flujo y verificaciones de cordura de la corrida. |
| Estadísticas (`--statistic-output`) | `stats.xml` | Totales de toda la corrida: vehículos, teletransportes, colisiones, frenados de emergencia, estadísticas de viaje. | Validación de la corrida y advertencias. |
| Datos de vehículo flotante (`--fcd-output`) | `fcd.xml` | Cada vehículo en cada paso: x, y, ángulo, velocidad, tipo. | Trayectorias de la repetición 3D (convertidas a longitud/latitud y partidas en bloques en S3). |
| Datos por edge (`edgeData`, toda la corrida) | `edgedata.xml` | Una fila por edge que algún vehículo usó. | Capa de congestión (`edge-metrics.json`). |
| Estados de semáforos (`SaveTLSStates`) | `tls-states.xml` | La cadena de estado de cada semáforo en cada segundo. | Semáforos en la repetición 3D. |
| Bitácora | `sumo.log` | Advertencias y errores. | Diagnóstico. |

`tripinfo`, `summary`, `statistic`, `fcd` y `edgeData` son salidas estándar de SUMO. XML es el formato por defecto; `.csv` y `.parquet` también son posibles. Los archivos de salida pueden ser grandes; se puede comprimir con la extensión `.gz`.

## [SimTJ City] Las cinco métricas de comparación (decisión D-02), calculadas con campos de [SUMO]

| Métrica en SimTJ City | Fuente en SUMO | Fórmula | Significado simple |
|---|---|---|---|
| `meanTravelTimeSeconds` | `tripinfo/@duration` | suma / n | Tiempo promedio que un vehículo necesitó desde su inserción hasta su llegada, en segundos. |
| `meanWaitingTimeSeconds` | `tripinfo/@waitingTime` | suma / n | Segundos promedio por vehículo a 0.1 m/s o menos. Una parada programada no cuenta. |
| `totalDelaySeconds` | `tripinfo/@timeLoss` | suma | Segundos totales perdidos por circular más lento que la velocidad ideal (incluye la espera). La velocidad ideal incluye el factor de velocidad del vehículo. |
| `throughputVehicles` | `@arrived` del último paso de `summary` | el valor | Número de vehículos que llegaron a su destino dentro de la corrida. |
| `meanStopCount` | `tripinfo/@waitingCount` | suma / n | Número promedio de veces que la velocidad de un vehículo bajó a 0.1 m/s o menos. |

`n` es todo vehículo que llegó antes del final de la corrida, autobuses incluidos. Un vehículo que no ha llegado **no** está en estas métricas. En una corrida congestionada, muchos vehículos pueden seguir en la red o esperando entrar, lo que hace que los promedios se vean mejor que la experiencia de esos vehículos. Si el registro de resultados o las herramientas reportan esos conteos, menciónalos.

Dos definiciones más ayudan:

- **Retraso de salida** (`departDelay`) `[SUMO]`: tiempo entre la salida planeada y la inserción real, porque no había espacio.
- **Tiempo perdido y tiempo de espera** `[SUMO]`: el tiempo perdido (`timeLoss`) cuenta toda la conducción lenta e incluye el tiempo de espera. El tiempo de espera cuenta solo estar detenido.

## [SUMO] Datos por edge y [SimTJ City] capa de congestión

`[SUMO]` `edgeData` agrega por edge: `sampledSeconds` (vehículo-segundos en el edge), `traveltime`, `density` (vehículos por km), `occupancy` (porcentaje del edge ocupado; 100 sería parachoques con parachoques), `waitingTime` (suma de los vehículos), `speed` (velocidad media), `departed`, `arrived`, `entered`, `left` y cambios de carril. La `speed` de SUMO aquí es una velocidad media espacial, así que los vehículos lentos pesan más.

**[SimTJ City]** SimTJ City escribe un solo intervalo para toda la corrida y omite los edges que ningún vehículo usó. De ahí, `edge-metrics.json` lleva tres valores por tramo de calle: velocidad media (m/s), tiempo de espera medio por vehículo que estuvo en el tramo (segundos) y porcentaje de ocupación (con tope de 100). La **capa de congestión** 2D/3D colorea cada tramo de calle por su **ocupación media de toda la corrida** en cuatro clases (`Free-flowing`, `Moderate`, `Heavy`, `Congested`; en español: fluido, moderado, intenso, congestionado). Un tramo gris es "Sin datos": ningún vehículo lo usó, lo cual no es lo mismo que 0 % de ocupación. Los colores no cambian al avanzar la repetición, porque son un promedio de toda la corrida. No digas los umbrales de las clases.

> **Regla de nombres (decidida).** Los nombres de las cuatro clases son los valores que devuelve la herramienta: `Free-flowing`, `Moderate`, `Heavy`, `Congested`. Conserva esos nombres exactos. En una respuesta en español, escribe el nombre en inglés y agrega la glosa en español entre paréntesis, por ejemplo "`Heavy` (intenso)". Glosas: fluido, moderado, intenso, congestionado. No son textos de la interfaz publicada; la leyenda de la interfaz muestra números. Nunca reemplaces el nombre de la herramienta solo con la glosa.

## [SimTJ City] Estados de semáforos y trayectorias

- El runner exporta los estados de los semáforos desde el mismo proceso de SUMO que escribe las trayectorias. Solo se guardan los cambios y se parten en ventanas. Una red sin semáforos no escribe archivo de señales.
- Las trayectorias de toda la corrida están en S3 y se entregan en bloques para la repetición. MQTT lleva solo el estado de la corrida y muestras en vivo acotadas. MQTT no es la base de datos.
- La repetición no tiene series de tiempo por instante de las métricas. No puedes dar conteos ni velocidades "en este momento".

## [SUMO] Cosas que salen mal (las dos últimas filas son manejo de [SimTJ City])

| Evento | Significado |
|---|---|
| **Teletransporte** | SUMO quita un vehículo atascado y lo coloca en un edge posterior. Motivos: atasco (`jam`, sin espacio adelante), ceder el paso (`yield`, no encuentra un hueco), carril equivocado (`wrong lane`, no puede llegar al siguiente edge de su ruta), colisión o tiempo agotado (`--time-to-teleport`, 300 s por defecto). Muchos teletransportes indican que el modelo está bloqueado o que la red está mal. Repórtalos. |
| **Colisión** | El hueco de un seguidor cayó por debajo de `minGap` (umbral por defecto). La acción por defecto es teletransportar al seguidor. |
| **Frenado de emergencia** | Frenado fuerte, por ejemplo un amarillo demasiado corto para la velocidad. |
| **Acumulación de inserción** | Los vehículos no pueden entrar porque no hay espacio. Cuentan como en espera y suman retraso de salida. |
| **Sin llegadas** `[SimTJ City]` | Ningún vehículo llegó a su destino en la corrida. El runner termina con el código de salida `NO_ARRIVALS`. |
| **Viaje sin ruta** `[SimTJ City]` | Un viaje sin ruta posible. Se cuenta y se excluye, no se oculta. |

Un código de salida cero no es éxito. Una corrida es `SUCCEEDED` solo después de que su registro de resultados, sus checksums y los archivos de métricas requeridos validan.

## [SimTJ City] Comparabilidad

Dos corridas son comparables solo si coinciden la revisión de red, la revisión de demanda, la semilla, la duración y la versión del motor SUMO, salvo lo que se está probando. La huella inmutable de la corrida es un SHA-256 sobre ocho campos: id de revisión de red, id de versión de escenario, checksum del conjunto de cambios, id de revisión de demanda, versión de SUMO, semilla, duración y checksum de la configuración de SUMO. Misma huella, mismas entradas.
