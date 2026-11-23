// @vitest-environment node
// Plain-language copy (scenario-setup-ux R2.1, R2.5, R2.7, R2.9): the user-facing text of the
// concepts in the Plain_Term table never uses the SUMO or code word in the same locale, and the
// truthfulness labels stay as they are.
import { describe, expect, it } from 'vitest';
import en from './i18n/en-US.json';
import es from './i18n/es-MX.json';

type Key = keyof typeof en;

const TERMS: ReadonlyArray<{
  readonly keys: readonly Key[];
  readonly technical: { readonly en: readonly string[]; readonly es: readonly string[] };
}> = [
  {
    keys: [
      'editor.zones.heading',
      'editor.zones.choose',
      'editor.zones.listLabel',
      'editor.zones.revision',
      'editor.zones.save',
      'editor.zones.saved',
      'editor.zones.none',
      'editor.zones.noZones',
      'editor.zones.pointerOption',
    ],
    technical: { en: ['zone set', 'zone'], es: ['conjunto de zonas', 'zona'] },
  },
  {
    keys: ['editor.zones.kind.INTERNAL', 'editor.zones.kind.SURROUNDING'],
    technical: { en: ['zone'], es: ['zona'] },
  },
  {
    keys: [
      'editor.trafficInput.source',
      'editor.trafficInput.sink',
      'editor.trafficInput.state.SOURCE',
      'editor.trafficInput.state.SINK',
      'editor.trafficInput.state.BOTH',
    ],
    technical: {
      en: ['source', 'sink', 'traffic enters', 'traffic leaves'],
      es: ['origen', 'destino', 'sumidero'],
    },
  },
  {
    keys: [
      'editor.zones.gatewayLabel',
      'editor.zones.gatewaysOf',
      'editor.zones.linkGateway',
      'editor.zones.tool.gatewayEdge',
      'editor.trafficInput.gateway',
    ],
    technical: { en: ['gateway'], es: ['acceso a', 'puerta'] },
  },
  {
    keys: ['editor.od.title', 'editor.desireLines.none', 'editor.desireLines.notSimulated'],
    technical: { en: ['od table', 'od matrix', 'zones'], es: ['tabla od', 'matriz od', 'zonas'] },
  },
  {
    keys: [
      'editor.createScenario.demandRevision',
      'editor.createScenario.demandRequired',
      'editor.demandSwitch.open',
      'editor.demandSwitch.confirm',
      'editor.demandSwitch.done',
      'editor.demandSwitch.warning',
      'editor.demandSwitch.noOther',
      'editor.demand.buildStatus.READY',
    ],
    technical: { en: ['demand revision'], es: ['revisión de demanda'] },
  },
  {
    keys: ['editor.network.summary'],
    technical: {
      en: ['lanes', 'sumo', 'turn movements'],
      es: ['carriles', 'sumo', 'movimientos de giro'],
    },
  },
];

describe('Plain_Term copy (R2)', () => {
  for (const row of TERMS) {
    for (const key of row.keys) {
      it(`${key} avoids the technical term in both locales`, () => {
        for (const [locale, catalog] of [
          ['en', en],
          ['es', es],
        ] as const) {
          const value = catalog[key].replace(/\{\w+\}/g, '').toLowerCase();
          for (const word of row.technical[locale]) {
            expect(value, `${locale} ${key}`).not.toContain(word);
          }
        }
        expect(es[key]).not.toBe(en[key]);
      });
    }
  }

  it('the network summary says intersections and road segments, and the SUMO counts are in the technical line (R2.5)', () => {
    expect(en['editor.network.summary']).toBe(
      '{junctions} intersections and {edges} road segments in this area',
    );
    expect(en['editor.network.technical']).toContain('SUMO');
    expect(en['editor.network.technical']).toContain('{lanes}');
    expect(en['editor.network.technical']).toContain('{connections}');
  });

  it('the truthfulness labels are unchanged (R2.8)', () => {
    expect(en['editor.demand.syntheticLabel']).toBe('SYNTHETIC DEMAND');
    expect(en['editor.mapKey.syntheticLine']).toBe(
      'Synthetic demand: assumed volumes, not observed.',
    );
    expect(es['editor.mapKey.syntheticLine']).toMatch(/^Demanda sintética:/);
  });

  it('the road-name fallbacks never show a raw ID (R2.4)', () => {
    expect(en['editor.road.near']).toBe('Unnamed road near {street}');
    expect(en['editor.road.unnamed']).toBe('Unnamed road segment');
    expect(en['editor.road.near']).not.toMatch(/\{(edge|id)/i);
  });
});
