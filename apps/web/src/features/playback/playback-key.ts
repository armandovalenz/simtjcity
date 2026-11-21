import type { MessageKey } from '../../shared';

/** Any `playback.*` key of the shell Message_Catalog; an unknown key fails `pnpm typecheck`. */
export type PlaybackKey = Extract<MessageKey, `playback.${string}`>;
