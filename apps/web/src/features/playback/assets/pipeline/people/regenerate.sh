#!/usr/bin/env bash
# Regenerate the SimTJ City crowd: Blender build -> game LOD -> people/ dir.
#
#   MPFB_DATA=<dir> UAL_GLB=<file> BLENDER=<blender> ./regenerate.sh [out_dir]
#
# MPFB_DATA : the MPFB user data dir after installing makehuman_system_assets_cc0.zip
#             (contains clothes/ eyes/ hair/ skins/ proxymeshes/ ...)
# UAL_GLB   : Universal Animation Library[Standard]/Unreal-Godot/UAL1_Standard.glb
# (--factory-startup is not used: it disables extensions, so MPFB would not load.)
# BLENDER   : Blender 5.2.2 with MPFB 2.0.18 installed in the extension repo user_default
#             (set BLENDER_USER_CONFIG / BLENDER_USER_EXTENSIONS if MPFB lives in a custom repo)
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:-$here/../../people}"
work="$(mktemp -d "${TMPDIR:-/tmp}/simtj-people-XXXXXX")"
: "${MPFB_DATA:?set MPFB_DATA}" "${UAL_GLB:?set UAL_GLB}"
BLENDER="${BLENDER:-blender}"

"$BLENDER" -b -noaudio --python-exit-code 1 \
  --python "$here/generate_people.py" -- \
  --spec "$here/people.spec.json" --mpfb-data "$MPFB_DATA" --ual "$UAL_GLB" --out "$work"
if [ ! -d "$here/node_modules" ]; then (cd "$here" && npm ci --no-audit --no-fund); fi
node "$here/optimize.mjs" --in "$work" --out "$out" --spec "$here/people.spec.json"
# measure what ships: foot drift, leg crossing and loop seams from the GLB animation itself
node "$here/sample_glb.mjs" "$out" "$work/shipped-samples.json" 2
python3 "$here/verify_shipped.py" "$out" "$work/shipped-samples.json" | tee "$work/verify.txt" | tail -1
echo "work dir (full-quality GLBs + stats.json): $work"
