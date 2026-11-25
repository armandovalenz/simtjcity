"""Generate the SimTJ City ambient pedestrian crowd (runs inside Blender).

    blender -b --python generate_people.py -- \
        --spec people.spec.json --mpfb-data <dir> --ual <UAL1_Standard.glb> \
        --out <dir> [--only id,id] [--no-anim]

Everything is a pure function of the spec, the MPFB add-on, the MakeHuman system
assets and the UAL file: there is no randomness and no wall-clock input.

Output per person: <out>/<id>.glb (full quality, 512 px PNG textures) and one
<out>/stats.json with measurements. optimize.mjs then produces the game LOD.
"""

import json
import os
import sys

import bmesh
import bpy
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import footplant  # noqa: E402
import retarget as rt  # noqa: E402


# ---------------------------------------------------------------- arguments
def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    a = {"only": None, "no_anim": False}
    i = 0
    while i < len(argv):
        k = argv[i]
        if k in ("--no-anim", "--no-lock"):
            a[k.lstrip("-").replace("-", "_")] = True
            i += 1
        else:
            a[k.lstrip("-").replace("-", "_")] = argv[i + 1]
            i += 2
    return a


ARGS = parse_args()
SPEC = json.load(open(ARGS["spec"]))
DATA = ARGS["mpfb_data"].rstrip("/") + "/"
OUT = ARGS["out"].rstrip("/") + "/"
os.makedirs(OUT, exist_ok=True)
TEX = SPEC["textureSize"]

from bl_ext.user_default.mpfb.services.humanservice import HumanService  # noqa: E402


# ---------------------------------------------------------------- helpers
def age_to_mpfb(years):
    """MakeHuman macro age: 1 y = 0.0, 11 y = 0.1875, 25 y = 0.5, 90 y = 1.0."""
    pts = [(1.0, 0.0), (11.0, 0.1875), (25.0, 0.5), (90.0, 1.0)]
    for (y0, a0), (y1, a1) in zip(pts, pts[1:], strict=False):
        if years <= y1:
            return a0 + (a1 - a0) * (years - y0) / (y1 - y0)
    return 1.0


def parse_mhmat(path):
    d = {}
    for line in open(path):
        k = line.strip().split(None, 1)
        if len(k) == 2 and not line.startswith(("#", "/")):
            d[k[0]] = k[1]
    return d


def mhmat_in(kind, name):
    """<kind>/<name>/<name>.mhmat, or the only .mhmat in that folder (fedora/fedora.mhmat)."""
    d = f"{DATA}{kind}/{name}/"
    exact = f"{d}{name}.mhmat"
    if os.path.exists(exact):
        return exact
    found = sorted(f for f in os.listdir(d) if f.endswith(".mhmat"))
    if len(found) != 1:
        raise RuntimeError(f"cannot pick a material in {d}: {found}")
    return d + found[0]


def diffuse_of(mhmat_path):
    d = parse_mhmat(mhmat_path)
    t = d.get("diffuseTexture")
    if not t:
        raise RuntimeError(f"no diffuseTexture in {mhmat_path}")
    for c in (os.path.join(os.path.dirname(mhmat_path), t), os.path.join(DATA, t)):
        if os.path.exists(c):
            return c
    raise RuntimeError(f"texture not found: {t} for {mhmat_path}")


_IMG = {}


def get_image(path, kind="color"):
    """Load, box-downscale to TEX px. kind 'hair' -> neutral luminance map so the
    material colour factor sets the hair colour."""
    key = (path, kind)
    if key in _IMG:
        return _IMG[key]
    img = bpy.data.images.load(path, check_existing=False)
    img.alpha_mode = "STRAIGHT"
    img.scale(TEX, TEX)
    if kind in ("hair", "brows"):
        px = np.empty(TEX * TEX * 4, dtype=np.float32)
        img.pixels.foreach_get(px)
        px = px.reshape(-1, 4)
        rgb = px[:, :3]
        lum = rgb @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
        a = px[:, 3]
        w = a > 0.5
        hi = np.percentile(lum[w], 95) if w.any() else 1.0
        n = np.clip(lum / max(hi, 1e-4), 0.0, 1.0)
        px[:, 0] = px[:, 1] = px[:, 2] = n
        img.pixels.foreach_set(px.reshape(-1))
    safe = os.path.basename(path).rsplit(".", 1)[0] + ("-" + kind if kind != "color" else "")
    img.name = safe
    img.pack()
    _IMG[key] = img
    return img


