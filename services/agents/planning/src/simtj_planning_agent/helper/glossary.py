"""SUMO glossary tool data (pure, static).

Definitions are product vocabulary, not claims about the current network, so they are not
citations. Keys follow ``glossary.md``.
"""

# ruff: noqa: E501
from collections.abc import Mapping
from typing import Final

GLOSSARY: Final[Mapping[str, Mapping[str, str]]] = {
    "edge": {
        "en-US": "A directed network segment in SUMO. The interface shows it as a road segment.",
        "es-MX": "Un segmento dirigido de la red en SUMO. La interfaz lo muestra como tramo de calle.",
    },
    "lane": {
        "en-US": "One traffic lane inside an edge. An edge has one or more lanes in one direction.",
        "es-MX": "Un carril dentro de un edge. Un edge tiene uno o más carriles en un sentido.",
    },
    "junction": {
        "en-US": "A network node where edges meet. The interface shows it as an intersection.",
        "es-MX": "Un nodo de la red donde se unen edges. La interfaz lo muestra como intersección.",
    },
    "traffic light program": {
        "en-US": "The signal plan of a junction: an ordered list of phases that repeats as a cycle.",
        "es-MX": "El plan de semáforo de un junction: una lista ordenada de fases que se repite como ciclo.",
    },
    "phase": {
        "en-US": "One step of a traffic light program, with a duration in seconds.",
        "es-MX": "Un paso de un programa de semáforo, con una duración en segundos.",
    },
    "cycle": {
        "en-US": "The sum of the phase durations of a traffic light program, after which it repeats.",
        "es-MX": "La suma de las duraciones de las fases de un programa de semáforo; luego se repite.",
    },
    "route": {
        "en-US": "In SUMO, the ordered list of edges a vehicle drives. A transit route also has stops.",
        "es-MX": "En SUMO, la lista ordenada de edges que recorre un vehículo. Una ruta de transporte también tiene paradas.",
    },
    "stop": {
        "en-US": "A place on an edge where a transit vehicle halts so passengers can board.",
        "es-MX": "Un lugar en un edge donde un vehículo de transporte se detiene para que suban pasajeros.",
    },
    "headway": {
        "en-US": "The time between two consecutive vehicles of the same transit route.",
        "es-MX": "El tiempo entre dos vehículos consecutivos de la misma ruta de transporte.",
    },
    "network revision": {
        "en-US": "An immutable OSM-derived network build. Edge and junction ids are valid only within one revision.",
        "es-MX": "Una construcción inmutable de la red derivada de OSM. Los ids de edges y junctions solo valen dentro de una revisión.",
    },
    "demand revision": {
        "en-US": "An immutable build of synthetic traffic demand. It is an assumption, not observed traffic.",
        "es-MX": "Una construcción inmutable de demanda sintética. Es un supuesto, no tráfico observado.",
    },
    "seed": {
        "en-US": "The random seed of a run. Runs are comparable only when the seed matches.",
        "es-MX": "La semilla aleatoria de una corrida. Las corridas solo son comparables si la semilla coincide.",
    },
    "run": {
        "en-US": "One SUMO execution. Its output is simulated, never observed congestion.",
        "es-MX": "Una ejecución de SUMO. Su resultado es simulado, nunca congestión observada.",
    },
    "patch set": {
        "en-US": "The change document of a scenario version, made of operations.",
        "es-MX": "El documento de cambios de una versión de escenario, formado por operaciones.",
    },
}

_ALIASES: Final[Mapping[str, str]] = {
    "road segment": "edge",
    "tramo": "edge",
    "carril": "lane",
    "intersection": "junction",
    "intersección": "junction",
    "interseccion": "junction",
    "semáforo": "traffic light program",
    "semaforo": "traffic light program",
    "signal": "traffic light program",
    "tls": "traffic light program",
    "fase": "phase",
    "ciclo": "cycle",
    "ruta": "route",
    "parada": "stop",
    "frecuencia": "headway",
    "semilla": "seed",
    "corrida": "run",
}


def lookup_term(term: str, locale: str) -> dict[str, str] | None:
    """Definition of ``term`` in ``locale``, or ``None`` when the glossary has no such term."""
    key = " ".join(term.lower().split())[:64]
    key = _ALIASES.get(key, key)
    entry = GLOSSARY.get(key)
    if entry is None or locale not in entry:
        return None
    return {"term": key, "definition": entry[locale]}


def known_terms() -> tuple[str, ...]:
    return tuple(sorted(GLOSSARY))
