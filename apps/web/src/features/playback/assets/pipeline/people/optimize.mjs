// Game-LOD optimiser for the generated crowd. Deterministic: no randomness, no
// timestamps; file order is the spec order.
//
//   node optimize.mjs --in <dir with generate_people.py output> --out <people dir> [--spec people.spec.json]
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune, dedup, textureCompress, compactPrimitive } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import * as prettier from 'prettier';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => {
  const i = process.argv.indexOf(k);
  return i > 0 ? process.argv[i + 1] : d;
};
const inDir = arg('--in');
const outDir = arg('--out');
const specPath = arg('--spec', path.join(here, 'people.spec.json'));
const only = arg('--only', null)?.split(',');
const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
const stats = JSON.parse(fs.readFileSync(path.join(inDir, 'stats.json'), 'utf8'));
fs.mkdirSync(outDir, { recursive: true });
await MeshoptSimplifier.ready;

const slug = (s) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const lod = spec.lod;

function simplifyPrim(doc, prim, targetTris, flags) {
  const idxAcc = prim.getIndices();
  const src = idxAcc.getArray();
  const srcTris = src.length / 3;
  if (srcTris <= targetTris) return { before: srcTris, after: srcTris };
  const pos = prim.getAttribute('POSITION').getArray();
  const uv = prim.getAttribute('TEXCOORD_0').getArray();
  const indices = src instanceof Uint32Array ? src : new Uint32Array(src);
  const [dst] = MeshoptSimplifier.simplifyWithAttributes(
    indices,
    pos,
    3,
    uv,
    2,
    [lod.uvWeight, lod.uvWeight],
    null,
    targetTris * 3,
    lod.maxError,
    flags,
  );
  const acc = doc.createAccessor().setType('SCALAR').setArray(dst).setBuffer(idxAcc.getBuffer());
  prim.setIndices(acc);
  if (idxAcc.listParents().filter((p) => p.propertyType !== 'Root').length === 0) idxAcc.dispose();
  compactPrimitive(prim);
  return { before: srcTris, after: dst.length / 3 };
}

const manifestPeople = [];
let totalBytes = 0;
for (const p of spec.people) {
  if (only && !only.includes(p.id)) continue;
  const doc = await io.read(path.join(inDir, `${p.id}.glb`));
  const root = doc.getRoot();
  const perSlot = {};
  for (const mesh of root.listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const name = prim.getMaterial().getName();
      const budget = lod.slotTriangles[name];
      if (budget === undefined) throw new Error(`no LOD budget for slot ${name}`);
      perSlot[name] = simplifyPrim(doc, prim, budget, lod.slotFlags[name] ?? lod.slotFlags.default);
    }
  }
  for (const m of root.listMaterials()) {
    const n = m.getName();
    if (n === 'hair' || n === 'brows')
      m.setAlphaMode('MASK').setAlphaCutoff(0.5).setDoubleSided(true);
    else m.setAlphaMode('OPAQUE').setDoubleSided(false);
    m.setMetallicFactor(0).setRoughnessFactor(
      n === 'eyes' ? 0.3 : n === 'skin' ? 0.75 : n === 'hair' ? 0.6 : 0.85,
    );
  }
  // skin weights as normalised uint16 (half the bytes of float32; error < 1.6e-5)
  for (const mesh of root.listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const w = prim.getAttribute('WEIGHTS_0');
      if (!w || w.getComponentType() === 5123) continue;
      const src = w.getArray();
      const dst = new Uint16Array(src.length);
      for (let i = 0; i < src.length; i += 4) {
        // largest-remainder rounding: four uint16 weights that sum to exactly 65535
        const sum = src[i] + src[i + 1] + src[i + 2] + src[i + 3] || 1;
        const exact = [0, 1, 2, 3].map((k) => (src[i + k] / sum) * 65535);
        const fl = exact.map(Math.floor);
        let rest = 65535 - fl.reduce((a, b) => a + b, 0);
        const order = [0, 1, 2, 3].sort((a, b) => exact[b] - fl[b] - (exact[a] - fl[a]) || a - b);
        for (const k of order) {
          if (rest <= 0) break;
          fl[k] += 1;
          rest -= 1;
        }
        for (let k = 0; k < 4; k++) dst[i + k] = fl[k];
      }
      w.setArray(dst).setNormalized(true);
    }
  }
  await doc.transform(
    prune(),
    dedup(),
    textureCompress({
      encoder: sharp,
      targetFormat: 'webp',
      quality: lod.textureQuality,
      resize: undefined,
    }),
  );
  doc.getRoot().getAsset().generator = 'simtj-people-pipeline (glTF-Transform)';
  const file = `mpfb-${p.id}-${slug(p.label)}.glb`;
  const outPath = path.join(outDir, file);
  await io.write(outPath, doc);
  const buf = fs.readFileSync(outPath);
  totalBytes += buf.length;
  const tris = Object.values(perSlot).reduce((a, s) => a + s.after, 0);
  const texBytes = root.listTextures().reduce((a, t) => a + t.getImage().length, 0);
  const st = stats[p.id];
  manifestPeople.push({
    id: p.id,
    file,
    label: p.label,
    sex: p.sex,
    ageYears: p.ageYears,
    ageGroup: p.ageGroup,
    bodyType: p.body.weight <= 0.35 ? 'slim' : p.body.weight >= 0.65 ? 'heavy' : 'average',
    heightM: st.height_m,
    triangles: tris,
    trianglesBeforeLod: Object.values(perSlot).reduce((a, s) => a + s.before, 0),
    trianglesBySlot: Object.fromEntries(Object.entries(perSlot).map(([k, v]) => [k, v.after])),
    bytes: buf.length,
    textureBytes: texBytes,
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    slots: root.listMaterials().map((m) => m.getName()),
    clips: st.clips,
  });
  console.log(`${file}: ${tris} tris, ${buf.length} bytes (textures ${texBytes})`);
}
const manifest = {
  schemaVersion: 1,
  note: 'Generated by assets/pipeline/people. Walk speeds are measured from the retargeted clips, in metres per second at scale 1.',
  inputs: spec.inputs,
  totals: {
    people: manifestPeople.length,
    bytes: totalBytes,
    triangles: manifestPeople.reduce((a, m) => a + m.triangles, 0),
  },
  people: manifestPeople,
};
fs.writeFileSync(
  path.join(outDir, 'people.manifest.json'),
  // formatted with the repo .prettierrc so `pnpm format:check` passes on the committed file
  await prettier.format(JSON.stringify(manifest), {
    ...(await prettier.resolveConfig(path.join(outDir, 'people.manifest.json'))),
    parser: 'json',
  }),
);
console.log('total', manifest.totals);
