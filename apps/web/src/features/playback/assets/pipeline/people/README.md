# Ambient people pipeline

Generates the SimTJ City ambient pedestrian set in `../../people/` from CC0 inputs.
The app draws these files as ambient pedestrians in the 3D replay (Requirement 25 of
`.kiro/specs/3d-playback`). They are decoration, labelled "not simulated", not observed people.

After any change to a shipped model, run `node catalog.mjs` here and then Prettier on its outputs. It
measures the shipped GLBs and rewrites `packages/playback/src/vehicle-models-data.ts`,
`packages/playback/src/pedestrian-people-data.ts` and `../../models.manifest.json` (bytes and SHA-256).

## Inputs (exact versions)

| Input                                                         | Version                                                     | File                              | SHA-256                                                            |
| ------------------------------------------------------------- | ----------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------ |
| Blender                                                       | 5.2.2 LTS, build hash `d13f752e3b9c` (2026-09-15)           | —                                 | —                                                                  |
| MPFB2 add-on (GPL-3.0 code; output is not covered by the GPL) | 2.0.18, build info 20261010                                 | `mpfb-2.0.18.zip`                 | `c075b3e9b94b8e5556a5f03f4653602d02ea306de08126e8f55ed6dee28a2dad` |
| MakeHuman system assets (CC0)                                 | `makehuman_system_assets_cc0` pack, the 2020 CC0 release    | `makehuman_system_assets_cc0.zip` | `b542127a8e25547c7c29c19f2d1d2adb9a664c80396ecd694095dbc8028a0107` |
| Quaternius Universal Animation Library (CC0)                  | UAL1 Standard (free tier), `Unreal-Godot/UAL1_Standard.glb` | `ual-standard.zip`                | `cc73fc4e495b82958207316596317a3f40b9fa38065bde1027937452da537724` |
| Node                                                          | 24 (`.nvmrc`)                                               | —                                 | —                                                                  |
| npm packages                                                  | exact pins in `package.json`, locked in `package-lock.json` | —                                 | —                                                                  |

The same hashes are recorded in `people.spec.json` → `inputs`.
Sources: MPFB https://static.makehumancommunity.org/mpfb.html, system assets
https://static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html,
UAL https://quaternius.itch.io/universal-animation-library. Licence evidence is in
`../../licenses/` (`mpfb-makehuman.txt`, `mpfb2-LICENSE*.md`,
`quaternius-universal-animation-library-*`).

## One command

```bash
MPFB_DATA=<mpfb user data dir> UAL_GLB=<path to UAL1_Standard.glb> ./regenerate.sh
```

`MPFB_DATA` is the MPFB user data directory after the system asset pack is
installed (it holds `clothes/`, `eyes/`, `hair/`, `skins/`, `proxymeshes/`).
Blender must have MPFB 2.0.18 installed in the `user_default` extension repo; with a
custom location set `BLENDER_USER_CONFIG` and `BLENDER_USER_EXTENSIONS`. One-time
setup used here:

```bash
export BLENDER_USER_CONFIG=$PWD/bl/config BLENDER_USER_EXTENSIONS=$PWD/bl/extensions
blender -b --command extension repo-add --clear-all --name user_default --directory "$BLENDER_USER_EXTENSIONS/user_default" user_default
blender -b --command extension install-file -r user_default --enable mpfb-2.0.18.zip
# then install makehuman_system_assets_cc0.zip through MPFB (System → Load pack), or
# unzip it into $BLENDER_USER_EXTENSIONS/.user/user_default/mpfb/data/
```

A full run took about 9 minutes on an Apple M-series laptop with two runs sharing
the machine (the Blender stage dominates; a run alone was not timed after the last
changes). It writes 28 GLBs and `people.manifest.json` into `../../people/`.

## Files

