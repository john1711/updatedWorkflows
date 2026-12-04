import { create } from 'zustand';

/**
 * Who the API thinks we are.
 *
 * icorev5 proper authenticates with a JWT and derives (user, role) server-side.
 * The workflow v2 dev server replaces that with two headers — `x-user` and
 * `x-role-id` (devserver/server.js) — because it has no auth stack. Everything
 * role-dependent in this app (which worklists you see, which transitions you
 * may run) therefore hangs off this store, and `axiosClient` turns it into
 * request headers.
 *
 * When this frontend is folded into icorev5, delete the header interceptor and
 * keep the store: the same shape is what a real session would populate.
 */
export interface Identity {
  userName: string;
  roleId: number;
  /** Display-only; the API only ever sees roleId. */
  roleName: string;
}

/*
 * The identities on offer are not listed here: the switcher reads them from
 * the API (`features/reference/api.ts` -> /api/v2/_dev/identities), so they
 * are whatever the database actually holds. Only the current one is stored.
 */

const STORAGE_KEY = 'workflow-v2-schema.identity';

const DEFAULT_IDENTITY: Identity = { userName: 'admin@indx.ai', roleId: 1, roleName: 'Workflow Admin' };

function load(): Identity {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_IDENTITY;
    const parsed = JSON.parse(raw) as Partial<Identity>;
    if (typeof parsed.roleId !== 'number' || !parsed.userName) return DEFAULT_IDENTITY;
    return { userName: parsed.userName, roleId: parsed.roleId, roleName: parsed.roleName || String(parsed.roleId) };
  } catch {
    return DEFAULT_IDENTITY;
  }
}

interface IdentityState {
  identity: Identity;
  setIdentity: (identity: Identity) => void;
}

export const useIdentityStore = create<IdentityState>((set) => ({
  identity: load(),
  setIdentity: (identity) => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(identity));
    } catch {
      /* best-effort persistence */
    }
    set({ identity });
  },
}));

/** Non-reactive read, for use inside axios interceptors. */
export const currentIdentity = () => useIdentityStore.getState().identity;
