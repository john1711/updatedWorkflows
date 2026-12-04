/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Prefix for every API call; defaults to /api/v2. */
  readonly VITE_API_BASE_URL: string;
  /**
   * Where the role pickers read role names: the workflow API validates role
   * names but never lists them. Defaults to the dev server's
   * /api/v2/_dev/roles. (Studies need no such setting — the workflow API
   * lists the ones its entity reaches.)
   */
  readonly VITE_ROLES_URL: string;
  /**
   * Where the header's dev identity switcher reads the (role, user) pairs it
   * can act as. Defaults to /api/v2/_dev/identities. A real deployment takes
   * the identity from the session instead, and the switcher goes away.
   */
  readonly VITE_IDENTITIES_URL: string;
  /**
   * "true" serves every /api/v2 call from the in-browser mock (src/mock), which
   * implements the v2 schema with the design doc's sample data. Anything else
   * talks to a real backend through the Vite proxy.
   */
  readonly VITE_USE_MOCK: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
