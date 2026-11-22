// Evaluate the shipped GLB animations without Blender: forward kinematics over the
// glTF node tree with the file's own samplers (LINEAR, quaternion slerp), the same
// interpolation a three.js AnimationMixer uses. Writes per-clip world positions of
// the ball and ankle joints so footplant.py can measure what actually ships.
//
//   node sample_glb.mjs <people dir> <out.json> [oversample=2]
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import fs from 'node:fs';
import path from 'node:path';

const [dir, outFile, overArg] = process.argv.slice(2);
const over = Number(overArg ?? 2);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'people.manifest.json'), 'utf8'));

const qmul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const qrot = (q, v) => {
  const p = qmul(qmul(q, [v[0], v[1], v[2], 0]), [-q[0], -q[1], -q[2], q[3]]);
  return [p[0], p[1], p[2]];
};
function slerp(a, b, t) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const bb = d < 0 ? b.map((x) => -x) : b;
  d = Math.abs(d);
  if (d > 0.9995) {
    const r = a.map((x, i) => x + (bb[i] - x) * t);
    const n = Math.hypot(...r);
    return r.map((x) => x / n);
  }
  const th = Math.acos(d),
    s = Math.sin(th);
  const wa = Math.sin((1 - t) * th) / s,
    wb = Math.sin(t * th) / s;
  return a.map((x, i) => wa * x + wb * bb[i]);
}
function sample(sampler, t) {
  const inp = sampler.getInput().getArray();
  const out = sampler.getOutput().getArray();
  const n = sampler.getOutput().getElementSize();
  const get = (k) => Array.from(out.slice(k * n, k * n + n));
  if (t <= inp[0]) return get(0);
  if (t >= inp[inp.length - 1]) return get(inp.length - 1);
  let k = 0;
  while (inp[k + 1] < t) k++;
  const u = (t - inp[k]) / (inp[k + 1] - inp[k]);
  if (sampler.getInterpolation() === 'STEP') return get(k);
  const a = get(k),
    b = get(k + 1);
  return n === 4 ? slerp(a, b, u) : a.map((x, i) => x + (b[i] - x) * u);
}

const result = {};
for (const p of manifest.people) {
  const doc = await io.read(path.join(dir, p.file));
  const root = doc.getRoot();
  const nodes = root.listNodes();
  const parent = new Map();
  for (const n of nodes) for (const c of n.listChildren()) parent.set(c, n);
  const byName = Object.fromEntries(nodes.map((n) => [n.getName(), n]));
  result[p.id] = {};
  for (const anim of root.listAnimations()) {
    const dur = Math.max(...anim.listSamplers().map((s) => s.getInput().getMax([])[0]));
    const nKeys = anim.listSamplers().reduce((m, s) => Math.max(m, s.getInput().getCount()), 0);
    const steps = (nKeys - 1) * over; // one cycle, endpoint excluded
    const frames = [];
    for (let i = 0; i < steps; i++) {
      const t = (i / steps) * dur;
      const pose = new Map(
        nodes.map((n) => [n, { t: n.getTranslation(), r: n.getRotation(), s: n.getScale() }]),
      );
      for (const ch of anim.listChannels()) {
        const v = sample(ch.getSampler(), t);
        const key = { translation: 't', rotation: 'r', scale: 's' }[ch.getTargetPath()];
        if (key) pose.get(ch.getTargetNode())[key] = v;
      }
      const world = (n) => {
        const l = pose.get(n);
        const par = parent.get(n);
        if (!par) return { p: l.t, q: l.r, s: l.s };
        const w = world(par);
        const sc = [l.t[0] * w.s[0], l.t[1] * w.s[1], l.t[2] * w.s[2]];
        const off = qrot(w.q, sc);
        return {
          p: [w.p[0] + off[0], w.p[1] + off[1], w.p[2] + off[2]],
          q: qmul(w.q, l.r),
          s: [w.s[0] * l.s[0], w.s[1] * l.s[1], w.s[2] * l.s[2]],
        };
      };
      const f = {};
      for (const b of ['ball_l', 'ball_r', 'foot_l', 'foot_r']) {
        const wp = world(byName[b]).p;
        f[b] = [wp[0], -wp[2], wp[1]]; // glTF (x, y-up, z) back to Blender (x, y, z-up); the character faces Blender -Y
      }
      frames.push(f);
    }
    result[p.id][anim.getName()] = { fps: steps / dur, durationSeconds: dur, frames };
  }
}
fs.writeFileSync(outFile, JSON.stringify(result));
console.log(
  `sampled ${Object.keys(result).length} people x ${Object.keys(Object.values(result)[0]).length} clips at ${over}x key rate`,
);
