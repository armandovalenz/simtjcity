// Builds the data the 3D playback needs from the shipped GLBs, so no number is typed by hand:
//   ../../models.manifest.json                          bytes + SHA-256 of every shipped file
//   ../../../../../../../../packages/playback/src/vehicle-models-data.ts   vehicle catalogue
//   ../../../../../../../../packages/playback/src/pedestrian-people-data.ts people catalogue
// Run from this directory: `node catalog.mjs` (uses the pinned gltf-transform of this project).
// Sizes are measured on the shipped GLB after the forward axis is applied: width is the horizontal
// extent across the heading, length along it, height is glTF Y. The runtime scales from these.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { getBounds } from '@gltf-transform/functions';
import sharp from 'sharp';

const here = dirname(fileURLToPath(import.meta.url));
const assets = resolve(here, '../..');
const pkgSrc = resolve(here, '../../../../../../../../packages/playback/src');
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

/** One row per drawn vehicle model. `paint` lists flat-colour material names that take the body colour. */
const VEHICLES = [
  ['kenney-sedan', 'kenney-sedan.glb', 'passenger', '+z', 'texture'],
  ['kenney-hatchback-sports', 'kenney-hatchback-sports.glb', 'passenger', '+z', 'texture'],
  ['kenney-suv', 'kenney-suv.glb', 'passenger', '+z', 'texture'],
  ['kenney-sedan-sports', 'kenney-sedan-sports.glb', 'passenger', '+z', 'texture'],
  ['kenney-suv-luxury', 'kenney-suv-luxury.glb', 'passenger', '+z', 'texture'],
  ['rgsdev-hatchback', 'rgsdev-hatchback.glb', 'passenger', '+z', ['body dark yellow']],
  ['rgsdev-sedan', 'rgsdev-sedan.glb', 'passenger', '+z', ['body grey']],
  ['rgsdev-suv', 'rgsdev-suv.glb', 'passenger', '+z', ['body dark purple']],
  ['rgsdev-pickup', 'rgsdev-pickup.glb', 'passenger', '+z', ['body dark green']],
  ['rgsdev-sports', 'rgsdev-sports.glb', 'passenger', '+z', ['body red']],
  ['eracoon-mpv', 'eracoon-mpv.glb', 'passenger', '+z', ['carmaterial_silver']],
  ['eracoon-station', 'eracoon-station.glb', 'passenger', '+z', ['carmaterial_silver']],
  ['kaylousberg-hatchback', 'kaylousberg-hatchback.glb', 'passenger', '+z', 'texture'],
  ['kaylousberg-stationwagon', 'kaylousberg-stationwagon.glb', 'passenger', '+z', 'texture'],
  ['kenney-taxi', 'kenney-taxi.glb', 'taxi', '+z', []],
  ['rgsdev-taxi', 'rgsdev-taxi.glb', 'taxi', '+z', []],
  ['kaylousberg-taxi', 'kaylousberg-taxi.glb', 'taxi', '+z', []],
  ['alicecassie-motorcycle', 'alicecassie-motorcycle.glb', 'motorcycle', '-z', ['LightPurple']],
  ['kenney-van', 'kenney-van.glb', 'delivery', '+z', 'texture'],
  ['kenney-delivery', 'kenney-delivery.glb', 'delivery', '+z', 'texture'],
  ['kenney-truck', 'kenney-truck.glb', 'truck', '+z', 'texture'],
  ['kenney-garbage-truck', 'kenney-garbage-truck.glb', 'truck', '+z', []],
  ['kenney-truck-flat', 'kenney-truck-flat.glb', 'truck', '+z', []],
  [
    'rgsdev-truck-with-trailer',
    'rgsdev-truck-with-trailer.glb',
    'trailer',
    '+z',
    ['body dark blue'],
  ],
  ['school-bus', 'quaternius-school-bus.glb', 'coach', '-x', []],
  ['rgsdev-bus-coach', 'rgsdev-bus.glb', 'coach', '+z', ['body light blue']],
  ['quaternius-bus', 'quaternius-bus.glb', 'bus', '-x', ['Material', 'Bottom']],
  ['rgsdev-bus-city', 'rgsdev-bus.glb', 'bus', '+z', ['body light blue']],
  ['quaternius-bicycle', 'quaternius-bicycle.glb', 'bicycle', 'auto-z', ['Bike']],
  [
    'quaternius-bicycle-square',
    'quaternius-bicycle-square-frame.glb',
    'bicycle',
    'auto-z',
    ['Material.002'],
  ],
];

