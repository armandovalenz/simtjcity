// Renders the review images for the crowd with three.js in headless Chromium.
//
//   node preview/preview.mjs --people <dir with GLBs + people.manifest.json> --out <png dir> [--scenes lineup,faces,street,strip,qa]
//
// Needs a Playwright Chromium headless shell (PLAYWRIGHT_CHROMIUM_EXECUTABLE, or the
// one under ~/Library/Caches/ms-playwright). Software GL (SwiftShader): images are
// supporting material, not performance evidence.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const pipe = path.dirname(here);
const assets = path.resolve(pipe, '..', '..'); // .../playback/assets
const arg = (k, d) => {
  const i = process.argv.indexOf(k);
  return i > 0 ? process.argv[i + 1] : d;
};
const peopleDir = path.resolve(arg('--people'));
const outDir = path.resolve(arg('--out'));
const scenes = arg('--scenes', 'lineup,faces,street,strip').split(',');
// optional verify_shipped.py output, to quote the shipped-file drift in the strip caption
const verify = arg('--verify', null)
  ? Object.fromEntries(
      fs
        .readFileSync(arg('--verify'), 'utf8')
        .split('\n')
        .filter((l) => l.startsWith('{'))
        .map((l) => JSON.parse(l))
        .map((r) => [`${r.id}/${r.clip}`, r]),
    )
  : {};
fs.mkdirSync(outDir, { recursive: true });
const manifest = JSON.parse(fs.readFileSync(path.join(peopleDir, 'people.manifest.json'), 'utf8'));
const P = manifest.people;
const byId = Object.fromEntries(P.map((p) => [p.id, p]));
const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'people-preview-'));

// ---- tiny deterministic PRNG so scenes are reproducible
let seed = 20261121;
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
const url = (p) => `/people/${p.file}`;
const walkT = (p, phase) => phase * p.clips.Walk.durationSeconds;

const scene = {};

scene.lineup = () => {
  // two rows of 14, front row = younger half; back row shifted half a slot so no one is hidden
  const half = Math.ceil(P.length / 2);
  const rows = [P.slice(0, half), P.slice(half)];
  const sp = 0.82;
  const models = [],
    labels = [];
  rows.forEach((row, r) => {
    const x0 = -((row.length - 1) * sp) / 2 + (r === 1 ? sp / 2 : 0);
    row.forEach((p, i) => {
      const x = x0 + i * sp,
        z = r === 0 ? 1.3 : -1.3;
      models.push({
        url: url(p),
        clip: '^Walk$',
        time: walkT(p, (P.indexOf(p) * 0.137) % 1),
        x,
        z,
        ry: 0,
      });
      labels.push(
        r === 0
          ? { at: [x, 0, z + 0.25], dy: 2, text: `${p.id} ${p.heightM.toFixed(2)} m<br>${p.label}` }
          : {
              at: [x, p.heightM + 0.12, z],
              dy: -30,
              text: `${p.id} ${p.heightM.toFixed(2)} m<br>${p.label}`,
            },
      );
    });
  });
  return {
    title: `Final crowd: ${P.length} generated people, mid-walk (front row ages 4-34, back row 36-85)`,
    subtitle:
      'MPFB2 + MakeHuman CC0 system assets, Quaternius UAL walk retargeted in place. Game LOD (6-8k triangles), 512 px WebP. Simulated pedestrians, not observed people. Red bar = 2 m, standing on the front row line.',
    models,
    labels,
    planes: [{ w: 80, d: 80, color: 0xbfc7d1, x: 0, z: 0 }],
    scaleBar: { x: -6.25, z: 1.3 },
    camera: { pos: [0, 3.6, 13.2], target: [0, 0.85, -0.2], fov: 36.87 },
  };
};

scene.faces = () => {
  const pick = ['p03', 'p07', 'p12', 'p13', 'p26', 'p27'].map((id) => byId[id]);
  const models = pick.map((p, i) => ({
    url: url(p),
    clip: '^Idle$',
    time: 0.4,
    x: i * 6,
    z: 0,
    ry: 0,
  }));
  const cells = pick.map((p, i) => ({ model: i, label: `${p.id}: ${p.label}` }));
  return {
    title: 'Close-ups: faces and upper bodies (Idle, game LOD, 512 px textures)',
    subtitle:
      'Eyes are the MakeHuman low-poly eye mesh with its iris texture; hair and eyebrows use alpha-tested cards.',
    models,
    cells,
    cols: 3,
    topMargin: 60,
    bg: 0xaab6c6,
    planes: [],
  };
};

