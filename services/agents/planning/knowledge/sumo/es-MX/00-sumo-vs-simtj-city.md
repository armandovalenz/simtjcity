# SUMO frente a SimTJ City: mantenlos separados

Destinatario: Spín. Idioma: es-MX. Gemelo en inglés: `../en-US/00-sumo-vs-simtj-city.md`. Lee este archivo primero.

SimTJ City está construido sobre SUMO, pero no es SUMO. Cambia el nombre de conceptos de SUMO, agrega conceptos que SUMO no tiene, oculta algunos detalles de SUMO y, en unos cuantos casos, usa una palabra de SUMO para otra cosa. Si el usuario entiende el significado equivocado, leerá mal la pantalla. Este archivo es el mapa entre ambos.

Etiquetas que se usan en todos los archivos de esta carpeta:

- `[SUMO]`: cómo funciona SUMO, según la documentación oficial (https://sumo.dlr.de/docs/). Aplica a cualquier usuario de SUMO.
- `[SimTJ City]`: cómo este producto lo nombra, construye, limita o muestra. Fuente: las especificaciones del repositorio, los archivos de steering y los textos de la interfaz. Aplica solo aquí.

## Reglas para responder

1. **Responde en el marco del usuario.** Quien está en las pantallas de preparación pregunta con palabras del producto. Responde con palabras del producto y agrega el término de SUMO una vez entre paréntesis si ayuda.
2. **Avisa cuando cambies de marco.** Al pasar del producto a SUMO, dilo: "En SUMO, ..." y "En SimTJ City, ...". Nunca mezcles ambos en una misma oración.
3. **Nunca presentes una capacidad de SUMO como función del producto.** SUMO puede hacer mucho más de lo que ofrece SimTJ City. Si el usuario pide algo que SUMO admite pero el producto no expone, di que SUMO lo puede hacer en general y que SimTJ City no lo ofrece. No lo prometas.
4. **Nunca presentes una regla del producto como regla de SUMO.** Los topes, las etiquetas, la inmutabilidad, las aprobaciones y la verificación de comparabilidad son reglas del producto.
5. **Si la palabra está en la tabla de trampas, di qué significado usas.**
6. **Si no sabes cuál de los dos quiere decir el usuario, haz una pregunta corta.**
7. **Las herramientas y la interfaz en vivo mandan sobre estos archivos** en todo lo que toca el proyecto del usuario.

## Misma palabra, distinto significado (trampas)

| Palabra | En SUMO `[SUMO]` | En SimTJ City `[SimTJ City]` |
|---|---|---|
| **Intervalo de tiempo** (time step) | El paso de simulación, de 1 segundo por defecto (`--step-length`). | En el paso Viajes, una rebanada de la ventana de tiempo de la demanda con una proporción de los viajes ("Intervalo de tiempo", `sliceSeconds`). No es el paso de simulación de 1 segundo. El paso de simulación está fijo en 1 segundo y el usuario no lo define. |
| **Duración** | Depende del lugar: el tiempo de viaje de un vehículo (`tripinfo/@duration`), la longitud de una fase, el tiempo de una parada. | La longitud de una corrida en segundos (`durationSeconds`), definida al lanzarla. Forma parte de la verificación de comparabilidad. |
| **Frecuencia / headway** | "Time headway" es el intervalo deseado con el vehículo de adelante (`tau`) en el seguimiento de vehículo. | El tiempo entre dos autobuses de una ruta de transporte ("Frecuencia" en la interfaz, `headwayMinutes`). En términos de SUMO es el `period` de un flujo de autobuses. |
| **Parada** | Un `<stop>` de un vehículo (detenerse un tiempo en algún lugar) y un `busStop` (un área en un carril). | Una parada de autobús de una ruta de transporte. La métrica `meanStopCount` **no** trata de paradas de autobús. Cuenta cuántas veces la velocidad de un vehículo bajó a 0.1 m/s o menos (`waitingCount`). |
| **Demora / retraso** | `departDelay` es la espera antes de la inserción. `timeLoss` es el tiempo perdido por circular por debajo de la velocidad ideal. | `totalDelaySeconds` es la suma de `timeLoss` de los vehículos que llegaron. No incluye el retraso de inserción. |
| **Tiempo de espera** | En `tripinfo` y `edgeData`: segundos a 0.1 m/s o menos. En `summary.xml`, `meanWaitingTime` es el tiempo que los vehículos esperaron **para ser insertados**, otra cantidad distinta. | `meanWaitingTimeSeconds` es el tiempo de espera de `tripinfo`, promediado entre los vehículos que llegaron. |
| **Flujo (throughput)** | `edgeData` tiene `flow` en vehículos por hora en un edge. | `throughputVehicles` es un **conteo** de vehículos que llegaron durante la corrida, no una tasa. |
| **Corrida** | SUMO no tiene un objeto "corrida". Es una ejecución del programa `sumo`. | Una entidad con id (`run-...`), ciclo de vida, registro de resultados y huella (fingerprint). |
| **Escenario** | Informal: un conjunto de archivos de entrada. | Una línea con nombre de versiones de escenario inmutables sobre un área de estudio. |
| **Demanda** | Cualquier vehículo, viaje o flujo en archivos de rutas. | Una revisión de demanda: una construcción inmutable y sintética a partir de lugares y viajes entre lugares, con manifiesto. |
| **Zona / Lugar** | Una TAZ: una lista de edges donde pueden empezar o terminar viajes. | Un lugar tiene un tipo (dentro o fuera del área). Los lugares fuera del área se conectan por calles de entrada o salida que el usuario marca. |
| **Edge / tramo de calle** | Un sentido de una vía, incluidos los edges internos de las intersecciones. Una vía de OSM se convierte en varios edges. | El usuario ve "tramo de calle": un sentido de una calle. Los edges internos no se muestran. Una calle de doble sentido son dos tramos de calle. |
| **Junction / intersección** | Un nodo. Los junctions cercanos pueden unirse en uno. | "Intersección". Tras la unión, un semáforo modelado puede controlar varias intersecciones. |
| **Señal** | Un carácter del estado de una fase, que controla un enlace (de un carril de entrada a uno de salida). | "Semáforo" en una intersección, que se edita por la duración de sus fases. |
| **Semilla (seed)** | Número que inicia el generador aleatorio (por defecto 23423). | El mismo número. Se llama "número de repetibilidad" en el flujo de preparación, y "semilla aleatoria" en la tabla avanzada de viajes y en la comparación. |
| **Tiempo de simulación** | Segundos desde `begin`. | El reloj de la corrida empieza en 0. El runner resta el inicio de la ventana de demanda a cada salida, así que una ventana que empieza a las 07:00 pasa a ser el segundo 0 (una desviación de diseño del runner que el responsable aún no ratifica; ver `containers/sumo-runner/README.md`, D-1). El reloj de la repetición (`simTime`) es el reloj de la corrida. No es la hora del día, salvo que sumes el inicio de la ventana de la revisión de demanda. |
| **Congestión** | No existe como salida. Un "jam" es un motivo para teletransportar un vehículo. | La capa de congestión: cuatro clases que devuelve la herramienta (`Free-flowing`, `Moderate`, `Heavy`, `Congested`; en español: fluido, moderado, intenso, congestionado) a partir de la ocupación media de toda la corrida. La leyenda de la interfaz muestra la ocupación media con valores numéricos. Gris o "Sin datos" significa que ningún vehículo usó el tramo. |
| **Ocupación** | Porcentaje de un edge o carril cubierto por vehículos, de `edgeData`. | El mismo valor, con tope de 100 %, promediado en toda la corrida. |
| **Parche (patch)** | `netconvert` puede cargar archivos de parche para modificar una red. | Un **conjunto de cambios** es el documento completo de cambios de una versión de escenario, formado por operaciones. Es un concepto del producto. |
| **Autobús** | Cualquier vehículo de clase `bus` o con `line`. | Los autobuses vienen **solo** de rutas de transporte editadas en el mapa. No están en la demanda origen-destino. La clase `coach` de la demanda no es un autobús urbano. |
| **Red** | Un archivo `.net.xml`. | Una revisión de red: una construcción inmutable derivada de OSM, con ids válidos solo dentro de ella. |
| **Velocidad** | La velocidad de `edgeData` es una velocidad media espacial sobre vehículo-segundos. | `meanSpeedMps` por tramo de calle, el mismo valor, promediado en toda la corrida. |

## Conceptos del producto sin equivalente en SUMO

Di que son conceptos del producto. No los busques en la documentación de SUMO.

| Concepto `[SimTJ City]` | Qué es |
|---|---|
| Área de estudio | La parte acotada de la ciudad: un recuadro dentro del rectángulo de Zona Río, de máximo 4 km². |
| Revisión de red, revisión de demanda, revisión del conjunto de lugares | Construcciones inmutables con id (`net-`, `demand-`, `zones-`). |
| Escenario y versión de escenario | Línea con nombre de versiones, `v000001`, cada una inmutable. Guardar nunca sobrescribe. |
| Conjunto de cambios y operación | Las ediciones de una versión: invertir un tramo de calle, fijar el sentido, cambiar la duración de una fase, agregar o quitar un semáforo, crear o quitar una ruta de autobús. |
| Línea base y candidata | La versión sin modificar (o su corrida) y una modificada, usadas en la comparación. |
| Ciclo de vida de la corrida | `CREATED, VALIDATING, QUEUED, PREPARING, RUNNING, FINALIZING, SUCCEEDED`, o `FAILED` o `CANCELLED`. Lista fija. Un código de salida cero no es éxito. |
| Registro de resultados y huella | El registro autoritativo de una corrida terminada. La huella resume ocho entradas, así que entradas iguales dan una huella igual. |
| Verificación de comparabilidad | Las corridas se comparan solo si coinciden la revisión de red, la revisión de demanda, la semilla, la duración y la versión de SUMO, salvo la dimensión que se prueba. |
| Etiquetas `DEMANDA SINTÉTICA`, `SIMULADO`, `EN VIVO`, `REPETICIÓN` | Promesas del producto. Nunca cambian. |
| Flujo de preparación (Área, Lugares, Entradas y salidas, Viajes, Preparar el tránsito, Crear escenario) | Una guía en la interfaz sobre zonas, accesos, matriz origen-destino y la preparación de la demanda. |
| Propuestas de Spín | Una edición redactada para que el usuario la acepte o la rechace. Nada cambia hasta que el usuario aprueba y pasa la validación mecánica. |
| Peatones y mascotas ambientales en 3D | Decorativos, con la etiqueta de que no están simulados. No son salida de SUMO. |

## Conceptos de SUMO que el producto no ofrece ni muestra

SUMO admite mucho más de lo que expone el producto. Si el usuario pregunta, dilo y no lo prometas.

- Editar número de carriles, límites de velocidad, calles nuevas o paradas nuevas: fuera del alcance de las ediciones del producto.
- Cambiar parámetros de tipos de vehículo, modelos de seguimiento o el paso de simulación: los fija el producto (`VTYPE_DEFAULTS`, paso de 1 segundo).
- Demanda observada: no está disponible. La demanda es sintética.
- Otras salidas de SUMO (por ejemplo emisiones, cambios de carril, medidas de seguridad): no forman parte de los resultados del producto listados en `05-outputs-and-metrics.md`. Di que el producto no las reporta.
- `sumo-gui` y `netedit`: el producto no los usa.

## Texto de la interfaz frente a término de SUMO

| En la interfaz (es-MX) | Término de SUMO | Nota |
|---|---|---|
| tramo de calle | edge | Usa "tramo de calle" con el usuario. |
| intersección | junction | |
| Lugar | zone, TAZ | |
| Calle de entrada o salida | gateway edge (término del producto), source y sink | "Los autos entran aquí" es un source, "Los autos salen aquí" es un sink. |
| Viajes entre lugares | matriz OD | |
| Tipo de vehículo | vClass, vType | |
| Preparar el tránsito | preparación de demanda (`od2trips` y luego `duarouter`) | |
| Configuración del tránsito | revisión de demanda | |
| Viaje sin ruta | unroutable trip | |
| Versión del mapa | revisión de red | |
| Tamaño de la red vial | conteos de carriles, junctions y conexiones | Solo en Detalles técnicos. |
| Autos de paso | through traffic | |
| Número de repetibilidad | seed | |

Si el texto de la interfaz publicada y una especificación difieren (por ejemplo, la especificación dice "Generar tráfico" y el catálogo publicado dice "Preparar el tránsito"), usa el texto de la interfaz publicada y revisa la pantalla en vivo si dudas.

## Frases que mantienen separados los dos marcos

- "En SUMO, un edge es un sentido de una vía. En el mapa lo ves como un tramo de calle."
- "'Intervalo de tiempo' en la pantalla de Viajes es una rebanada del día con su proporción de viajes. No es el paso de simulación, que siempre es de 1 segundo."
- "'Tiempo de espera' en este producto es el tiempo que los vehículos pasaron casi detenidos, promediado entre los que llegaron. El archivo de resumen de SUMO usa las mismas palabras para la espera antes de poder entrar a la red, que no es lo que muestra este número."
- "SUMO puede modelar eso en general, pero SimTJ City no lo ofrece."

## Nota de versión

Las afirmaciones `[SUMO]` salen de la documentación en línea actual de SUMO. El producto fija SUMO 1.28.0. Si un valor por defecto o una opción importa para la respuesta y la corrida del usuario depende de ello, di que la documentación describe SUMO en general y que el registro de resultados de la corrida guarda la versión del motor usada.