def make_material(name, img=None, tint=(1, 1, 1), alpha=False, roughness=0.85):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = 0.0
    if img is not None:
        t = nt.nodes.new("ShaderNodeTexImage")
        t.image = img
        t.interpolation = "Linear"
        mix = nt.nodes.new("ShaderNodeMix")
        mix.data_type = "RGBA"
        mix.blend_type = "MULTIPLY"
        mix.inputs[0].default_value = 1.0
        mix.inputs[7].default_value = (*tint, 1.0)
        nt.links.new(t.outputs["Color"], mix.inputs[6])
        nt.links.new(mix.outputs[2], bsdf.inputs["Base Color"])
        if alpha:
            nt.links.new(t.outputs["Alpha"], bsdf.inputs["Alpha"])
    else:
        bsdf.inputs["Base Color"].default_value = (*tint, 1.0)
    if alpha:
        m.surface_render_method = "DITHERED"
    m.use_backface_culling = not alpha
    return m


def srgb_to_lin(c):
    return tuple(((x + 0.055) / 1.055) ** 2.4 if x > 0.04045 else x / 12.92 for x in c)


def hex_lin(h):
    h = h.lstrip("#")
    return srgb_to_lin(tuple(int(h[i : i + 2], 16) / 255.0 for i in (0, 2, 4)))


# ---------------------------------------------------------------- build
def make_human(p, height_macro=None):
    hi = HumanService._create_default_human_info_dict()
    m = hi["phenotype"]
    b = p["body"]
    m["gender"] = b["gender"]
    m["age"] = age_to_mpfb(p["ageYears"])
    for k in ("muscle", "weight", "proportions"):
        if k in b:
            m[k] = b[k]
    if height_macro is not None:
        m["height"] = height_macro
    race = p.get("race", {"asian": 0.0, "caucasian": 1.0, "african": 0.0})
    m["race"] = race
    hi["rig"] = SPEC["rig"]
    # Eyes: the low-poly eye mesh (eyes/low-poly). The iris colour is a *material*
    # (eyes/materials/<colour>.mhmat) that we apply ourselves below.
    hi["eyes"] = "low-poly.mhclo"
    hi["eyebrows"] = p.get("brows", "eyebrow001") + ".mhclo"
    hi["eyelashes"] = "eyelashes01.mhclo"
    hi["hair"] = p["hair"]["asset"] + ".mhclo" if p.get("hair", {}).get("asset") else ""
    hi["proxy"] = b["proxy"] + ".proxy"
    hi["clothes"] = [
        c + ".mhclo"
        for c in p["outfit"]["assets"]
        + [p["outfit"]["shoes"]]
        + ([p["outfit"]["hat"]] if p["outfit"].get("hat") else [])
    ]
    hi["skin_mhmat"] = ""
    hi["skin_material_type"] = "NONE"
    hi["eyes_material_type"] = "NONE"
    hi["name"] = p["id"]
    st = HumanService.get_default_deserialization_settings()
    st.update(dict(subdiv_levels=0, scale=0.1))
    return HumanService.deserialize_from_dict(hi, st)


def apply_masks(obj):
    """Bake the MASK (delete-group) modifiers into the mesh. MPFB leaves them as
    modifiers; the glTF exporter ignores modifiers, which is what left skin
    showing through clothes."""
    masks = [m for m in obj.modifiers if m.type == "MASK" and m.vertex_group]
    if not masks:
        return 0
    me = obj.data
    keep = np.ones(len(me.vertices), dtype=bool)
    for m in masks:
        vg = obj.vertex_groups.get(m.vertex_group)
        w = np.zeros(len(me.vertices), dtype=np.float32)
        if vg is not None:
            for v in me.vertices:
                for g in v.groups:
                    if g.group == vg.index:
                        w[v.index] = g.weight
        inside = w > m.threshold
        keep &= (~inside) if m.invert_vertex_group else inside
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.verts.ensure_lookup_table()
    kill = [bm.verts[i] for i in range(len(bm.verts)) if not keep[i]]
    bmesh.ops.delete(bm, geom=kill, context="VERTS")
    bm.to_mesh(me)
    bm.free()
    for m in masks:
        obj.modifiers.remove(m)
    return len(kill)


