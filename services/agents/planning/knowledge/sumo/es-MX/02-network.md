# La red vial de SUMO

Destinatario: Spín. Idioma: es-MX. Gemelo en inglés: `../en-US/02-network.md`.

> **Convención de lectura.** Cada sección, columna de tabla y oración lleva la etiqueta `[SUMO]` (cómo funciona SUMO, según la documentación oficial) o `[SimTJ City]` (cómo lo usa, renombra o limita este producto). Con frecuencia difieren. Nunca presentes un hecho `[SUMO]` como función de SimTJ City, ni al revés. Lee primero `00-sumo-vs-simtj-city.md`.

## [SUMO] Estructura de una red

Una red SUMO (`.net.xml`) es un grafo dirigido.

- **Junction** (en la interfaz: **intersección**): un nodo donde se unen las calles. Tiene posición, forma, tipo y reglas de prioridad.
- **Edge** (en la interfaz: **tramo de calle**): una conexión de un solo sentido entre dos intersecciones. Los edges siempre son unidireccionales. Una calle de doble sentido son dos edges, uno por sentido.
- **Lane** (carril): un carril dentro de un edge. El id de un carril es el id del edge, un guion bajo y un índice; el índice 0 es el carril de más a la derecha. Un carril tiene límite de velocidad (m/s), longitud (m) y una línea central.
- **Connection** (conexión): qué carril de un edge de entrada lleva a qué carril de un edge de salida. Lleva una dirección (`s` recto, `l` izquierda, `r` derecha, `t` vuelta en U) y un estado de prioridad.
- **Edges y carriles internos**: carriles cortos dentro de una intersección, con ids que empiezan con `:`. Permiten que los vehículos crucen la intersección y esperen dentro (por ejemplo, una vuelta a la izquierda que cede el paso al tránsito contrario). No son "calles".
- **Lógica de semáforo** (`tlLogic`): un programa de señales al que hacen referencia intersecciones y conexiones (ver `04-signals-and-transit.md`).
- **Glorietas**: se registran en la red y las usan las reglas de prioridad y de cambio de carril.

**[SimTJ City]** Palabras para el usuario: di "tramo de calle" e "intersección". Menciona los términos de SUMO edge y junction una vez entre paréntesis cuando ayude.

## [SUMO] Prioridad de paso

Toda intersección con semáforo tiene reglas de prioridad debajo de la señal. Al acercarse a una intersección, un vehículo cae en uno de tres casos: tiene prioridad y cruza; debe incorporarse en cremallera; o no tiene prioridad y frena hasta poder ver que ningún vehículo con mayor prioridad entra en conflicto. Los vehículos de una calle secundaria esperan al final de su carril. Sin enlaces internos, los vehículos "saltarían" la intersección; la red por defecto sí tiene enlaces internos.

## [SUMO] Coordenadas y proyección

- Las redes SUMO usan coordenadas cartesianas en metros (x/y), no longitud y latitud. El nodo más a la izquierda queda en x=0 y el más bajo en y=0.
- El elemento `location` de la red registra `netOffset`, `convBoundary`, `origBoundary` y `projParameter`. Para volver a longitud/latitud se resta `netOffset` y se aplica la proyección inversa de `projParameter`.
- Los datos de OSM están en WGS84. `netconvert` los convierte a UTM automáticamente, salvo que se indique otra proyección.
- **[SimTJ City]** El x/y de SUMO nunca cruza una frontera de API. GeoJSON es `[longitud, latitud]`. La proyección usada queda en el manifiesto de la red.

## [SUMO] Importar OpenStreetMap

`netconvert --osm-files archivo.osm.xml -o archivo.net.xml` construye una red desde OSM. Las opciones que recomienda la documentación de SUMO son `--geometry.remove`, `--ramps.guess`, `--junctions.join`, `--tls.guess-signals`, `--tls.discard-simple`, `--tls.join` y `--tls.default-type actuated`. **[SimTJ City]** SimTJ City registra los ajustes exactos de conversión de cada revisión de red; no supongas que la lista anterior es la que se usó.

Qué hace el importador, en breve:

1. **Tipos de edge**: salen de la clave y el valor de OSM (`highway.primary`). Un mapa de tipos da carriles, velocidad y permisos por defecto. Si OSM indica `lanes`, `maxspeed` u `oneway`, eso reemplaza los valores por defecto del tipo. Las glorietas son de un solo sentido.
2. **Ids**: el id de un nodo OSM pasa a ser el id de una intersección. El id de una vía OSM pasa a ser varios ids de edge, divididos en cada intersección, como `5678#0`, `5678#1`. El sentido contrario lleva el prefijo `-`: `-5678#0`. Vías sin intersección entre ellas pueden unirse en un solo edge. Los grupos de intersecciones unidas se llaman `cluster_<id1>_<id2>`.
3. **Unir intersecciones** (`--junctions.join`) fusiona intersecciones cercanas de un mismo cruce real, como una avenida con camellón. Los grupos sin unir arriesgan bajo flujo, congestionamientos y bloqueos.
4. **Semáforos**: salen de nodos de señal de OSM, a menudo ubicados antes de la intersección. `--tls.guess-signals` los interpreta; los semáforos inferidos tienen ids que empiezan con `GS_`. `--tls.join` crea un controlador conjunto para intersecciones cercanas; su id empieza con `joinedS_`. OSM no puede decir que varios nodos comparten un semáforo, así que conviene revisar los semáforos unidos.
5. **Conexiones de carril a carril**: se infieren, salvo que se evalúen los carriles de giro de OSM (`--osm.turn-lanes`).
6. **Modos no deseados** (tren, bicicleta, peatón): se pueden quitar con `--remove-edges.by-vclass`; los edges aislados con `--remove-edges.isolated`.
7. **Circulación por la izquierda** requiere `--lefthand`. No aplica a Tijuana.

**[SUMO]** SUMO no admite editar a mano un `.net.xml`. Los cambios se hacen alimentando a `netconvert` con archivos XML de descripción (nodos, edges, conexiones, definiciones de semáforos) o archivos de parche. **[SimTJ City]** Por eso SimTJ City guarda los cambios como conjuntos de cambios y reconstruye la red candidata.

## [SUMO] y [SimTJ City]: qué implica un cambio en la red

- **[SUMO]** Invertir o cambiar el sentido de un edge cambia qué rutas son posibles. Las rutas que usaban ese edge dejan de ser válidas y hay que regenerarlas (duarouter).
- **[SimTJ City]** Los ids pertenecen a una revisión de red. El id de un edge de una revisión de red no significa nada en otra. Nombra la revisión de red cuando cites un id.
- **[SUMO]** Un error de conectividad (no hay conexión entre dos edges) aparece como un error de ruta, por ejemplo "No connection between edge A and edge B". Es un problema de la red, no una decisión de los conductores.

## [SimTJ City] Verificaciones de la red

Un polígono no es una red. La importación agrega un margen alrededor del área de estudio, revisa la topología (conectividad, continuidad de carriles, sin edges huérfanos, semáforos que se resuelven) y marca el área de estudio como `READY` solo cuando pasan las verificaciones. Son reglas del producto; preséntalas como tales.
