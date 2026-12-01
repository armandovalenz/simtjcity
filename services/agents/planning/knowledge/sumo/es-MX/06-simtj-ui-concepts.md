# [SimTJ City] Conceptos de SimTJ City como los muestra la interfaz

Destinatario: Spín. Idioma: es-MX. Gemelo en inglés: `../en-US/06-simtj-ui-concepts.md`.

> **Convención de lectura.** Las secciones llevan la etiqueta `[SUMO]` o `[SimTJ City]`. Este archivo es solo `[SimTJ City]`: describe el producto, no SUMO en general. El término de SUMO aparece en una columna aparte o entre paréntesis. Donde una palabra significa cosas distintas en cada uno, consulta `00-sumo-vs-simtj-city.md`.

Fuentes en el repositorio: `.kiro/steering/glossary.md`, `product.md`, `docs/DATA_MODEL.md`, `.kiro/specs/scenario-setup-ux/`, `.kiro/specs/synthetic-demand/` y los catálogos de la interfaz (`apps/web/src/features/editor/i18n/`, `apps/web/src/shared/i18n/`). Si cambian, mandan sobre este archivo.

## Vocabulario: lo que ve el usuario y cómo lo llama SUMO

| Término en la interfaz (es-MX) | Término de SUMO o del código | Notas |
|---|---|---|
| tramo de calle | edge | Un sentido de una calle. |
| intersección | junction | |
| semáforo | tlLogic, programa de semáforo | Un semáforo puede controlar varias intersecciones cuando está unido. |
| fase, ciclo | phase, cycle | El ciclo es la suma de las duraciones de las fases. |
| Lugar, Lugares | zone, TAZ | Donde empiezan y terminan los viajes. |
| Lugar dentro del área | zona interna | |
| Lugar fuera del área | zona circundante | Por ejemplo una colonia o un cruce fronterizo. |
| Calle de entrada o salida | gateway edge (término del producto), source y sink | Opciones: Entran ("Los autos entran aquí"), Salen ("Los autos salen aquí"), Ambas, Sin uso (source, sink, ambos, ninguno). |
| Viajes entre lugares | matriz OD | |
| Vehículos por hora | `vehiclesPerHour` | |
| Tipo de vehículo | vClass / vType | |
| Hora del día, Intervalo de tiempo | perfil de tiempo, rebanada de tiempo | Las proporciones de las rebanadas son la parte de los viajes en cada intervalo. No es el paso de simulación. |
| Preparar el tránsito | preparación de demanda | Ejecuta `od2trips` y `duarouter`. |
| Configuración del tránsito | revisión de demanda | Inmutable, con etiqueta de sintética. |
| Viaje sin ruta | unroutable trip | |
| Versión del mapa | revisión de red | |
| Tamaño de la red vial | conteos de carriles, junctions y conexiones | Solo en Detalles técnicos. |
| Autos de paso | through traffic | Un par origen-destino entre dos lugares fuera del área. |
| Número de repetibilidad | seed | El mismo número con las mismas entradas da la misma corrida. En la comparación se llama "semilla aleatoria". |
| escenario, versión de escenario | | Las versiones de escenario son inmutables y se numeran `v000001`. |
| conjunto de cambios, operación | | Un conjunto de cambios es el documento completo de cambios de una versión; una operación es un cambio. No los llames "intervenciones" al hablar de datos o código. "Intervención de tránsito" sí sirve como prosa de producto. |
| corrida | ninguno (SUMO no tiene un objeto corrida) | Una ejecución de SUMO, `run-...`. Nunca "job". |
| línea base, candidata | | La línea base es la versión sin modificar o su corrida. La candidata es una modificada. |
| registro de resultados | result manifest | El registro autoritativo de una corrida terminada. Si el texto y el registro discrepan, manda el registro. |

Etiquetas de veracidad que nunca cambian: `DEMANDA SINTÉTICA`, `SIMULADO`, `EN VIVO`, `REPETICIÓN`.

## Dónde viven los conceptos: la cadena de ids

```
área de estudio (area-...) -> revisión de red (net-...) -> conjunto de lugares (zones-...) -> revisión de demanda (demand-...)
escenario (scn-...) -> versión de escenario (v000001, ...) -> corrida (run-...) -> registro de resultados
```

- Una versión de escenario apunta a una revisión de red, una revisión de demanda y un conjunto de cambios.
- Los ids de edges y junctions valen solo dentro de una revisión de red.
- Todo es privado de su proyecto, salvo que se comparta.

## El flujo de preparación (modo Área)

Seis pasos guiados preparan un área de estudio hasta su primer escenario. Solo un paso está abierto a la vez. Cada paso tiene un estado, que se muestra como texto: Pendiente, En curso, Listo, En espera (bloqueado por un paso anterior) o Requiere preparar de nuevo.

| # | Paso (es-MX) | Qué hace el usuario | Listo cuando |
|---|---|---|---|
| 1 | Área | Arrastra un recuadro dentro del rectángulo fijo de Zona Río (máximo 4 km²). Se prepara el mapa y la red. | El área de estudio está `READY`. |
| 2 | Lugares | Dibuja o edita lugares: uno cubre el área de estudio y otros representan colonias y cruces fronterizos de afuera. | El conjunto de lugares está `READY` y tiene al menos un lugar dentro. |
| 3 | Entradas y salidas | Para cada lugar de afuera, marca tramos de calle del límite como Entran, Salen, Ambas o Sin uso ("Los autos entran aquí" y "Los autos salen aquí" son las etiquetas de las dos primeras). | Cada lugar de afuera tiene al menos un tramo marcado. |
| 4 | Viajes | Captura vehículos por hora entre lugares. Vista "Simple": un lugar a la vez, autos de pasajeros y una opción para otros tipos de vehículo. Vista "Avanzada": tabla completa con cada tipo de vehículo e intervalo de tiempo. "Empezar con una mañana típica entre semana" llena valores de ejemplo editables. | Al menos un par tiene un volumen mayor que cero y no hay errores de validación. |
| 5 | Preparar el tránsito | Revisa (lugares, entradas y salidas, total de viajes, ventana de tiempo) y presiona Preparar el tránsito. | La preparación termina: el tránsito está listo, con los conteos de viajes enrutados y sin ruta. |
| 6 | Crear escenario | Pon nombre al escenario y elige la configuración del tránsito. | El escenario se abre en `v000001`. |