def split_top_bottom(obj, mode, height):
    """Return per-polygon bool array: True = bottom. Suits are separate shells
    (shirt, trousers/skirt): classify each connected shell by its vertical extent.
    A shell spanning most of the body (coverall) is split at the waist."""
    me = obj.data
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.faces.ensure_lookup_table()
    comp = {}
    cid = 0
    for f in bm.faces:
        if f.index in comp:
            continue
        stack = [f]
        comp[f.index] = cid
        while stack:
            x = stack.pop()
            for e in x.edges:
                for y in e.link_faces:
                    if y.index not in comp:
                        comp[y.index] = cid
                        stack.append(y)
        cid += 1
    bottom = np.zeros(len(bm.faces), dtype=bool)
    waist = 0.53 * height
    stats = {}
    for f in bm.faces:
        stats.setdefault(comp[f.index], []).append(f)
    for faces in stats.values():
        zs = [v.co.z for f in faces for v in f.verts]
        lo, hi = min(zs), max(zs)
        span = (hi - lo) / height
        centre = 0.5 * (lo + hi) / height
        if span > 0.6 or mode == "waist":
            for f in faces:
                z = sum(v.co.z for v in f.verts) / len(f.verts)
                bottom[f.index] = z < waist
        else:
            for f in faces:
                bottom[f.index] = centre < 0.55
    bm.free()
    return bottom


