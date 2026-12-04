/**
 * The console-hosted auth client (`/auth-client/v1.js`), if there is one.
 *
 * icorev5 owns the only keycloak-js runtime on the platform and serves this
 * module at runtime, which is what lets `lib/esignature.ts` mint a real
 * credential. This app does not ship it and, standing alone, has no auth stack
 * at all — identity is the `x-user` / `x-role-id` header switcher in
 * `store/identityStore.ts`.
 *
 * So the client is *optional* here, and that is the whole point of this module:
 * `loadAuth()` never throws, and `auth()` returns null when the console is not
 * hosting us. The e-signature path reads that as "no credential can be minted"
 * and collects an uncredentialed signature rather than pretending to verify
 * one. Fold this app into icorev5 and the same code starts signing for real,
 * with nothing to change here.
 */
import type * as IcoreAuth from 'icore-auth-client';

type AuthClient = typeof IcoreAuth;

let client: AuthClient | null = null;
let attempted = false;

// Held in a const so neither tsc nor the bundler tries to resolve it: the file
// exists only on the deployed console, never in this repo's build.
const CLIENT_URL = '/auth-client/v1.js';

/**
 * Resolves whether or not the console is there. Call once at boot, before
 * render, which is what makes the synchronous `auth()` accessor safe.
 */
export async function loadAuth(): Promise<void> {
  if (attempted) return;
  attempted = true;
  try {
    client = (await import(/* @vite-ignore */ CLIENT_URL)) as AuthClient;
  } catch {
    // Standalone: no console, no broker, no credentials to mint. Not an error
    // — `isAuthAvailable()` is how callers find out.
    client = null;
  }
}

/** The loaded client, or null when running without a console behind us. */
export function auth(): AuthClient | null {
  return client;
}

/** True when a credential can actually be minted and verified. */
export function isAuthAvailable(): boolean {
  return client !== null;
}
