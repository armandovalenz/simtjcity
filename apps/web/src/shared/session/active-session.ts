// The installed session reader. `src/app/` installs it once at bootstrap; the hooks and `can`
// read it, so Feature_Modules never receive a store handle.
import type { SessionReader, SessionSnapshot } from './session-store';

let active: SessionReader | null = null;

/** `src/app/` only. Pass `null` to uninstall (tests). */
export function installSessionReader(reader: SessionReader | null): void {
  active = reader;
}

export function getSessionReader(): SessionReader {
  if (active === null) throw new Error('The session store is not installed.');
  return active;
}

export function getSessionSnapshot(): SessionSnapshot {
  return getSessionReader().getSnapshot();
}
