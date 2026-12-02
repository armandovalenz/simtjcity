// Spín prompts of the context menu (Requirement 32). Pure. Each kind of item has 3 to 5 prepared
// questions in the catalog. A prompt names the item by what the user sees ("road segment Avenida
// Revolución"), asks for an explanation or for proposals to review, and never asks for a predicted
// result: nothing here has been simulated. The menu only writes the text into Spín's message box.
import type { LocalMessageKey, MessageParams } from '../i18n/editor-messages';
import type { TargetKind } from './menu-model';
/** Which prompt set an item uses: an intersection with a signal has its own questions. */
export type PromptSet = 'edge' | 'junction' | 'signal' | 'stop' | 'route' | 'zone' | 'line';
export const PROMPT_KEYS: Readonly<Record<PromptSet, readonly LocalMessageKey[]>> = {
  edge: [
    'editor.menu.prompt.edge.explain',
    'editor.menu.prompt.edge.reverse',
    'editor.menu.prompt.edge.routes',
    'editor.menu.prompt.edge.delay',
  ],
  junction: [
    'editor.menu.prompt.junction.explain',
    'editor.menu.prompt.junction.addSignal',
    'editor.menu.prompt.junction.delay',
  ],
  signal: [
    'editor.menu.prompt.signal.explain',
    'editor.menu.prompt.signal.green',
    'editor.menu.prompt.signal.remove',
    'editor.menu.prompt.signal.delay',
  ],
  stop: [
    'editor.menu.prompt.stop.routes',
    'editor.menu.prompt.stop.headway',
    'editor.menu.prompt.stop.explain',
  ],
  route: [
    'editor.menu.prompt.route.explain',
    'editor.menu.prompt.route.stops',
    'editor.menu.prompt.route.headway',
  ],
  zone: [
    'editor.menu.prompt.zone.demand',
    'editor.menu.prompt.zone.lines',
    'editor.menu.prompt.zone.represents',
  ],
  line: [
    'editor.menu.prompt.line.represents',
    'editor.menu.prompt.line.volumes',
    'editor.menu.prompt.line.zones',
  ],
};
export const ITEM_WORD_KEYS: Readonly<Record<TargetKind, LocalMessageKey>> = {
  edge: 'editor.menu.item.edge',
  junction: 'editor.menu.item.junction',
  stop: 'editor.menu.item.stop',
  route: 'editor.menu.item.route',
  zone: 'editor.menu.item.zone',
  desireLine: 'editor.menu.item.desireLine',
};
export function promptSetFor(kind: TargetKind, signalized: boolean): PromptSet {
  switch (kind) {
    case 'edge':
      return 'edge';
    case 'junction':
      return signalized ? 'signal' : 'junction';
    case 'stop':
      return 'stop';
    case 'route':
      return 'route';
    case 'zone':
      return 'zone';
    case 'desireLine':
      return 'line';
  }
}
type Translate = (key: LocalMessageKey, params?: MessageParams) => string;
/** "road segment Avenida Revolución": the kind word, then the user-facing label. */
export function itemPhrase(t: Translate, kind: TargetKind, label: string): string {
  return t('editor.menu.item.phrase', { word: t(ITEM_WORD_KEYS[kind]), label });
}
/** The prepared questions of an item, in menu order. */
export function promptsFor(
  t: Translate,
  kind: TargetKind,
  label: string,
  signalized = false,
): ReadonlyArray<{ readonly key: LocalMessageKey; readonly text: string }> {
  const item = itemPhrase(t, kind, label);
  return PROMPT_KEYS[promptSetFor(kind, signalized)].map((key) => ({
    key,
    text: t(key, { item }),
  }));
}
