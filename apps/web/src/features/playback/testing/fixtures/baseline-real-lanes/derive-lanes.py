"""Derive lane geometry for the baseline-real alignment test (task 23.1, requirement 3.5).

The chunk written by `chunk_frames` carries no lane id per vehicle, so the FCD lane of each
vehicle's FIRST frame is derived here: the nearest SUMO lane (internal lanes included) to that
frame, found in the projected network. The output holds only the lanes so found, as lon/lat
polylines converted with the network's own projection (`sumolib` `convertXY2LonLat`).

Run from the repository root (read-only inputs; nothing under fixtures/ or services/ changes):

    R=services/simulation/fixtures/outputs/baseline-real/projects/prj-fixture-zona-rio/runs
    R=$R/run-local-42-d6864ce0/outputs/trajectories-0001.json.gz
    O=apps/web/src/features/playback/testing/fixtures/baseline-real-lanes
    gzip -dc fixtures/zona-rio/reference/network.net.xml.gz > /tmp/net.xml
    uv run python $O/derive-lanes.py /tmp/net.xml $R $O/first-frame-lanes.json
"""

import gzip
import json
import sys

import sumolib

net_path, chunk_path, out_path = sys.argv[1:4]
net = sumolib.net.readNet(net_path, withInternal=True)
chunk = json.load(gzip.open(chunk_path))
vehicles = []
lanes = {}
for vehicle in chunk["vehicles"]:
    t, lon, lat = vehicle["frames"][0][:3]
    x, y = net.convertLonLat2XY(lon, lat)
    lane, dist = min(net.getNeighboringLanes(x, y, 30, includeJunctions=True), key=lambda a: a[1])
    lane_id = lane.getID()
    if lane_id not in lanes:
        lanes[lane_id] = [
            [round(a, 7), round(b, 7)]
            for a, b in (net.convertXY2LonLat(px, py) for px, py in lane.getShape())
        ]
    vehicles.append(
        {
            "vehicleId": vehicle["vehicleId"],
            "firstFrameTimeSeconds": t,
            "laneId": lane_id,
            "derivedDistanceMeters": round(dist, 3),
        }
    )
json.dump(
    {
        "derivedFrom": "nearest SUMO lane to each first frame (the chunk has no FCD lane id)",
        "runId": chunk["runId"],
        "vehicles": vehicles,
        "lanes": lanes,
    },
    open(out_path, "w"),
    separators=(",", ":"),
    sort_keys=True,
)