| File                                         | Role                                                                                                                                                                                                                                                                                                                                                           |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `people.spec.json`                           | The crowd: one entry per person (sex, age, target height, weight, race mix, skin, eyes, hair asset and colour, outfit, shoes, hat, tints), the clips, the LOD budgets, and the input hashes. Edit this to change the crowd.                                                                                                                                    |
| `generate_people.py`                         | Blender script. Builds each person with MPFB, bakes the clothing delete groups into the body, assigns material slots, joins into one skinned mesh, retargets the clips, measures foot planting, exports a GLB per person plus `stats.json`.                                                                                                                    |
| `retarget.py`                                | UAL → MPFB `game_engine` rig retarget: FK rotation transfer, in-place pelvis, two-bone leg IK, stance foot lock, ground alignment.                                                                                                                                                                                                                             |
| `footplant.py`                               | Stance detection, foot-drift measurement and the foot-lock corrections. Pure Python.                                                                                                                                                                                                                                                                           |
| `test_footplant.py`                          | pytest + hypothesis tests for `footplant.py` (run by path, see below).                                                                                                                                                                                                                                                                                         |
| `sample_glb.mjs`, `verify_shipped.py`        | Independent check on the shipped files: evaluates the GLB animation (glTF node tree, the file's own LINEAR/slerp samplers, 2 samples per key) and measures foot drift, leg crossing and loop seams. `regenerate.sh` runs it last and fails if Walk or WalkSlow stance drift exceeds 2 cm, the legs cross, or a seam jumps more than the largest ordinary step. |
| `optimize.mjs`                               | Game LOD with glTF-Transform 4.5.1 and meshoptimizer 1.3.0: per-slot triangle budgets, uint16 skin weights, 512 px WebP, manifest with sizes and hashes.                                                                                                                                                                                                       |
| `inspect.mjs`                                | Prints primitives, textures and clips of GLB files.                                                                                                                                                                                                                                                                                                            |
| `preview/preview.mjs`, `preview/viewer.html` | Review renders (three.js in headless Chromium, software GL): line-up, faces, street mock, walk strip, QA extremes. Supporting material only.                                                                                                                                                                                                                   |
| `regenerate.sh`                              | The one command.                                                                                                                                                                                                                                                                                                                                               |

## What each GLB contains

- One skinned mesh, one skin (53 joints, MPFB `game_engine` rig, root bone `Root`).
- Material slots by name, so colours can vary per instance: `skin`, `eyes`,
  `brows` (eyebrows and eyelashes), `hair` (absent on bald people), `top`,
  `bottom`, `shoes`, `hat` (only p26 and p28). `top` and `bottom` share the suit
  texture; the suit mesh is split per connected shell (shirt vs trousers or skirt).
  Hair and brows are alpha-masked (cutoff 0.5) and double-sided.
- Clips: `Walk` (1.333 s loop, 32 frames), `Idle` (2.5 s loop) for everyone, plus
  `WalkSlow` (UAL Walk_Loop resampled at 0.8× speed, 1.667 s, 40 frames, solved
  and foot-locked on its own) for children and elders. All clips are
  in place: the root never translates. Play `Walk` at the person's measured
  `nativeSpeedMps` (manifest) to avoid foot sliding; scale playback rate with
  ground speed.
- Forward is glTF +Z (Blender −Y), up +Y, metres, feet on y = 0.

## Method notes

**Eyes.** MPFB's `eyes` body part is the low-poly eye mesh (`eyes/low-poly`); the
iris colour is a separate material in `eyes/materials/<colour>.mhmat`. The earlier
throwaway script passed a material name (`brown.mhclo`) as the eye mesh, so no eyes
loaded. The pipeline loads the mesh and applies the iris texture itself.

**Skin patches at hems.** MPFB hides the body under clothes with MASK modifiers on
delete groups. A skinned glTF export runs with "apply modifiers" off (applying
them would also bake the armature), so the MASK modifiers were ignored and the full
body was exported and showed through hems. The
pipeline deletes those vertices from the body mesh before joining
(`apply_masks`). Body under clothing no longer exists, so it cannot poke through;
the remaining risk is only at mask borders (hem, collar, cuff), checked in
`qa-extremes.png`.

**Heights.** MPFB's height macro interacts with age, so children and teens come
out short at the default. Each person has `body.targetHeightM`; the generator
solves the height macro with a bracketed regula falsi (fixed bracket and iteration
cap, so it is deterministic) and fails the build if it misses by more than 1 cm.

**Walk.** UAL `Walk_Loop` is already in place (root fixed). The retarget removes
any residual horizontal pelvis travel over the loop and keeps vertical bob and
lateral sway. Leg IK reaches the UAL ankle position relative to the pelvis, scaled
by the pelvis-height ratio, with the knee pole from the UAL knee. A second pass
pins each stance ball of foot to the ideal planted point (constant ground speed,
no lateral motion, constant height). The lock is full over the whole stance
window and is released over 2 swing frames on each side, so no stance frame is
partly locked. Foot orientation comes from FK. Every output frame is a solved
key (a time scale resamples the source at fractional frames), so the exporter
never interpolates between keys. Loops close exactly: any mismatch between the
source's last and first pose (UAL `Idle_Loop` ends 0.39° off its start) is spread
linearly over the cycle. No leg crossing: `minAnkleSeparationM` is the smallest
signed lateral ankle gap over the cycle (negative would mean crossing).

**Bug found while measuring.** Clips retargeted after the first one had a stale
frame 0: the target's earlier NLA tracks were evaluated on the first depsgraph
update after a frame change and overwrote the solved pose. The retarget now
disables NLA on the target while solving a clip. This had shrunk the WalkSlow
foot-lock windows to 6 of 20 frames (3.5 cm drift) before the fix.

**Foot drift metric** (`footplant.measure`). Stance = ball of foot within
1.6 cm × (height / 1.75 m) of its lowest point. Ground speed v is fitted by least
squares over all stance windows. Drift = largest horizontal (forward plus lateral)
distance between the stance point and where it would be if planted, per window.
Reported separately for the ball of foot (all stance frames, including heel-off)
and the ankle (flat-foot frames only). `stats.json` and the manifest carry the
solver's numbers at key rate; `verify_shipped.py` repeats the measurement on the
shipped GLBs at twice the key rate, which includes interpolation between keys.

Tests: `uv run pytest apps/web/src/features/playback/assets/pipeline/people/test_footplant.py`
(the root `testpaths` does not include this directory, so run it by path).

**LOD.** meshoptimizer `simplifyWithAttributes` with UV weight 2.0, max relative
error 0.03. `LockBorder` on skin and clothing keeps the masked body border and the
hems in place; hair cards are simplified unlocked (with `LockBorder` they barely
reduce and look patchy). Skin weights are quantised to normalised uint16 with
largest-remainder rounding so each vertex's four weights sum to exactly 65535.

**Determinism.** No randomness or timestamps in either stage. The build was run
twice into separate directories and the bytes compared: all 28 GLBs, the manifest
and the Blender-stage `stats.json` were identical. Per-file SHA-256 values are in
`../../people/people.manifest.json`.

## Not available

- **Wheelchair users:** neither the MakeHuman system assets nor the UAL free tier
  ships a wheelchair mesh or a wheelchair animation, and no CC0 wheelchair was
  sourced, so none are included.
- **Separate tops, bottoms and dresses:** the system assets ship whole suits only
  (casual, elegant, sport, work). The pipeline splits each suit into `top` and
  `bottom` slots by mesh shell so they can be coloured separately; it cannot mix
  a top from one suit with a bottom from another.
