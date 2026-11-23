// Print per-primitive triangle counts, textures and animations of GLB files.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import fs from 'node:fs';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
for (const f of process.argv.slice(2)) {
  const d = await io.read(f);
  const root = d.getRoot();
  const prims = [];
  for (const m of root.listMeshes())
    for (const p of m.listPrimitives()) {
      prims.push(`${p.getMaterial()?.getName()}:${p.getIndices().getCount() / 3}`);
    }
  const tex = root
    .listTextures()
    .map((t) => `${t.getURI() || t.getName()}:${t.getMimeType()}:${t.getImage().length}`);
  const anims = root
    .listAnimations()
    .map(
      (a) =>
        `${a.getName()}(${Math.max(...a.listSamplers().map((s) => s.getInput().getMax([])[0])).toFixed(3)}s,${a.listChannels().length}ch)`,
    );
  console.log(
    f,
    fs.statSync(f).size,
    'bytes\n  prims',
    prims.join(' '),
    '\n  tex',
    tex.join(' '),
    '\n  anims',
    anims.join(' '),
    '\n  skins',
    root.listSkins().map((s) => s.listJoints().length),
  );
}
