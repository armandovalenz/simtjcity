"""Retarget Quaternius Universal Animation Library (UAL) clips onto the MPFB
`game_engine` rig, in place, with a corrective two-bone foot IK pass.

Runs inside Blender (bpy). Imported by generate_people.py.

Method
------
1. FK: for every mapped bone, the world-space rotation change of the UAL bone
   relative to the UAL A_TPose is applied to the MPFB bone rest orientation.
   Arm and hand bones are additionally re-aimed so the bone Y axis follows the
   UAL bone direction, because the two rigs rest in different arm poses.
2. Root motion: the UAL clips are already in place (root bone stays at the
   origin); the retargeter still removes any residual horizontal pelvis
   drift (linear trend over the loop) so a clip can never translate the body.
   Pelvis height change and lateral sway ("hip bob") are kept, scaled by the
   pelvis-height ratio between the two rigs.
3. Foot IK: the ankle target is the UAL ankle position relative to the UAL
   pelvis, scaled by the pelvis-height ratio, then added to the retargeted
   pelvis. A two-bone solve (thigh, calf) reaches it with the knee pole taken
   from the UAL knee. Foot orientation is restored from the FK pass. This keeps
   stance feet moving at the constant ground speed of the source clip instead
   of drifting with proportion differences between the rigs.
4. Foot lock: stance ball-of-foot positions are pinned to the ideal planted point
   (constant ground speed, no lateral drift, constant height). The lock is full
   over the whole stance window and fades out over 2 swing frames on each side.
5. Ground alignment: one constant vertical offset per clip puts the lowest
   planted ball of foot at the rest-pose ball height (feet touch the ground).
"""

import math
import os
import re

import bpy
import footplant
from mathutils import Matrix, Quaternion, Vector

ARM_RE = re.compile(r"(clavicle|upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)")


def _set_action(ad, act, frame):
    """Evaluate `act` at a (possibly fractional) frame.

    After switching actions Blender does not re-evaluate the pose if the scene is
    already on the requested frame, so step to a different frame first."""
    whole = math.floor(frame)
    if ad.action != act:
        ad.action = act
        ad.action_slot = act.slots[0]
        bpy.context.scene.frame_set(int(whole) + 1)
    bpy.context.scene.frame_set(int(whole), subframe=float(frame - whole))
    bpy.context.view_layer.update()


def _fcurves(action):
    """F-curves of a layered (Blender 4.4+) or legacy action."""
    if hasattr(action, "layers") and action.layers:
        out = []
        for layer in action.layers:
            for strip in layer.strips:
                for slot in action.slots:
                    cb = strip.channelbag(slot)
                    if cb is not None:
                        out.extend(cb.fcurves)
        return out
    return list(getattr(action, "fcurves", []))


def import_ual(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]
    src = [o for o in new if o.type == "ARMATURE"][0]
    return src, new


