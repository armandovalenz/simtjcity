# Demanda, vehículos y rutas

Destinatario: Spín. Idioma: es-MX. Gemelo en inglés: `../en-US/03-demand-and-vehicles.md`.

> **Convención de lectura.** Cada sección, columna de tabla y oración lleva la etiqueta `[SUMO]` (cómo funciona SUMO, según la documentación oficial) o `[SimTJ City]` (cómo lo usa, renombra o limita este producto). Con frecuencia difieren. Nunca presentes un hecho `[SUMO]` como función de SimTJ City, ni al revés. Lee primero `00-sumo-vs-simtj-city.md`.

## [SUMO] Las tres partes de un vehículo

Un vehículo es un tipo de vehículo (`vType`), una ruta y el vehículo mismo. Los tipos y las rutas se pueden compartir. Si no se da un tipo, SUMO usa uno por defecto.

| Elemento | Significado |
|---|---|
| `vType` | Propiedades físicas y de conducción de una clase de vehículos. |
| `route` | Lista ordenada y conectada de edges. Necesita al menos un edge y cada edge siguiente debe ser alcanzable. |
| `vehicle` | Un vehículo con tipo, ruta y hora de salida (`depart`). |
| `trip` | Un vehículo con solo edge de origen y de destino (`from`, `to`, `via` opcional). SUMO o `duarouter` calcula la ruta más rápida. |
| `flow` | Vehículos o viajes repetidos entre `begin` y `end`, por `vehsPerHour`, `period`, `probability` o `number`. Los ids son `idDelFlujo.númeroCorrido`. |

Los viajes y flujos también pueden ir de una **zona de asignación de tránsito** (TAZ) a otra (`fromTaz`, `toTaz`). SUMO elige entonces los edges de salida y llegada de la lista de edges de la zona.

## [SUMO] Parámetros del tipo de vehículo

Atributos clave de un `vType` y los valores por defecto de SUMO para autos de pasajeros:

| Atributo | Significado | Por defecto |
|---|---|---|
| `length` | Longitud neta del vehículo (m). | 5.0 |
| `minGap` | Espacio vacío que se deja detrás del vehículo de adelante al estar detenido (m). | 2.5 |
| `accel` / `decel` | Aceleración y desaceleración que elige el conductor (m/s²). | 2.6 / 4.5 |
| `maxSpeed` | Velocidad máxima técnica (m/s). | según la clase |
| `sigma` | Imperfección del conductor en [0, 1]. Si es mayor que 0, los conductores varían la velocidad al azar. | 0.5 |
| `tau` | Intervalo de tiempo deseado con el vehículo de adelante (s). | 1.0 |
| `speedFactor` | Factor sobre el límite de velocidad. Por defecto es una distribución normal con media 1 y desviación 0.1; cerca del 95 % de los autos va entre 80 % y 120 % del límite. | distribución |
| `vClass` | La clase abstracta de vehículo: decide qué carriles puede usar. Por defecto `passenger`. | passenger |
| `carFollowModel` | El modelo por defecto es Krauss. Existen otros (IDM, Wiedemann, EIDM y más). | Krauss |

`accel` y `decel` describen lo que el conductor elige en tránsito urbano, no lo máximo que el auto puede hacer.

**[SUMO]** Los valores por defecto dependen de `vClass`. Verificado en SUMO 1.28.0: un tipo sin atributos recibe los valores de auto de pasajeros de arriba (velocidad máxima 55.56 m/s). Un tipo con solo `vClass="bus"` recibe longitud 12 m, `accel` 1.2, `decel` 4.0, velocidad máxima 27.78 m/s y desviación de velocidad 0.

**[SimTJ City]** SimTJ City fija los parámetros por clase de vehículo en una tabla versionada (`VTYPE_DEFAULTS`). El usuario no puede cambiarlos al preparar el tránsito.

## [SimTJ City] Clases de vehículo

La demanda origen-destino acepta `passenger`, `taxi`, `motorcycle`, `delivery`, `truck`, `trailer` y `coach` (y `bicycle` más adelante). **Los autobuses no forman parte de la demanda origen-destino.** Vienen solo de las rutas de transporte, paradas y frecuencias que el usuario edita en el mapa.

La interfaz dice "Tipo de vehículo" para una clase de vehículo.

## [SUMO] Cómo entra un vehículo a la red (inserción)

