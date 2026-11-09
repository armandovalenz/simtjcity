"""O-format writer for od2trips (design "O-format writer", 15.1)."""

from collections import defaultdict
from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from simtj_contracts import VEHICLE_CLASSES, DemandRequest

from simtj_demand.allocation import cell_trip_total, slice_allocation, slice_bounds


@dataclass(frozen=True)
class OdFile:
    vehicle_class: str
    slice_index: int
    file_name: str
    content: bytes


def _hm(seconds: int) -> str:
    if seconds % 60:
        raise ValueError("O-format times must be whole minutes")
    minutes = seconds // 60
    return f"{minutes // 60}.{minutes % 60:02d}"


def write_o_matrix(begin_s: int, end_s: int, rows: Sequence[tuple[str, str, int]]) -> bytes:
    lines = [
        "$OR;D2",
        "* From-Time  To-Time",
        f"{_hm(begin_s)} {_hm(end_s)}",
        "* Factor",
        "1.00",
    ]
    for origin, destination, count in sorted(rows, key=lambda r: (r[0], r[1])):
        lines.append(f"{origin} {destination} {int(count)}")
    return ("\n".join(lines) + "\n").encode("ascii")


def plan_od_files(req: DemandRequest, aliases: Mapping[str, str]) -> tuple[OdFile, ...]:
    """Per class present and per slice, the non-zero Slice_Allocation counts of its cells."""
    profile = req.time_profile
    window = profile.time_window
    bounds = slice_bounds(profile)
    shares = list(profile.slice_shares)
    per_class: dict[str, dict[int, dict[tuple[str, str], int]]] = defaultdict(
        lambda: defaultdict(lambda: defaultdict(int))
    )
    for cell in req.od_matrix:
        total = cell_trip_total(cell.vehicles_per_hour, window)
        counts = slice_allocation(total, shares)
        key = (aliases[cell.origin_zone_id], aliases[cell.destination_zone_id])
        for k, count in enumerate(counts):
            if count:
                per_class[cell.vehicle_class][k][key] += count
    files: list[OdFile] = []
    for vehicle_class in VEHICLE_CLASSES:
        for k in sorted(per_class.get(vehicle_class, {})):
            rows = [(o, d, n) for (o, d), n in per_class[vehicle_class][k].items()]
            begin, end = bounds[k]
            files.append(
                OdFile(
                    vehicle_class=vehicle_class,
                    slice_index=k,
                    file_name=f"od-{vehicle_class}-{k:03d}.txt",
                    content=write_o_matrix(begin, end, rows),
                )
            )
    return tuple(files)
