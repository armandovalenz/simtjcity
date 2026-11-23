// Software and data credits shown on the About page. Names, licences and URLs are proper nouns and
// are not translated; each role is a Message_Catalog key (`about.role_<id>`). Every entry was
// checked against the repo, see `credits.test.ts` and the notes on each group.

export type CreditGroup = 'software' | 'data' | 'services' | 'assets';

export interface Credit {
  readonly id: string;
  readonly name: string;
  /** SPDX identifier where one exists, otherwise the licence or terms name. */
  readonly licence: string;
  readonly url: string;
  readonly group: CreditGroup;
}

/** Exact attribution text OpenStreetMap asks for, shown on its own line. Not translated. */
export const OSM_ATTRIBUTION = '© OpenStreetMap contributors';
export const OSM_COPYRIGHT_URL = 'https://www.openstreetmap.org/copyright';

export const CREDITS = [
  // Simulation and data. SUMO 1.28.0 is pinned in `uv.lock` and `containers/sumo-runner`.
  {
    id: 'sumo',
    name: 'Eclipse SUMO',
    licence: 'EPL-2.0 OR GPL-2.0-or-later',
    url: 'https://eclipse.dev/sumo/',
    group: 'software',
  },
  {
    id: 'openStreetMap',
    name: 'OpenStreetMap',
    licence: 'ODbL-1.0',
    url: OSM_COPYRIGHT_URL,
    group: 'data',
  },
  {
    id: 'mapTiler',
    name: 'MapTiler',
    licence: 'MapTiler Terms of Service',
    url: 'https://www.maptiler.com/copyright/',
    group: 'data',
  },
  // Web app, from the pnpm catalog.
  {
    id: 'mapLibre',
    name: 'MapLibre GL JS',
    licence: 'BSD-3-Clause',
    url: 'https://maplibre.org/',
    group: 'software',
  },
  {
    id: 'threeJs',
    name: 'Three.js',
    licence: 'MIT',
    url: 'https://threejs.org/',
    group: 'software',
  },
  { id: 'react', name: 'React', licence: 'MIT', url: 'https://react.dev/', group: 'software' },
  {
    id: 'lucide',
    name: 'Lucide',
    licence: 'ISC',
    url: 'https://lucide.dev/',
    group: 'software',
  },
  {
    id: 'inter',
    name: 'Inter',
    licence: 'OFL-1.1',
    url: 'https://rsms.me/inter/',
    group: 'software',
  },
  {
    id: 'spaceGrotesk',
    name: 'Space Grotesk',
    licence: 'OFL-1.1',
    url: 'https://fonts.google.com/specimen/Space+Grotesk',
    group: 'software',
  },
  // Python pipeline and product agents, from the pyproject files.
  {
    id: 'pyproj',
    name: 'pyproj and PROJ',
    licence: 'MIT',
    url: 'https://proj.org/',
    group: 'software',
  },
  {
    id: 'shapely',
    name: 'Shapely',
    licence: 'BSD-3-Clause',
    url: 'https://shapely.readthedocs.io/',
    group: 'software',
  },
  {
    id: 'pyosmium',
    name: 'pyosmium',
    licence: 'BSD-2-Clause',
    url: 'https://osmcode.org/pyosmium/',
    group: 'software',
  },
  {
    id: 'strands',
    name: 'Strands Agents',
    licence: 'Apache-2.0',
    url: 'https://strandsagents.com/',
    group: 'software',
  },
  {
    id: 'agentCore',
    name: 'Amazon Bedrock AgentCore',
    licence: 'Apache-2.0 (SDK)',
    url: 'https://aws.amazon.com/bedrock/agentcore/',
    group: 'services',
  },
  {
    id: 'aws',
    name: 'Amazon Web Services',
    licence: 'AWS Customer Agreement',
    url: 'https://aws.amazon.com/',
    group: 'services',
  },
  // 3D models: every shipped file is CC0 1.0 (`features/playback/assets/LICENSES.md`). CC0 asks
  // for no attribution; these credits are given with thanks.
  {
    id: 'kenney',
    name: 'Kenney',
    licence: 'CC0-1.0',
    url: 'https://kenney.nl/assets/car-kit',
    group: 'assets',
  },
  {
    id: 'quaternius',
    name: 'Quaternius',
    licence: 'CC0-1.0',
    url: 'https://quaternius.com/',
    group: 'assets',
  },
  {
    id: 'rgsdev',
    name: 'Raphael Goncalves (Rgsdev)',
    licence: 'CC0-1.0',
    url: 'https://opengameart.org/content/free-low-poly-vehicles-pack',
    group: 'assets',
  },
  {
    id: 'eracoon',
    name: 'eracoon',
    licence: 'CC0-1.0',
    url: 'https://opengameart.org/content/vehicles-assets-pt1',
    group: 'assets',
  },
  {
    id: 'kayLousberg',
    name: 'Kay Lousberg',
    licence: 'CC0-1.0',
    url: 'https://poly.pizza/m/BG0KAhmGDt',
    group: 'assets',
  },
  {
    id: 'aliceCassie',
    name: 'AliceCassie',
    licence: 'CC0-1.0',
    url: 'https://poly.pizza/m/j20srJUjpB',
    group: 'assets',
  },
  {
    id: 'makeHuman',
    name: 'MakeHuman community',
    licence: 'CC0-1.0',
    url: 'https://static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html',
    group: 'assets',
  },
] as const satisfies readonly Credit[];

export type CreditId = (typeof CREDITS)[number]['id'];
/** The catalog key of a credit's role line. */
export type CreditRoleKey = `about.role_${CreditId}`;

export const CREDIT_GROUPS: readonly CreditGroup[] = ['software', 'data', 'services', 'assets'];