def retarget(tgt, ual_path, clips, height_m=1.75, ik=True, lock=True, hide_objects=()):
    """clips: list of (ual_action_name, output_name, time_scale).
    Returns {output_name: dict(samples=[...], duration_s=..., frames=...)} where
    samples hold world positions of ball/foot bones for measurement.
    """
    # Hide the skinned meshes while we pose: depsgraph updates are then cheap.
    hidden = []
    for o in hide_objects:
        hidden.append((o, o.hide_viewport))
        o.hide_viewport = True

    src, new = import_ual(ual_path)
    sad = src.animation_data or src.animation_data_create()
    names = {c[0] for c in clips} | {"A_TPose"}
    acts = {a.name: a for a in bpy.data.actions if a.name in names}
    smap = {b.name.lower(): b.name for b in src.data.bones}
    pairs = [
        (b.name, smap[b.name.lower()])
        for b in tgt.data.bones
        if b.name.lower() in smap and b.name.lower() != "root"
    ]
    pairs.sort(key=lambda p: len(tgt.data.bones[p[0]].parent_recursive))

    def wrot(arm, n):
        return (arm.matrix_world @ arm.pose.bones[n].matrix).to_3x3().normalized()

    def whead(arm, n):
        return arm.matrix_world @ arm.pose.bones[n].head

    _set_action(sad, acts["A_TPose"], acts["A_TPose"].frame_range[0])
    ref = {s: wrot(src, s) for _, s in pairs}
    ref_pelvis = whead(src, "pelvis").copy()
    for pb in tgt.pose.bones:
        pb.matrix_basis = Matrix()
    bpy.context.view_layer.update()
    tgt_pelvis_h = (tgt.matrix_world @ tgt.pose.bones["pelvis"].head).z
    scale = tgt_pelvis_h / ref_pelvis.z
    rest_ball_z = min((tgt.matrix_world @ tgt.pose.bones[n].head).z for n in ("ball_l", "ball_r"))
    trest = {
        t: (tgt.matrix_world @ tgt.data.bones[t].matrix_local).to_3x3().normalized()
        for t, _ in pairs
    }
    Rinv = tgt.matrix_world.to_3x3().inverted()
    tad = tgt.animation_data or tgt.animation_data_create()
    for t, _ in pairs:
        tgt.pose.bones[t].rotation_mode = "QUATERNION"

    # leg lengths of the target (rest pose)
    def leg_len(side):
        h = whead(tgt, f"thigh_{side}")
        k = whead(tgt, f"calf_{side}")
        a = whead(tgt, f"foot_{side}")
        return (k - h).length, (a - k).length

    L = {s: leg_len(s) for s in ("l", "r")}

    def aim(pb, new_dir_world, keep_roll_from=None):
        """Rotate pose bone so its Y axis points along new_dir_world (shortest arc)."""
        m = tgt.matrix_world @ pb.matrix
        cur_dir = m.to_3x3().col[1].normalized()
        q = cur_dir.rotation_difference(new_dir_world.normalized())
        rot = q.to_matrix() @ m.to_3x3()
        M = (Rinv @ rot).to_4x4()
        M.translation = pb.matrix.translation
        pb.matrix = M
        bpy.context.view_layer.update()

    out = {}
    for sname, dname, tscale in clips:
        sa = acts[sname]
        # Earlier clips already sit in NLA tracks on the target. Evaluate without them,
        # or the first depsgraph update after a frame change overwrites the solved pose.
        tad.use_nla = False
        f0, f1 = int(sa.frame_range[0]), int(sa.frame_range[1])
        # Output frames are whole scene frames. A time scale s plays the source at
        # s x speed: output frame i samples source frame f0 + i * s, so every exported
        # frame is a solved key (no resampling between keys by the exporter).
        n_out = round((f1 - f0) / tscale)
        if abs(n_out * tscale - (f1 - f0)) > 1e-6:
            raise ValueError(f"{dname}: time scale {tscale} does not give a whole-frame loop")
        # pass 1: gather source data and net pelvis drift (root-motion removal)
        src_data = []
        for i in range(n_out + 1):
            _set_action(sad, sa, f0 + i * tscale)
            d = {
                "cur": {s: wrot(src, s) for _, s in pairs},
                "ph": whead(src, "pelvis").copy(),
            }
            for side in ("l", "r"):
                d[f"thigh_{side}"] = whead(src, f"thigh_{side}").copy()
                d[f"calf_{side}"] = whead(src, f"calf_{side}").copy()
                d[f"foot_{side}"] = whead(src, f"foot_{side}").copy()
            src_data.append(d)
        n_frames = n_out
        net = src_data[-1]["ph"] - src_data[0]["ph"]
        net.z = 0.0  # keep vertical bob; remove only horizontal travel
        # the loop endpoint must equal the start pose: use start data for last key
        ta = bpy.data.actions.new(dname)
        tad.action = ta
        if hasattr(ta, "slots") and not ta.slots:
            tad.action_slot = ta.slots.new(id_type="OBJECT", name=tgt.name)

        def solve_frame(i, d, corr, net=net, n_frames=n_frames):
            for pb in tgt.pose.bones:
                pb.matrix_basis = Matrix()
            bpy.context.view_layer.update()
            for t, s in pairs:
                pb = tgt.pose.bones[t]
                desired = (d["cur"][s] @ ref[s].inverted()) @ trest[t]
                if ARM_RE.search(t):
                    dd = desired.col[1].copy()
                    ds = d["cur"][s].col[1].copy()
                    desired = dd.rotation_difference(ds).to_matrix() @ desired
                M = (Rinv @ desired).to_4x4()
                M.translation = pb.matrix.translation
                if t == "pelvis":
                    horiz = d["ph"] - ref_pelvis - net * (i / n_frames)
                    M.translation = pb.matrix.translation + Rinv @ (horiz * scale)
                pb.matrix = M
                bpy.context.view_layer.update()
            pelvis_w = whead(tgt, "pelvis")
            if ik:
                for side in ("l", "r"):
                    thigh = tgt.pose.bones[f"thigh_{side}"]
                    calf = tgt.pose.bones[f"calf_{side}"]
                    foot = tgt.pose.bones[f"foot_{side}"]
                    foot_rot = (tgt.matrix_world @ foot.matrix).to_3x3().copy()
                    # target ankle: scaled UAL ankle relative to UAL pelvis
                    A = pelvis_w + (d[f"foot_{side}"] - d["ph"]) * scale
                    c = corr[i][side] if corr else None
                    if c is not None:
                        A = A + Vector((c[0], c[1], c[2])) * c[3]
                    H = whead(tgt, f"thigh_{side}")
                    l1, l2 = L[side]
                    v = A - H
                    dist = min(max(v.length, abs(l1 - l2) + 1e-4), (l1 + l2) - 1e-4)
                    ax = v.normalized()
                    # knee pole from the UAL leg
                    kv = d[f"calf_{side}"] - d[f"thigh_{side}"]
                    kp = kv - ax * kv.dot(ax)
                    if kp.length < 1e-6:
                        kp = Vector((0, -1, 0))
                    kp.normalize()
                    a_ = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist)
                    h_ = math.sqrt(max(l1 * l1 - a_ * a_, 0.0))
                    K = H + ax * a_ + kp * h_
                    A2 = H + ax * dist
                    aim(thigh, K - H)
                    aim(calf, A2 - whead(tgt, f"calf_{side}"))
                    # restore foot orientation from FK
                    M = (Rinv @ foot_rot).to_4x4()
                    M.translation = foot.matrix.translation
                    foot.matrix = M
                    bpy.context.view_layer.update()
            return {
                "q": {t: tgt.pose.bones[t].matrix_basis.to_quaternion().copy() for t, _ in pairs},
                "pelvis_loc": tgt.pose.bones["pelvis"].matrix_basis.translation.copy(),
                "pos": {n: tuple(whead(tgt, n)) for n in ("ball_l", "ball_r", "foot_l", "foot_r")},
            }

        raw = [solve_frame(i, d, None) for i, d in enumerate(src_data)]
        if ik and lock:
            # pass 2: pin stance feet to the ideal constant-speed line
            fps_eff = bpy.context.scene.render.fps  # source frames are 1/fps apart
            corr, _v = footplant.lock_corrections(
                [r["pos"] for r in raw[:-1]], fps_eff, height_m, fwd_axis=(0.0, -1.0)
            )
            corr[len(raw) - 1] = corr[0]  # loop endpoint repeats the first pose
            if os.environ.get("SIMTJ_DEBUG"):
                zs = {f: [round(r["pos"][f"ball_{f}"][2] * 100, 2) for r in raw[:-1]] for f in "lr"}
                locked = {
                    f: [i for i in range(len(raw) - 1) if corr[i][f] and corr[i][f][3] == 1.0]
                    for f in "lr"
                }
                print("DEBUG", dname, "z", zs, "locked", locked)
            raw = [solve_frame(i, d, corr) for i, d in enumerate(src_data)]
        # ground alignment: lowest ball z across the clip -> rest ball z
        low = min(min(r["pos"]["ball_l"][2], r["pos"]["ball_r"][2]) for r in raw)
        dz = rest_ball_z - low
        # pelvis translation is in pelvis-local basis; shift in world Z via Rinv
        rest_rot = (tgt.matrix_world @ tgt.data.bones["pelvis"].matrix_local).to_3x3()
        # matrix_basis translation is expressed in the bone's rest frame
        dz_local_basis = rest_rot.inverted() @ Vector((0, 0, dz))
        for r in raw:
            r["pelvis_loc"] = r["pelvis_loc"] + dz_local_basis
            for k, p in r["pos"].items():
                r["pos"][k] = (p[0], p[1], p[2] + dz)
        # close the loop exactly: spread any source mismatch between the last and the
        # first pose linearly over the cycle (UAL Idle_Loop ends 0.4 deg off its start)
        seam_rot_before = max(
            raw[0]["q"][t].rotation_difference(raw[-1]["q"][t]).angle for t, _ in pairs
        )
        seam_loc_before = (raw[0]["pelvis_loc"] - raw[-1]["pelvis_loc"]).length
        n_last = len(raw) - 1
        err_q = {t: raw[-1]["q"][t].rotation_difference(raw[0]["q"][t]) for t, _ in pairs}
        err_loc = raw[0]["pelvis_loc"] - raw[-1]["pelvis_loc"]
        identity = Quaternion()
        for i, r in enumerate(raw):
            u = i / n_last
            for t, _ in pairs:
                r["q"][t] = r["q"][t] @ identity.slerp(err_q[t], u)
            r["pelvis_loc"] = r["pelvis_loc"] + err_loc * u
        # one key per output frame
        for i, r in enumerate(raw):
            fr = float(i)
            for t, _ in pairs:
                pb = tgt.pose.bones[t]
                pb.rotation_quaternion = r["q"][t]
                pb.keyframe_insert("rotation_quaternion", frame=fr)
            pb = tgt.pose.bones["pelvis"]
            pb.location = r["pelvis_loc"]
            pb.keyframe_insert("location", frame=fr)
        for fc in _fcurves(ta):
            for kp in fc.keyframe_points:
                kp.interpolation = "LINEAR"
        tad.use_nla = True
        tr = tad.nla_tracks.new()
        tr.name = dname
        st = tr.strips.new(dname, 0, ta)
        st.action_slot = ta.slots[0]
        tad.action = None
        out[dname] = dict(
            samples=[r["pos"] for r in raw[:-1]],  # drop duplicate loop endpoint
            seam_pose_error=max(
                (raw[0]["q"][t].rotation_difference(raw[-1]["q"][t]).angle for t, _ in pairs)
            ),
            seam_pelvis_error_m=(raw[0]["pelvis_loc"] - raw[-1]["pelvis_loc"]).length,
            seam_pose_error_source=seam_rot_before,
            seam_pelvis_error_source_m=seam_loc_before,
            frames=len(raw),
            fps=bpy.context.scene.render.fps,
            time_scale=tscale,
            dz=dz,
            ground_scale=scale,
        )
    for o in new:
        bpy.data.objects.remove(o, do_unlink=True)
    for o, h in hidden:
        o.hide_viewport = h
    return out
