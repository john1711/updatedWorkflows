import * as React from 'react';
import { create } from 'zustand';

import { referenceApi } from '@/features/reference/api';
import { workflowApi } from '@/features/workflows/api';
import type { WorkflowEntity } from '@/features/workflows/types';

/**
 * The two lists the studio's pickers are built from — the entities a workflow
 * can be anchored to, and the role names it may name — both fetched, neither
 * hard-coded.
 *
 * Entities come from `GET /workflows/entities`, which is the same registry
 * `POST /workflows` validates against, so the picker cannot drift from the
 * server. Roles come from the configurable roles endpoint
 * (`features/reference/api.ts`), because the workflow API validates role names
 * against the live `role` table but has no endpoint that lists it.
 *
 * `learnRoles` unions in the names a loaded document already uses. That is not
 * a substitute for the fetch: it keeps a role the endpoint no longer returns
 * from vanishing out of the document that still references it.
 */

type Status = 'idle' | 'loading' | 'ready' | 'error';

interface ReferenceState {
  entities: WorkflowEntity[];
  entitiesStatus: Status;
  entitiesError: string | null;
  /** Fetched role names unioned with the ones loaded documents reference. */
  roles: string[];
  rolesStatus: Status;
  rolesError: string | null;

  loadEntities: (force?: boolean) => Promise<void>;
  loadRoles: (force?: boolean) => Promise<void>;
  learnRoles: (roles: string[]) => void;
}

/** Fetched and seen names are kept apart so a refetch cannot drop either. */
let fetchedRoles: string[] = [];
let seenRoles: string[] = [];
const union = () => [...new Set([...fetchedRoles, ...seenRoles])].sort();

/** One request per list, however many components ask while it is in flight. */
let entitiesInFlight: Promise<void> | null = null;
let rolesInFlight: Promise<void> | null = null;

const message = (err: unknown) =>
  (err as { message?: string } | undefined)?.message || 'Request failed';

export const useReferenceStore = create<ReferenceState>((set, get) => ({
  entities: [],
  entitiesStatus: 'idle',
  entitiesError: null,
  roles: [],
  rolesStatus: 'idle',
  rolesError: null,

  loadEntities: (force = false) => {
    const { entitiesStatus } = get();
    if (!force && (entitiesStatus === 'ready' || entitiesStatus === 'loading')) {
      return entitiesInFlight ?? Promise.resolve();
    }
    set({ entitiesStatus: 'loading', entitiesError: null });
    entitiesInFlight = workflowApi
      .entities()
      .then((entities) => {
        set({ entities, entitiesStatus: 'ready', entitiesError: null });
      })
      .catch((err: unknown) => {
        // Left empty rather than falling back to a guess: a picker that
        // offers entities the server would reject is worse than one that
        // says it could not load them.
        set({ entities: [], entitiesStatus: 'error', entitiesError: message(err) });
      })
      .finally(() => {
        entitiesInFlight = null;
      });
    return entitiesInFlight;
  },

  loadRoles: (force = false) => {
    const { rolesStatus } = get();
    if (!force && (rolesStatus === 'ready' || rolesStatus === 'loading')) {
      return rolesInFlight ?? Promise.resolve();
    }
    set({ rolesStatus: 'loading', rolesError: null });
    rolesInFlight = referenceApi
      .roles()
      .then((roles) => {
        fetchedRoles = roles.map((r) => r.roleName);
        set({ roles: union(), rolesStatus: 'ready', rolesError: null });
      })
      .catch((err: unknown) => {
        // The names already seen in documents remain usable: an author can
        // still type one, and the server has the final say on every save.
        set({ roles: union(), rolesStatus: 'error', rolesError: message(err) });
      })
      .finally(() => {
        rolesInFlight = null;
      });
    return rolesInFlight;
  },

  learnRoles: (roles) =>
    set((state) => {
      const before = seenRoles.length;
      seenRoles = [...new Set([...seenRoles, ...roles.filter(Boolean)])];
      if (seenRoles.length === before) return state;
      const next = union();
      return next.join() === state.roles.join() ? state : { roles: next };
    }),
}));

/* ------------------------------------------------------------------ */
/* Hooks                                                              */
/* ------------------------------------------------------------------ */

/**
 * The entity registry, fetched on first use. Every caller shares one request,
 * so mounting the create dialog and the settings card does not fetch twice.
 */
export function useEntities() {
  const entities = useReferenceStore((s) => s.entities);
  const status = useReferenceStore((s) => s.entitiesStatus);
  const error = useReferenceStore((s) => s.entitiesError);
  const loadEntities = useReferenceStore((s) => s.loadEntities);

  React.useEffect(() => {
    void loadEntities();
  }, [loadEntities]);

  const names = React.useMemo(() => entities.map((e) => e.entityName), [entities]);
  return { entities, names, status, error, reload: () => loadEntities(true) };
}

/** Role names for the pickers, fetched on first use. */
export function useRoles() {
  const roles = useReferenceStore((s) => s.roles);
  const status = useReferenceStore((s) => s.rolesStatus);
  const error = useReferenceStore((s) => s.rolesError);
  const loadRoles = useReferenceStore((s) => s.loadRoles);

  React.useEffect(() => {
    void loadRoles();
  }, [loadRoles]);

  return { roles, status, error, reload: () => loadRoles(true) };
}

/** Test seam: drops fetched and learned names so suites do not leak into each other. */
export function resetReferenceStore() {
  fetchedRoles = [];
  seenRoles = [];
  entitiesInFlight = null;
  rolesInFlight = null;
  useReferenceStore.setState({
    entities: [],
    entitiesStatus: 'idle',
    entitiesError: null,
    roles: [],
    rolesStatus: 'idle',
    rolesError: null,
  });
}