const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
const r3 = (n) => Math.round(n * 1000) / 1000;
const hex = (c) => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

async function textureOf(prim) {
  const tex = prim.getMaterial()?.getBaseColorTexture();
  if (!tex) return null;
  return sharp(Buffer.from(tex.getImage()))
    .raw()
    .ensureAlpha()
    .toBuffer({ resolveWithObject: true });
}

/** The most frequent saturated, non-dark texel of the largest textured primitive, and its mesh node name. */
async function paintOfTextured(doc) {
  let best = null;
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    for (const prim of mesh.listPrimitives()) {
      const img = await textureOf(prim);
      if (!img) continue;
      const tris = prim.getIndices().getCount() / 3;
      if (!best || tris > best.tris) best = { tris, prim, img, node: node.getName() };
    }
  }
  if (!best) return null;
  const uv = best.prim.getAttribute('TEXCOORD_0');
  const { width, height } = best.img.info;
  const counts = new Map();
  for (let i = 0; i < uv.getCount(); i += 1) {
    const [u, v] = uv.getElement(i, [0, 0]);
    const x = Math.min(width - 1, Math.max(0, Math.floor(u * width)));
    const y = Math.min(height - 1, Math.max(0, Math.floor(v * height)));
    const o = (y * width + x) * 4;
    const c = [best.img.data[o], best.img.data[o + 1], best.img.data[o + 2]];
    const mx = Math.max(...c);
    const mn = Math.min(...c);
    if (mx < 90 || (mx - mn) / mx < 0.35) continue;
    const key = hex(c);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const top = [...counts].sort((a, b) => b[1] - a[1])[0];
  return top ? { paintKey: top[0], paintNode: best.node } : null;
}

async function frontOfBicycle(doc) {
  let sum = 0;
  let n = 0;
  for (const node of doc.getRoot().listNodes()) {
    for (const prim of node.getMesh()?.listPrimitives() ?? []) {
      if (prim.getMaterial()?.getName() !== 'Handle') continue;
      const pos = prim.getAttribute('POSITION');
      for (let i = 0; i < pos.getCount(); i += 1) {
        sum += pos.getElement(i, [0, 0, 0])[2];
        n += 1;
      }
    }
  }
  return n > 0 && sum / n > 0 ? '+z' : '-z';
}

const vehicles = [];
const bicycleForward = await frontOfBicycle(
  await io.read(join(assets, 'vehicles/quaternius-bicycle.glb')),
);
for (const [id, file, vehicleClass, forwardIn, paint] of VEHICLES) {
  const path = join(assets, 'vehicles', file);
  const doc = await io.read(path);
  const b = getBounds(doc.getRoot().listScenes()[0]);
  const forward = forwardIn === 'auto-z' ? bicycleForward : forwardIn;
  const dx = b.max[0] - b.min[0];
  const dz = b.max[2] - b.min[2];
  const alongX = forward.endsWith('x');
  let paintKey = null;
  let paintNode = null;
  if (paint === 'texture') {
    const p = await paintOfTextured(doc);
    if (p === null) throw new Error(`${id}: no saturated paint texel found`);
    ({ paintKey, paintNode } = p);
  }
  vehicles.push({
    id,
    file,
    vehicleClass,
    forward,
    width: r3(alongX ? dz : dx),
    height: r3(b.max[1] - b.min[1]),
    length: r3(alongX ? dx : dz),
    paintMaterials: paint === 'texture' ? [] : paint,
    paintKey,
    paintNode,
  });
}

