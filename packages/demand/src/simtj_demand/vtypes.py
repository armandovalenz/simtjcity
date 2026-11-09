"""vTypes writer: one vType per present class from the versioned defaults (12.4).

The file is written through ``canonical_xml``, so ``vtypes.add.xml`` is canonical by construction
(design "Canonical XML": "written directly in canonical form") and shares one serializer with the
trips and routes artifacts.
"""

from collections.abc import Iterable
from xml.etree.ElementTree import Element

from simtj_contracts import VEHICLE_CLASSES, VTYPE_DEFAULTS

from simtj_demand.canonical_xml import canonical_xml


def write_vtypes(classes: Iterable[str]) -> bytes:
    present = set(classes)
    root = Element("additional")
    for name in VEHICLE_CLASSES:
        if name not in present:
            continue
        d = VTYPE_DEFAULTS[name]
        attrs = {"id": name, "vClass": str(d["vClass"])}
        for key in ("length", "maxSpeed", "accel", "decel", "sigma"):
            attrs[key] = repr(float(d[key]))
        root.append(Element("vType", attrs))
    return canonical_xml(root)
