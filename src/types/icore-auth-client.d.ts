/**
 * Type declarations for the iCore runtime-served auth client.
 * @icore-auth-client-types v1 2026-08-14 — bump the date on every API change.
 *
 * The implementation is served by the console at `/auth-client/v1.js`; this
 * file is served next to it at `/auth-client/v1.d.ts`. TS consumers hold a
 * machine-synced copy at `src/types/icore-auth-client.d.ts` — refresh it with
 * `npm run sync:auth-types`, NEVER edit it by hand. The console repo's
 * src/auth-client/index.ts is the only source of truth. Usage:
 *
 *   // The URL must be a const, not a literal: a literal specifier makes Rollup
 *   // fail the build and tsc raise TS2307 for a module that only exists on the
 *   // deployed console. See docs/auth-client.md in the console repo.
 *   const CLIENT_URL = "/auth-client/v1.js"
 *   const auth: typeof import("icore-auth-client") =
 *     await import(/* @vite-ignore *\/ CLIENT_URL)
 */
declare module "icore-auth-client" {
  export type IcoreUser = {
    id: string
    name: string
    email: string
    initials: string
    role: string
  }

  export type JwtPayload = {
    iss?: string
    sub?: string | number
    exp?: number
    iat?: number
    username?: string
    role_id?: number
    organization_id?: number
    organization_name?: string
    scope?: string
    user_type?: string
    assignedApplications?: { applicationId: number; name: string }[]
    [claim: string]: unknown
  }

  export type BrokerErrorCode =
    | "NOT_AUTHENTICATED"
    | "REFRESH_FAILED"
    | "SSO_DISABLED"
    | "TIMEOUT"
    | "BROKER_UNAVAILABLE"

  export class BrokerError extends Error {
    readonly code: BrokerErrorCode
  }

  /** The current app JWT, or null when missing/expired. */
  export function getToken(): string | null

  /** Decoded payload of the current app JWT, or null. */
  export function getPayload(): JwtPayload | null

  export function getUser(): IcoreUser | null

  /** True when the signed-in user came through Keycloak SSO. */
  export function isSSOUser(): boolean

  /** True when the JWT's assignedApplications include `appName`. */
  export function hasApplication(appName: string): boolean

  /**
   * Fires when the session changes from another tab or app (token refresh,
   * platform-wide logout). Returns an unsubscribe function.
   */
  export function onAuthChange(callback: (token: string | null) => void): () => void

  /** Send the user to the console login, resuming `returnUrl` after success. */
  export function redirectToLogin(returnUrl?: string): void

  /**
   * Send the user to the console root, with no resume target. Use for a 401
   * that logging in cannot fix — `redirectToLogin` resumes the failed path, so
   * a still-valid session bounces back into it and loops.
   */
  export function redirectToConsole(): void

  /** Platform-wide logout via the console's /logout route. */
  export function logout(): void

  /** Enforce SSO session policy in this tab (idle death → login redirect;
   * Session-Max death → lazy e-sign reauth). No-op for local-auth users.
   * Call once at boot, after loadAuth(). */
  export function startSessionWatch(): void
  /** Interactive SSO re-auth in a popup. Call from a user gesture. Resolves
   * once a fresh Keycloak session exists (retry attachCredential after);
   * rejects on blocked/cancelled/timeout; runs platform logout on terminal
   * sign-in failure. */
  export function reauthenticateSso(timeoutMs?: number): Promise<void>

  /**
   * Fresh Keycloak token for the signed-in SSO user (e-signature credential).
   * Throws BrokerError on failure; on NOT_AUTHENTICATED call redirectToLogin().
   */
  export function requestKcToken(opts?: {
    minValidity?: number
    timeoutMs?: number
  }): Promise<string>

  /**
   * Attach exactly one credential to an e-signature model: a fresh kc_token
   * for SSO users, else `password` when given — never both. Rethrows
   * BrokerError from requestKcToken().
   */
  export function attachCredential<T extends Record<string, unknown>>(
    model: T,
    opts?: { password?: string },
  ): Promise<T>

  /**
   * Wire an axios instance into the shared session: Bearer injection, plus a
   * redirect on a missing/expired token or a 401. A 401 while a valid token is
   * held goes to the console root rather than login, which would resume the
   * failed request and loop.
   */
  export function attachAuthInterceptor(instance: {
    interceptors: {
      // Deliberately loose: must accept a real AxiosInstance, whose `use`
      // signatures are narrower generics than the client can name.
      request: { use: (...args: never[]) => unknown }
      response: { use: (...args: never[]) => unknown }
    }
  }): void
}