const people = JSON.parse(readFileSync(join(assets, 'people/people.manifest.json'), 'utf8'));
const peopleRows = [];
for (const p of people.people) {
  const doc = await io.read(join(assets, 'people', p.file));
  // Facing: eyes sit in front of the hair centroid. +z means the face looks along glTF +Z.
  let eyesZ = 0;
  let eyesN = 0;
  let hairZ = 0;
  let hairN = 0;
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    for (const prim of mesh.listPrimitives()) {
      const name = prim.getMaterial()?.getName();
      const pos = prim.getAttribute('POSITION');
      for (let i = 0; i < pos.getCount(); i += 1) {
        const z = pos.getElement(i, [0, 0, 0])[2];
        if (name === 'eyes') {
          eyesZ += z;
          eyesN += 1;
        } else if (name === 'hair') {
          hairZ += z;
          hairN += 1;
        }
      }
    }
  }
  // 26 of 28 measure +z; p22 and p28 have thin or no hair, which biases the hair centroid. The
  // pipeline exports every figure with the same rig, so the common value is used and a disagreeing
  // measurement is only reported.
  const facing = '+z';
  const measured = eyesN > 0 && hairN > 0 && eyesZ / eyesN <= hairZ / hairN ? '-z' : '+z';
  if (measured !== facing)
    console.warn(`${p.id}: eye/hair facing measures ${measured}, using ${facing}`);
  const clips = {};
  for (const name of ['Walk', 'WalkSlow']) {
    const c = p.clips[name];
    if (c)
      clips[name] = {
        frames: c.frames,
        durationSeconds: c.durationSeconds,
        nativeSpeedMps: c.nativeSpeedMps,
      };
  }
  peopleRows.push({
    id: p.id,
    file: p.file,
    label: p.label,
    sex: p.sex,
    ageYears: p.ageYears,
    ageGroup: p.ageGroup,
    heightM: p.heightM,
    slots: p.slots,
    facing,
    clips,
  });
}

const header = (what) =>
  `// ${what}\n// GENERATED by apps/web/src/features/playback/assets/pipeline/people/catalog.mjs from the shipped\n// GLB files. Do not edit by hand: change the assets or the script and run it again.\n`;
writeFileSync(
  join(pkgSrc, 'vehicle-models-data.ts'),
  `${header('Vehicle model catalogue (ADR-014): measured size, forward axis and paint of each shipped GLB.')}import type { VehicleModelData } from './vehicle-models.js';\n\nexport const VEHICLE_MODEL_DATA: readonly VehicleModelData[] = ${JSON.stringify(vehicles, null, 2)};\n`,
);
writeFileSync(
  join(pkgSrc, 'pedestrian-people-data.ts'),
  `${header('Ambient people catalogue (ADR-014): the 28 MakeHuman figures and their measured walk clips.')}import type { PersonData } from './pedestrian-appearance.js';\n\nexport const PERSON_DATA: readonly PersonData[] = ${JSON.stringify(peopleRows, null, 2)};\n`,
);

const manifest = [];
const walk = (dir) => {
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (name.endsWith('.glb'))
      manifest.push({
        file: p.slice(assets.length + 1),
        bytes: statSync(p).size,
        sha256: sha256(p),
      });
  }
};
for (const d of ['vehicles', 'people', 'animals']) walk(join(assets, d));
writeFileSync(
  join(assets, 'models.manifest.json'),
  `${JSON.stringify({ schemaVersion: 1, files: manifest }, null, 2)}\n`,
);
console.log(`vehicles ${vehicles.length}, people ${peopleRows.length}, files ${manifest.length}`);
console.log(
  vehicles
    .map(
      (v) =>
        `${v.id} ${v.forward} ${v.width}x${v.height}x${v.length} ${v.paintKey ?? ''} ${v.paintNode ?? ''}`,
    )
    .join('\n'),
);
console.log(peopleRows.map((p) => `${p.id}${p.facing}${Object.keys(p.clips).join('+')}`).join(' '));
