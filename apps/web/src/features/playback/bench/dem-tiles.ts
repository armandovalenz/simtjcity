// Local raster-dem fixture for the benchmark (task 22.4): Terrain-RGB PNG tiles of the SYNTHETIC
// elevation surface (testing/synthetic-elevation.ts), generated in Node and served through
// `page.route`, so terrain runs need no network. Not a measurement of Tijuana's terrain.
import { crc32, deflateSync } from 'node:zlib';
import { encodeTerrainRgb, syntheticElevation, tileToLngLat } from '../testing/synthetic-elevation';

export const BENCH_DEM_TILE_SIZE = 512;
export const BENCH_DEM_MAX_ZOOM = 12;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([length, body, checksum]);
}

/** An 8-bit RGB PNG of `width` x `height`; `pixel(x, y)` gives the bytes of one pixel. */
export function encodePng(
  width: number,
  height: number,
  pixel: (x: number, y: number) => readonly [number, number, number],
): Buffer {
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const base = y * (width * 3 + 1);
    rows[base] = 0; // filter type: none
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = pixel(x, y);
      rows[base + 1 + x * 3] = r;
      rows[base + 2 + x * 3] = g;
      rows[base + 3 + x * 3] = b;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // colour type: truecolour
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const cache = new Map<string, Buffer>();

/** The Terrain-RGB tile at `z/x/y`, cached for the life of the process. */
export function demTilePng(z: number, x: number, y: number): Buffer {
  const key = `${String(z)}/${String(x)}/${String(y)}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const png = encodePng(BENCH_DEM_TILE_SIZE, BENCH_DEM_TILE_SIZE, (px, py) => {
    const [lon, lat] = tileToLngLat(
      x + (px + 0.5) / BENCH_DEM_TILE_SIZE,
      y + (py + 0.5) / BENCH_DEM_TILE_SIZE,
      z,
    );
    return encodeTerrainRgb(syntheticElevation(lon, lat));
  });
  cache.set(key, png);
  return png;
}

export function demTileJson(base: string): Record<string, unknown> {
  return {
    tilejson: '2.2.0',
    tiles: [`${base}/{z}/{x}/{y}.png`],
    tileSize: BENCH_DEM_TILE_SIZE,
    minzoom: 0,
    maxzoom: BENCH_DEM_MAX_ZOOM,
    encoding: 'mapbox',
    attribution: 'Synthetic benchmark elevation',
  };
}
