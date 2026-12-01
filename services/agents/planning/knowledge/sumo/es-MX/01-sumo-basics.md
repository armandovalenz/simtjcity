# Fundamentos de SUMO

Destinatario: Spín, el asistente de IA de SimTJ City. Idioma: es-MX. Gemelo en inglés: `../en-US/01-sumo-basics.md`.

> **Convención de lectura.** Cada sección, columna de tabla y oración lleva la etiqueta `[SUMO]` (cómo funciona SUMO, según la documentación oficial) o `[SimTJ City]` (cómo lo usa, renombra o limita este producto). Con frecuencia difieren. Nunca presentes un hecho `[SUMO]` como función de SimTJ City, ni al revés. Lee primero `00-sumo-vs-simtj-city.md`.

## [SUMO] Qué es SUMO

SUMO ("Simulation of Urban MObility") es un simulador de tránsito de código abierto, microscópico y multimodal. Microscópico significa que cada vehículo se modela por separado: tiene su propia ruta y se mueve de forma individual por la red. El movimiento es continuo en el espacio y discreto en el tiempo.

**[SimTJ City]** SimTJ City usa SUMO para ejecutar una **corrida**: una ejecución de SUMO sobre una versión de escenario. SimTJ City fija una sola versión de SUMO (1.28.0 al escribir esto). Todo lo que SUMO produce en SimTJ City es **simulado**, nunca tráfico observado.

## [SUMO] Qué necesita una simulación de SUMO (columna derecha: [SimTJ City])

| Entrada | Archivo SUMO | En SimTJ City |
|---|---|---|
| Red vial | `.net.xml` | La revisión de red del área de estudio, con el conjunto de cambios de la versión de escenario aplicado. |
| Demanda de tránsito | `.rou.xml` (tipos de vehículo, rutas, viajes, flujos) | La revisión de demanda (sintética) más los flujos de autobuses de las rutas de transporte. |
| Definiciones adicionales | `.add.xml` ("additional files"): programas de semáforos, paradas de autobús, salidas | Las genera el runner en cada corrida. |
| Configuración | `.sumocfg` | La genera el runner. Lista cada archivo de entrada con su checksum. |

El orden de carga importa: SUMO lee la red, luego los archivos adicionales y luego los archivos de rutas. Los tipos de vehículo y las rutas con nombre deben definirse antes de los vehículos que los usan. Los vehículos, viajes y flujos de un archivo de rutas deben ir ordenados por hora de salida.

## [SUMO] Tiempo y ciclo de pasos

- El tiempo de simulación va en segundos. Por defecto un paso dura 1 segundo (`--step-length`, rango documentado de 0.001 a 1.0; valores mayores funcionan técnicamente, pero los modelos de seguimiento no están probados por encima de 1). **[SimTJ City]** SimTJ City corre con pasos de 1 segundo.
- La simulación empieza en `begin` (por defecto 0) y termina en `end`, o cuando todos los vehículos terminan si no hay `end`. **[SimTJ City]** SimTJ City fija `begin` en 0 y `end` en la duración de la corrida.
- En cada paso SUMO inserta los vehículos en espera, mueve cada vehículo con su modelo de seguimiento de vehículo, aplica cambios de carril y reglas de prioridad, y actualiza los semáforos.
- El método de integración por defecto es Euler (velocidad constante dentro del paso). El método balístico (aceleración constante dentro del paso) es opcional.
- **[SimTJ City]** El runner inicia un proceso `sumo` y lo avanza con TraCI en lotes. SUMO mismo escribe los archivos de salida.

## [SUMO] Aleatoriedad y reproducibilidad

- SUMO usa un generador Mersenne Twister. La semilla por defecto es 23423. La `seed` de una corrida la define.
- Con la misma versión de SUMO, las mismas entradas y la misma semilla, se espera el mismo resultado, también entre plataformas. Excepciones conocidas: la opción `--random` (semilla nueva cada vez) y diferencias entre versiones de la biblioteca Proj al convertir coordenadas.
- Fuentes de aleatoriedad en una corrida: la imperfección del conductor (`sigma` del modelo de seguimiento), el factor de velocidad de cada vehículo, atributos de salida aleatorios y flujos aleatorios. Todas siguen la semilla.
- **[SimTJ City]** Consecuencia: dos corridas son comparables solo si coinciden la revisión de red, la revisión de demanda, la semilla, la duración y la versión de SUMO. Una sola semilla es una limitación que hay que decir; no muestra la variación entre semillas.
- **[SimTJ City]** En la interfaz la semilla se llama "número de repetibilidad" en el flujo de preparación y "semilla aleatoria" en la tabla avanzada de viajes y en la comparación.

## [SUMO] Programas del paquete SUMO que importan aquí (columna derecha: [SimTJ City])

| Programa | Qué hace | Dónde lo encuentra SimTJ City |
|---|---|---|
| `sumo` | El simulador sin ventana. | La corrida en la tarea de Fargate. |
| `netconvert` | Convierte OSM y otros mapas a una red SUMO, y construye la lógica de intersecciones y semáforos. | Importación de la red y aplicación de conjuntos de cambios. |
| `od2trips` | Convierte una matriz origen-destino en viajes individuales. | Preparación del tránsito. |
| `duarouter` | Calcula rutas para viajes (ruta más rápida) y puede perturbar los pesos. | Preparación del tránsito y reenrutamiento tras un cambio de red. |
| `sumolib` | Biblioteca de Python para leer redes y salidas. | Runner y constructor de demanda. |
| `traci` / `libsumo` | Interfaz de control en Python de una simulación en marcha. `libsumo` es la variante rápida dentro del proceso. | El runner avanza la simulación. |
| `netedit`, `sumo-gui` | Editor gráfico y visor. | SimTJ City no los usa. |

## [SUMO] y [SimTJ City]: límites que hay que recordar

- **[SUMO]** SUMO es un modelo. Los resultados dependen de la red, la demanda y los parámetros del modelo. **[SimTJ City]** La demanda de SimTJ City es sintética, así que una corrida dice qué hace el modelo con esos supuestos, no qué pasa en la ciudad.
- **[SUMO]** SUMO no entrega por sí mismo un valor de "congestión". **[SimTJ City]** En SimTJ City la congestión se deriva de la ocupación por tramo de calle (ver `05-outputs-and-metrics.md`).
