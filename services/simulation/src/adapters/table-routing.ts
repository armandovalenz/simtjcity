// Table routing shared by the Db adapters. The Db port addresses items only by
// `{ PK, SK }`, so the adapter decides the table: a `PROJECT#<projectId>` partition lives
// in the Projects_Table (project, membership, study area, scenario, demand pointer and the
// `POST /runs` project-not-deleting `ConditionCheck`), and so does a `SCENARIO#<scenarioId>`
// partition (the scenario versions). Every other partition (`RUN#`, `IDEMP#`, `LIMITS`,
// `USER#`) lives in the Simulations_Table.
export type TableName = 'projects' | 'simulations';

export const PROJECTS_PK_PREFIXES = ['PROJECT#', 'SCENARIO#'] as const;
export const PROJECTS_PK_PREFIX = PROJECTS_PK_PREFIXES[0];
export const GSI1_INDEX = 'GSI1';
export const PROJECT_ITEMS_INDEX = 'ProjectItemsIndex';

export function tableOf(pk: string): TableName {
  return PROJECTS_PK_PREFIXES.some((prefix) => pk.startsWith(prefix)) ? 'projects' : 'simulations';
}

/** Attribute names behind each queryable index of the Simulations_Table. */
export const INDEX_KEYS: Readonly<Record<string, { hash: string; range?: string }>> = Object.freeze(
  {
    [GSI1_INDEX]: { hash: 'GSI1PK', range: 'GSI1SK' },
    [PROJECT_ITEMS_INDEX]: { hash: 'ProjectItemsPK' },
  },
);