Un vehículo se inserta a su hora de salida solo si hay espacio: no debe traslaparse con otros vehículos (incluido `minGap`), debe guardar distancia segura con los de adelante y los de atrás, y poder frenar ante intersecciones sin prioridad y paradas próximas. Si no, la inserción se retrasa y se reintenta en cada paso. El retraso queda como `departDelay`. En una red congestionada, los vehículos esperan afuera; el resumen los cuenta como "en espera" (`waiting`).

Los atributos de salida (`departLane`, `departPos`, `departSpeed`) deciden dónde y a qué velocidad arranca un vehículo. La inserción también se limita con `--max-depart-delay` y `--max-num-vehicles` cuando se usan esas opciones.

## [SUMO] Enrutamiento

- Una ruta completa se sigue tal como está.
- Los viajes y flujos sin ruta completa se enrutan por la ruta más rápida según el tiempo de viaje. Sin otros datos, el tiempo de viaje es la longitud del edge dividida entre la velocidad permitida.
- `duarouter` puede añadir aleatoriedad a los tiempos de viaje (`--weights.random-factor`) para que no todos los vehículos tomen el mismo camino.
- Una ruta que cruza un edge que la clase de vehículo no puede usar, o una conexión faltante, es un error. Un viaje sin ruta posible es un **viaje sin ruta** (unroutable trip).
- **[SUMO]** Es posible reenrutar durante la corrida (dispositivos de reenrutamiento, rerouters, TraCI). **[SimTJ City]** SimTJ City enruta la demanda al preparar una revisión de demanda y la verifica de nuevo, reenruta contra la red candidata de una corrida y cuenta lo que no se puede enrutar. Una corrida no esconde viajes descartados.

## [SimTJ City] Cómo SimTJ City construye la demanda sintética (usa herramientas de SUMO, pero los pasos y los nombres son del producto)

Proceso de "Preparar el tránsito" (decisión D-14):

1. El planificador define **lugares** (zonas). Un lugar dentro del área usa los edges dentro de su polígono. Un lugar fuera del área (Surrounding_Zone) usa **calles de entrada o salida** (gateway edges) en el límite del área de estudio.
2. El planificador captura **viajes entre lugares**: vehículos por hora para cada par de lugares, cada tipo de vehículo y una distribución por hora del día (intervalos de tiempo con proporciones).
3. La matriz origen-destino pasa a `od2trips`, que genera viajes individuales. Los viajes enteros por intervalo se calculan con el método del mayor residuo, así que no hay redondeo aleatorio.
4. `duarouter` enruta los viajes. Los viajes sin ruta se cuentan y se listan.
5. El resultado es una **revisión de demanda** inmutable (`demand-...`), con un manifiesto de supuestos, conteos de viajes enrutados y sin ruta, y checksums. Las mismas entradas y la misma semilla dan archivos idénticos byte a byte.

Reglas para repetir al usuario:

- Los volúmenes son **supuestos**. Se etiquetan como **sintéticos**. No son tráfico medido.
- La preparación falla si demasiados viajes no tienen ruta (`DEMAND_UNROUTABLE_THRESHOLD`). La corrección habitual es revisar entradas y salidas y los volúmenes de camiones.
- Un total de viajes por encima del tope (`maxDemandTrips`) se rechaza antes de ejecutar cualquier herramienta de SUMO.
- Los autos de paso (un par origen-destino entre dos lugares fuera del área) cruzan el área de estudio sin empezar ni terminar en ella.
- Para un área de estudio `READY` se crea automáticamente una revisión de demanda por defecto, con supuestos documentados. Un Admin puede reemplazarla. En la interfaz: el tránsito sintético estándar no requiere preparación.

## [SimTJ City] De la revisión de demanda a una corrida

El runner toma los viajes y rutas de la revisión de demanda, aplica el conjunto de cambios de la versión de escenario a la red, **reenruta** los viajes en la red candidata y descarta los viajes sin ruta con un conteo. Las horas de salida de la ventana de demanda se desplazan para que el reloj de la corrida empiece en 0 (una ventana que empieza a las 07:00 pasa a ser el segundo 0 de la corrida). La revisión de demanda nunca se modifica. El desplazamiento de salidas es una desviación de diseño del runner que aún falta ratificar (`containers/sumo-runner/README.md`, D-1); descríbelo como el comportamiento actual, no como una regla establecida.
