// A local raster-dem fixture for browser tests (test use only, task 23.2). MapLibre fetches the
// TileJSON and the tiles through a registered protocol, so no network request leaves the page. The
// surface is SYNTHETIC: a smooth slope in Mapbox Terrain-RGB encoding, labeled as such, not a
// measurement of Tijuana's terrain.
import { addProtocol, removeProtocol } from 'maplibre-gl';
import { encodeTerrainRgb, syntheticElevation, tileToLngLat } from './synthetic-elevation';

export { syntheticElevation };

export const DEM_PROTOCOL = 'simtj-dem';
export const DEM_TILEJSON_URL = `${DEM_PROTOCOL}://tilejson`;
export const DEM_TILE_SIZE = 512;
export const DEM_MAX_ZOOM = 12;

async function renderTile(z: number, x: number, y: number): Promise<ArrayBuffer> {
  const canvas = new OffscreenCanvas(DEM_TILE_SIZE, DEM_TILE_SIZE);
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('2D canvas is required for the DEM fixture');
  const image = context.createImageData(DEM_TILE_SIZE, DEM_TILE_SIZE);
  for (let py = 0; py < DEM_TILE_SIZE; py += 1) {
    for (let px = 0; px < DEM_TILE_SIZE; px += 1) {
      const [lon, lat] = tileToLngLat(
        x + (px + 0.5) / DEM_TILE_SIZE,
        y + (py + 0.5) / DEM_TILE_SIZE,
        z,
      );
      const [r, g, b] = encodeTerrainRgb(syntheticElevation(lon, lat));
      const i = (py * DEM_TILE_SIZE + px) * 4;
      image.data[i] = r;
      image.data[i + 1] = g;
      image.data[i + 2] = b;
      image.data[i + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  return (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer();
}

/** Registers the protocol; returns the function that removes it. */
export function registerDemProtocol(): () => void {
  addProtocol(DEM_PROTOCOL, async (params) => {
    if (params.url === DEM_TILEJSON_URL) {
      return {
        data: {
          tilejson: '2.2.0',
          tiles: [`${DEM_PROTOCOL}://{z}/{x}/{y}`],
          tileSize: DEM_TILE_SIZE,
          minzoom: 0,
          maxzoom: DEM_MAX_ZOOM,
          encoding: 'mapbox',
          attribution: 'Synthetic test elevation',
        },
      };
    }
    const [z, x, y] = params.url
      .slice(`${DEM_PROTOCOL}://`.length)
      .split('/')
      .map((part) => Number(part));
    return { data: await renderTile(z as number, x as number, y as number) };
  });
  return () => {
    removeProtocol(DEM_PROTOCOL);
  };
}