def standing_height(p, macro):
    """Top of the body proxy above the soles, in metres, for a given height macro."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    make_human(p, macro)
    proxy = next(
        o
        for o in bpy.data.objects
        if o.type == "MESH" and o.name.split(".")[-1] == p["body"]["proxy"]
    )
    zs = [v.co.z for v in proxy.data.vertices]
    return max(zs) - min(zs)


def solve_height_macro(p):
    """Bracketed Illinois (regula falsi) search on the MPFB height macro (0..1) for
    body.targetHeightM. Deterministic: fixed bracket, fixed evaluation cap."""
    target = p["body"]["targetHeightM"]
    a, b = 0.0, 1.0
    fa, fb = standing_height(p, a) - target, standing_height(p, b) - target
    if fa >= 0:
        return a, fa + target
    if fb <= 0:
        return b, fb + target
    x, fx, side = b, fb, 0
    for _ in range(10):
        x = (a * fb - b * fa) / (fb - fa)
        fx = standing_height(p, x) - target
        if abs(fx) < 0.003:
            break
        if fx > 0:
            b, fb = x, fx
            if side == -1:
                fa /= 2
            side = -1
        else:
            a, fa = x, fx
            if side == 1:
                fb /= 2
            side = 1
    return round(x, 4), fx + target


def build_person(p):
    macro, _h = solve_height_macro(p)
    if abs(_h - p["body"]["targetHeightM"]) > 0.01:
        raise RuntimeError(
            f"{p['id']}: height {_h:.3f} m misses target {p['body']['targetHeightM']} m"
        )
    bpy.ops.wm.read_factory_settings(use_empty=True)
    _IMG.clear()
    sc = bpy.context.scene
    sc.render.fps = SPEC["fps"]
    base = make_human(p, macro)
    arm = base.parent
    bpy.context.view_layer.update()
    parts = {}
    for o in list(bpy.data.objects):
        if o.type != "MESH" or o == base:
            continue
        n = o.name.split(".")[-1]
        parts[n] = o
    bpy.data.objects.remove(base)
    _zs = [v.co.z for v in parts[p["body"]["proxy"]].data.vertices]
    height = max(_zs) - min(_zs)

    # --- identify parts
    body = parts[p["body"]["proxy"]]
    eyes = (
        parts["low-poly"]
        if "low-poly" in parts
        else next(o for k, o in parts.items() if k.lower().startswith("low"))
    )
    brows = parts[p.get("brows", "eyebrow001")]
    lashes = parts["eyelashes01"]
    hair = parts.get(p["hair"]["asset"]) if p.get("hair", {}).get("asset") else None
    suit = parts[p["outfit"]["assets"][0]]
    shoes = parts[p["outfit"]["shoes"]]
    hat = parts.get(p["outfit"]["hat"]) if p["outfit"].get("hat") else None

    removed = apply_masks(body)
    # shoes and suit may also carry delete groups for other clothes (none today)
    for o in (suit, shoes, hat):
        if o is not None:
            apply_masks(o)

    # --- materials (slot order = join order)
    skin_mhmat = mhmat_in("skins", p["skin"]["asset"])
    mats = {}
    mats["skin"] = make_material(
        "skin",
        get_image(diffuse_of(skin_mhmat)),
        hex_lin(p["skin"].get("tint", "#ffffff")),
        roughness=0.75,
    )
    eye_mhmat = f"{DATA}eyes/materials/{p.get('eyes', 'brown')}.mhmat"
    mats["eyes"] = make_material("eyes", get_image(diffuse_of(eye_mhmat)), roughness=0.3)
    brow_mhmat = mhmat_in("eyebrows", p.get("brows", "eyebrow001"))
    mats["brows"] = make_material(
        "brows",
        get_image(diffuse_of(brow_mhmat), "brows"),
        hex_lin(p["hair"].get("browColor", p["hair"]["color"])),
        alpha=True,
    )
    if hair is not None:
        hair_mhmat = mhmat_in("hair", p["hair"]["asset"])
        mats["hair"] = make_material(
            "hair",
            get_image(diffuse_of(hair_mhmat), "hair"),
            hex_lin(p["hair"]["color"]),
            alpha=True,
            roughness=0.6,
        )
    suit_mhmat = mhmat_in("clothes", p["outfit"]["assets"][0])
    suit_img = get_image(diffuse_of(suit_mhmat))
    mats["top"] = make_material("top", suit_img, hex_lin(p["outfit"].get("topTint", "#ffffff")))
    mats["bottom"] = make_material(
        "bottom", suit_img, hex_lin(p["outfit"].get("bottomTint", "#ffffff"))
    )
    shoe_mhmat = mhmat_in("clothes", p["outfit"]["shoes"])
    mats["shoes"] = make_material(
        "shoes", get_image(diffuse_of(shoe_mhmat)), hex_lin(p["outfit"].get("shoesTint", "#ffffff"))
    )
    if hat is not None:
        hat_mhmat = mhmat_in("clothes", p["outfit"]["hat"])
        mats["hat"] = make_material(
            "hat", get_image(diffuse_of(hat_mhmat)), hex_lin(p["outfit"].get("hatTint", "#ffffff"))
        )

    # top/bottom split: assign per-polygon indices
    bottom = split_top_bottom(suit, p["outfit"].get("split", "shells"), height)

    def assign(obj, slots, per_poly=None):
        obj.data.materials.clear()
        for s in slots:
            obj.data.materials.append(mats[s])
        if per_poly is not None:
            obj.data.polygons.foreach_set("material_index", per_poly.astype(np.int32))
        else:
            obj.data.polygons.foreach_set(
                "material_index", np.zeros(len(obj.data.polygons), dtype=np.int32)
            )

    assign(body, ["skin"])
    assign(eyes, ["eyes"])
    assign(brows, ["brows"])
    assign(lashes, ["brows"])
    if hair is not None:
        assign(hair, ["hair"])
    assign(suit, ["top", "bottom"], bottom)
    assign(shoes, ["shoes"])
    if hat is not None:
        assign(hat, ["hat"])

    objs = (
        [body, eyes, brows, lashes]
        + ([hair] if hair else [])
        + [suit, shoes]
        + ([hat] if hat else [])
    )
    for o in objs:
        me = o.data
        # one UV layer called UVMap
        while len(me.uv_layers) > 1:
            me.uv_layers.remove(me.uv_layers[-1])
        me.uv_layers[0].name = "UVMap"
        me.polygons.foreach_set("use_smooth", np.ones(len(me.polygons), dtype=bool))
        # drop any leftover non-armature modifiers
        for m in list(o.modifiers):
            if m.type != "ARMATURE":
                o.modifiers.remove(m)
        if me.shape_keys:
            o.shape_key_clear()
        o.name = o.name.replace(".", "_")
    # join into a single skinned mesh
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.join()
    person = bpy.context.view_layer.objects.active
    person.name = p["id"]
    person.data.name = p["id"]
    arm.name = p["id"] + "_rig"
    arm.data.name = p["id"] + "_rig"
    # only keep vertex groups that name a bone (drops helper groups such as "Delete.*")
    bones = {b.name for b in arm.data.bones}
    for vg in list(person.vertex_groups):
        if vg.name not in bones:
            person.vertex_groups.remove(vg)
    return (
        person,
        arm,
        dict(
            masked_body_vertices=removed,
            height_m=round(height, 3),
            height_macro=macro,
            target_height_m=p["body"]["targetHeightM"],
            slots=[m.name for m in person.data.materials],
        ),
    )


# ---------------------------------------------------------------- run
def run():
    people = SPEC["people"]
    if ARGS["only"]:
        want = ARGS["only"].split(",")
        people = [p for p in people if p["id"] in want]
    stats = {}
    for p in people:
        person, arm, info = build_person(p)
        if not ARGS["no_anim"]:
            clips = [
                (c["source"], c["name"], c.get("timeScale", 1.0))
                for c in SPEC["clips"]
                if p["ageGroup"] in c["groups"]
            ]
            res = rt.retarget(
                arm,
                ARGS["ual"],
                clips,
                height_m=info["height_m"],
                ik=True,
                lock=not ARGS.get("no_lock"),
                hide_objects=[person],
            )
            info["clips"] = {}
            for name, r in res.items():
                m = footplant.measure(
                    r["samples"],
                    SPEC["fps"],
                    info["height_m"],
                    fwd_axis=(0.0, -1.0),
                )
                lo, hi = footplant.crossing_check(r["samples"], fwd_axis=(0.0, -1.0))
                info["clips"][name] = dict(
                    durationSeconds=round((r["frames"] - 1) / SPEC["fps"], 4),
                    frames=r["frames"],
                    nativeSpeedMps=m["speed_mps"],
                    maxStanceDriftCm=m["max_drift_cm"],
                    ballDriftCm=m["ball_drift_cm"],
                    ankleDriftCm=m["ankle_drift_cm"],
                    stanceWindows=m["stance_windows"],
                    # signed: negative would mean the legs cross
                    minAnkleSeparationM=lo,
                    seamPoseErrorRad=round(r["seam_pose_error"], 6),
                    seamPelvisErrorM=round(r["seam_pelvis_error_m"], 6),
                    sourceSeamPoseErrorRad=round(r["seam_pose_error_source"], 6),
                )
        # export
        for o in bpy.data.objects:
            o.select_set(False)
        bpy.ops.export_scene.gltf(
            filepath=f"{OUT}{p['id']}.glb",
            export_format="GLB",
            export_animation_mode="NLA_TRACKS",
            export_apply=False,
            export_def_bones=True,
            export_vertex_color="NONE",
            export_image_format="AUTO",
            export_yup=True,
            export_cameras=False,
            export_lights=False,
            export_extras=False,
            export_optimize_animation_size=True,
            export_force_sampling=True,
        )
        stats[p["id"]] = info
        print("PERSON_DONE", p["id"], json.dumps(info.get("clips", {}).get("Walk", {})))
    path = f"{OUT}stats{'-' + ARGS['only'].replace(',', '_') if ARGS['only'] else ''}.json"
    json.dump(stats, open(path, "w"), indent=1, sort_keys=True)


run()