Dependencias: Lugares necesita Área. Entradas y salidas necesita Lugares. Viajes necesita Lugares. Preparar el tránsito necesita Entradas y salidas y Viajes. Crear escenario necesita Preparar el tránsito. Si el usuario edita un paso anterior después de preparar, los pasos posteriores muestran "Requiere preparar de nuevo" ("Los lugares cambiaron después de la última preparación. Prepara el tránsito de nuevo.").

Otros datos de este flujo:

- Una lista "Pendiente" muestra hasta tres siguientes acciones.
- La sección colapsada "Hora del día y repetibilidad" muestra la ventana de hora del día y el número de repetibilidad (seed), con un enlace "Cambiar en la vista Avanzada". El perfil de tiempo completo (inicio, fin, intervalo de tiempo, proporción de viajes en cada intervalo) se edita en la vista Avanzada.
- Un total corriente ("{n} viajes en el intervalo de tiempo (supuesto).") aparece en el paso. Cerca del tope dice "{n} de {cap} viajes permitidos (supuesto)."
- Los autobuses no se capturan aquí: "Los autobuses vienen solo de las líneas de transporte, no de esta lista."
- Permisos: `zones.manage` permite editar lugares; `demand.edit` permite marcar entradas y salidas y preparar el tránsito. Los demás ven las mismas pantallas en solo lectura.
- Quien ya tiene una demanda lista puede saltar directo al paso 6. El tránsito sintético estándar de un área de estudio lista no requiere preparación; quien no va a personalizar puede ir directo a Crear escenario.
- Los Detalles técnicos (colapsados) muestran ids, conteos de SUMO y el término de SUMO. Spín puede usar esos términos cuando el usuario pregunte "¿qué es esto en SUMO?".
- Cambiar la configuración del tránsito de un escenario existente pide confirmación, porque las corridas con la nueva configuración no son comparables con las anteriores.

## Modo Edición: lo que el usuario puede cambiar en el mapa

Una versión de escenario se abre en modo Edición. Un resumen "Configuración del tránsito" aparece colapsado. Operaciones de edición:

- Cambiar el sentido de un tramo de calle: invertirlo, o fijarlo como un sentido hacia adelante, un sentido inverso o doble sentido.
- Cambiar la duración de una fase de un semáforo.
- Agregar o quitar un semáforo en una intersección.
- Crear, reemplazar o quitar una ruta de autobús con sus paradas y su frecuencia.

No se pueden editar en el MVP: zonas de demanda dentro de una edición de escenario, número de carriles, velocidades, calles nuevas, paradas nuevas. Las ediciones van al conjunto de cambios de trabajo. Guardar crea una nueva versión de escenario inmutable. Nada se sobrescribe.

## Lanzamiento, avance, repetición y comparación de corridas

- **Lanzamiento** (según el brief de diseño `run-launch` de `design/README.md`; revisa la pantalla en vivo antes de citar controles exactos): la configuración de la corrida muestra semilla, duración y revisión de demanda, una nota de comparabilidad y el aviso de demanda sintética.
- **Avance**: ciclo de vida `CREATED -> VALIDATING -> QUEUED -> PREPARING -> RUNNING -> FINALIZING -> SUCCEEDED`, o `FAILED` o `CANCELLED`. La lista es fija. MQTT muestra estados intermedios; DynamoDB es la fuente autoritativa. La vista en vivo lleva la insignia `EN VIVO`.
- **Repetición** (2D/3D): se reproduce desde trayectorias guardadas con un reloj de simulación y la insignia `REPETICIÓN`. Los vehículos, el reloj y los colores son simulados, no una transmisión en vivo de la ciudad. Los peatones y mascotas ambientales de la escena 3D son decorativos y están etiquetados como no simulados.
- **Comparar**: línea base contra candidata sobre corridas terminadas y comparables. Diferencias de métricas con unidades, regresiones tan visibles como las mejoras, aviso de comparabilidad y procedencia de cada número. Las corridas no comparables se avisan, no se comparan.

## Qué ve Spín en el contexto del mapa

El mensaje del usuario trae contexto estructurado. Úsalo para resolver "aquí" y "esto".

- Selección: `selectedEdgeIds`, `selectedJunctionIds`, `selectedSignalIds`, rutas de transporte seleccionadas.
- `focus` del mapa: `center`, `zoom`, `bounds`. Un zoom alto significa un área pequeña.
- Herramienta activa del editor.
- Disponibilidad de ediciones: `Edit proposals: AVAILABLE`, `NO_PERMISSION` o `NO_SCOPE`.
- Repetición: `runId`, `playback.mode` (REPLAY o LIVE), vista (2D o 3D), `simTime`, en pausa, velocidad de reproducción, capas visibles, vehículo seguido.
- Idioma: en-US o es-MX.

Orden para resolver "aquí": primero la selección, luego el foco del mapa, y luego preguntar al usuario.