scene.street = () => {
  const models = [];
  const pal = [
    '#c0392b',
    '#2e86c1',
    '#27ae60',
    '#8e44ad',
    '#e67e22',
    '#16a085',
    '#f1c40f',
    '#ecf0f1',
    '#7f8c8d',
    '#d35400',
  ];
  const walkers = P.filter((p) => p.id !== 'p11');
  const lane = (z, dir, n, x0, x1) => {
    for (let i = 0; i < n; i++) {
      const p = walkers[Math.floor(rnd() * walkers.length)];
      const x = x0 + ((x1 - x0) * (i + 0.2 + 0.6 * rnd())) / n;
      models.push({
        url: url(p),
        clip: '^Walk$',
        time: walkT(p, rnd()),
        x,
        z: z + (rnd() - 0.5) * 0.5,
        ry: (dir * Math.PI) / 2,
        shadow: 0.9,
        tint: rnd() < 0.7 ? { top: pal[Math.floor(rnd() * pal.length)] } : undefined,
      });
    }
  };
  lane(4.4, 1, 20, -9.5, 9.5);
  lane(5.7, -1, 19, -9.5, 9.5);
  const wk = byId.p11;
  models.push({
    url: url(wk),
    clip: '^Walk$',
    time: walkT(wk, 0.3),
    x: -1.2,
    z: 7.0,
    ry: Math.PI / 2,
    shadow: 0.9,
  }); // dog walker, front strip
  const walkerIdx = models.length - 1;
  models.push({
    url: '/cand/animals/quaternius-dog.glb',
    clip: '^walk',
    time: 0.25,
    height: 0.62,
    x: 0.25,
    z: 7.45,
    ry: Math.PI,
    shadow: 0.9,
  }); // dog model faces local -X
  const dogIdx = models.length - 1;
  const cars = [
    ['kenney-sedan', -8, -1.85, 1],
    ['kenney-suv', -1.5, -1.85, 1],
    ['kenney-taxi', 6, -1.85, 1],
    ['kenney-van', -5.5, 1.35, -1],
    ['kenney-hatchback-sports', 3.5, 1.35, -1],
  ];
  for (const [n, x, z, d] of cars)
    models.push({
      url: `/cand/vehicles/${n}.glb`,
      length: 5,
      x,
      z,
      ry: (d * Math.PI) / 2,
      clip: null,
    });
  const boxes = [];
  const cols = [0xb9b2a6, 0xa7aab0, 0xc4b8a0, 0x9fa5ab];
  for (let i = 0; i < 6; i++) {
    const h = 10 + rnd() * 12;
    boxes.push({ w: 7, h, d: 6, color: cols[i % 4], x: -15 + i * 6.2, y: h / 2, z: -10 });
  }
  const planes = [
    { w: 60, d: 7, color: 0x4a4d52, x: 0, z: -0.25 },
    { w: 60, d: 9, color: 0xc9c6bd, x: 0, z: 7.35 },
    { w: 60, d: 3, color: 0xb5b2a8, x: 0, z: -5.2 },
    { w: 60, d: 0.12, color: 0xe8e8e8, x: 0, z: -0.25, y: 0.01 },
  ];
  const nPeople = models.filter((m) => m.url.startsWith('/people/')).length;
  return {
    title: `Street-scene mock: ${nPeople} people from the final set (incl. the dog walker), 5 approved Kenney cars, Quaternius dog`,
    subtitle:
      'Camera: MapLibre-style pitch 60 deg (ENTRY_PITCH_DEGREES in 3d-playback design.md), 36.87 deg vertical FOV, 16 m from the target. Mock for asset selection, not the app. People and cars posed mid-walk, not simulated; 70% of pedestrians carry a per-instance top colour tint.',
    models,
    boxes,
    planes,
    blobShadows: true,
    leashes: [{ person: walkerIdx, dog: dogIdx, bone: 'hand_r', sag: 0.2, radius: 0.014 }],
    camera: { pos: [0, 8.0, 2.4 + 16 * Math.cos(Math.PI / 6)], target: [0, 0, 2.4], fov: 36.87 },
  };
};

scene.strip = () => {
  const p = byId.p10;
  const n = 6,
    sp = 1.25;
  const models = Array.from({ length: n }, (_, k) => ({
    url: url(p),
    clip: '^Walk$',
    time: 0,
    x: (k - (n - 1) / 2) * sp,
    z: 0,
    ry: Math.PI / 2,
    heightM: p.heightM,
    speed: p.clips.Walk.nativeSpeedMps,
  }));
  return {
    title: `Walk-cycle strip, side view: ${p.id} (${p.label}), 6 frames across one left-foot stance`,
    subtitle: `Yellow dot = actual ball of foot. Green post = where a foot planted at stance start would be at that time (ground speed ${p.clips.Walk.nativeSpeedMps} m/s). Dot on post = foot planted. Stance drift, solver at keys: ball ${p.clips.Walk.ballDriftCm} cm, ankle ${p.clips.Walk.ankleDriftCm} cm${verify[`${p.id}/Walk`] ? `; shipped GLB at 2x key rate: ball ${verify[`${p.id}/Walk`].ball} cm, ankle ${verify[`${p.id}/Walk`].ankle} cm` : ''}. Poses spaced 1.25 m apart for legibility.`,
    models,
    plant: true,
    stripAuto: { side: 'l' },
    planes: [{ w: 80, d: 80, color: 0xbfc7d1, x: 0, z: 0 }],
    camera: { pos: [0, 0.95, 11.5], target: [0, 0.85, 0], fov: 21 },
  };
};

