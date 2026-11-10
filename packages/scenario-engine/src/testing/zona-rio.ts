// Loader for the committed Zona Río reference artifacts (`fixtures/zona-rio/reference/`), read
// only. Tests use it for fixture-based boundary checks; it is not part of the engine.
import { readFileSync } from 'node:fs';
import { parseContract, type NetworkIdIndex } from '@simtj/contracts';
import { RoadsFeatureCollectionSchema, type RoadsFeatureCollection } from '@simtj/geospatial';

const REFERENCE_DIR = new URL('../../../../fixtures/zona-rio/reference/', import.meta.url);

export interface ZonaRioArtifacts {
  index: NetworkIdIndex;
  roads: RoadsFeatureCollection;
}

export function loadZonaRioArtifacts(): ZonaRioArtifacts {
  const index = parseContract(
    'NetworkIdIndex',
    JSON.parse(readFileSync(new URL('network-id-index.json', REFERENCE_DIR), 'utf8')),
  );
  if (!index.ok) throw new Error('Zona Río network-id-index.json does not parse');
  return {
    index: index.value,
    roads: RoadsFeatureCollectionSchema.parse(
      JSON.parse(readFileSync(new URL('roads.geojson', REFERENCE_DIR), 'utf8')),
    ),
  };
}
