// Session store (Requirements 1.13, 17.4). The reader goes to Feature_Modules through
// `src/shared/index.ts`; the writer is created and held in `src/app/` only.
import type { Role } from '@simtj/contracts';

export type ProjectId = string;

/** How the session was established. Non-secret; absent means `emailCode`. */
export type SignInMethod = 'emailCode' | 'password';

/** Held in memory only. Claims and cache keys use `userSub`, never email or name (1.13). */
export interface SessionClaims {
  readonly userSub: string;
  readonly name?: string;
  readonly email?: string;
  readonly role: Role | null;
  readonly origin: string;
  readonly signInMethod?: SignInMethod;
  readonly accessExp: number;
}

export interface SessionSnapshot {
  readonly status: 'signedOut' | 'resolving' | 'authenticated';
  readonly claims: SessionClaims | null;
  readonly role: Role | null;
  readonly activeProjectId: ProjectId | null;
  readonly visibleProjectIds: ReadonlySet<ProjectId>;
}

/** Read-only handle (17.4). It has no setter. */
export interface SessionReader {
  getSnapshot: () => SessionSnapshot;
  subscribe: (listener: () => void) => () => void;
}

/** `src/app/` only. */
export interface SessionWriter {
  setClaims(claims: SessionClaims | null): void;
  setActiveProject(id: ProjectId | null): void;
  addVisibleProjects(ids: readonly ProjectId[]): void;
  clearVisibleProjects(): void;
}

const EMPTY: ReadonlySet<ProjectId> = new Set<ProjectId>();

/** A new store starts as `resolving` until the Auth_Module publishes its first claims value. */
export function createSessionStore(): { reader: SessionReader; writer: SessionWriter } {
  let snapshot: SessionSnapshot = {
    status: 'resolving',
    claims: null,
    role: null,
    activeProjectId: null,
    visibleProjectIds: EMPTY,
  };
  const listeners = new Set<() => void>();

  function publish(next: SessionSnapshot): void {
    snapshot = next;
    for (const listener of [...listeners]) listener();
  }

  const reader: SessionReader = {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };

  const writer: SessionWriter = {
    setClaims(claims) {
      if (claims === null) {
        // Sign-out or session end: nothing about the user or their projects stays.
        publish({
          status: 'signedOut',
          claims: null,
          role: null,
          activeProjectId: null,
          visibleProjectIds: EMPTY,
        });
        return;
      }
      publish({ ...snapshot, status: 'authenticated', claims, role: claims.role });
    },
    setActiveProject(id) {
      if (snapshot.activeProjectId === id) return;
      publish({ ...snapshot, activeProjectId: id });
    },
    addVisibleProjects(ids) {
      const fresh = ids.filter((id) => !snapshot.visibleProjectIds.has(id));
      if (fresh.length === 0) return;
      publish({
        ...snapshot,
        visibleProjectIds: new Set([...snapshot.visibleProjectIds, ...fresh]),
      });
    },
    clearVisibleProjects() {
      if (snapshot.visibleProjectIds.size === 0) return;
      publish({ ...snapshot, visibleProjectIds: EMPTY });
    },
  };

  return { reader, writer };
}