// QA: extremes of the walk (arms and legs at max swing) from front, side and back
scene.qa = () => {
  const ids = ['p05', 'p13', 'p16', 'p22', 'p26', 'p28'];
  const models = [],
    labels = [];
  const views = [0, Math.PI / 2, Math.PI];
  ids.forEach((id, i) => {
    const p = byId[id];
    views.forEach((ry, v) => {
      const x = (i - 2.5) * 1.3;
      models.push({
        url: url(p),
        clip: '^Walk$',
        time: walkT(p, v === 1 ? 0.25 : v === 2 ? 0.75 : 0.5),
        x,
        z: -v * 1.9,
        ry,
      });
    });
    labels.push({ at: [x0(i), 0, 0.2], dy: 3, text: `${id}` });
  });
  function x0(i) {
    return (i - 2.5) * 1.3;
  }
  return {
    title: 'QA: walk extremes, three views (front, left side, back), game LOD',
    subtitle: 'Looking for skin through clothing, hem and sleeve gaps, hair and hat clipping.',
    models,
    labels,
    planes: [{ w: 80, d: 80, color: 0xbfc7d1, x: 0, z: 0 }],
    camera: { pos: [0, 3.0, 9.0], target: [0, 0.85, -1.8], fov: 36.87 },
  };
};

// ---- static server
const roots = {
  '/nm/': path.join(pipe, 'node_modules'),
  '/preview/': here,
  '/people/': peopleDir,
  '/cand/': path.join(assets, 'candidates'),
  '/cfg/': cfgDir,
};
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.json': 'application/json',
  '.glb': 'model/gltf-binary',
  '.webp': 'image/webp',
};
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  for (const [pre, dir] of Object.entries(roots)) {
    if (u.startsWith(pre)) {
      const f = path.join(dir, u.slice(pre.length));
      if (!f.startsWith(dir) || !fs.existsSync(f)) break;
      res.writeHead(200, { 'content-type': types[path.extname(f)] ?? 'application/octet-stream' });
      return fs.createReadStream(f).pipe(res);
    }
  }
  res.writeHead(404);
  res.end('not found');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const cacheDir = path.join(os.homedir(), 'Library/Caches/ms-playwright');
const exe =
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ??
  (() => {
    const d = fs
      .readdirSync(cacheDir)
      .filter((x) => x.startsWith('chromium_headless_shell-'))
      .sort()
      .pop();
    return path.join(cacheDir, d, 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell');
  })();
const browser = await chromium.launch({
  executablePath: exe,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const report = {};
for (const name of scenes) {
  const cfg = scene[name]();
  fs.writeFileSync(path.join(cfgDir, `${name}.json`), JSON.stringify(cfg));
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  const logs = [];
  page.on('console', (m) => {
    if (['error', 'warning'].includes(m.type())) logs.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => logs.push(`pageerror ${e.message}`));
  await page.goto(
    `http://127.0.0.1:${port}/preview/viewer.html?cfg=${encodeURIComponent(`/cfg/${name}.json`)}`,
  );
  await page
    .waitForFunction('window.__done === true', null, { timeout: 120000 })
    .catch(() => logs.push('TIMEOUT'));
  await page.waitForTimeout(200);
  const file = path.join(
    outDir,
    {
      lineup: 'a-lineup.png',
      faces: 'b-faces.png',
      street: 'c-street.png',
      strip: 'd-walk-strip.png',
      qa: 'qa-extremes.png',
    }[name] ?? `${name}.png`,
  );
  await page.screenshot({ path: file });
  report[name] = {
    file,
    logs,
    plant: await page.evaluate('window.__plant ?? null'),
    strip: await page.evaluate('window.__strip ?? null'),
    leash: await page.evaluate('window.__leash ?? null'),
    info: (await page.evaluate('window.__info')).slice(0, 3),
  };
  console.log(
    name,
    file,
    logs.length ? logs.slice(0, 5).join(' | ') : 'no console errors/warnings',
  );
  await page.close();
}
fs.writeFileSync(path.join(outDir, 'preview-report.json'), JSON.stringify(report, null, 1));
await browser.close();
server.close();
