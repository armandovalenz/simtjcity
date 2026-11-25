export type StoredItem = Readonly<Record<string, unknown>>;
export interface Residue {
  readonly items: readonly StoredItem[];
  readonly keys: readonly string[];
}

function refersTo(value: string, projectId: string): boolean {
  if (value === projectId || value === `PROJECTITEMS#${projectId}`) return true;
  return value.split(/[#/]/).includes(projectId);
}

export function findProjectResidue(
  projectId: string,
  items: readonly StoredItem[],
  objectKeys: readonly string[],
): Residue {
  const deletionPk = `PROJECTDELETION#${projectId}`;
  const mine = items.filter((it) => {
    if (it['PK'] === deletionPk && it['SK'] === 'META') return false;
    return Object.values(it).some((v) => typeof v === 'string' && refersTo(v, projectId));
  });
  return { items: mine, keys: objectKeys.filter((k) => k.startsWith(`projects/${projectId}/`)) };
}
