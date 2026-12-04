/**
 * The single place an e-signature credential is attached.
 *
 * Every 21 CFR Part 11 payload the app sends must come from
 * `buildESignatureModel` so that, by construction, it carries at most one
 * freshly-minted credential: `kc_token` for SSO users, `password` for everyone
 * else — never both, and never a token cached from an earlier moment. Do not
 * add a second path that attaches either field.
 *
 * Standing alone, this app has no auth client and therefore nothing that can
 * mint or verify a credential (see `lib/auth-client.ts`). The signature is then
 * *uncredentialed*: identity and reason only, which is what the dev-header
 * identity in `store/identityStore.ts` can honestly attest to. The dialog says
 * as much on screen rather than showing a password box that proves nothing.
 * Folded into icorev5, the client is there and the same call signs for real.
 */
import { auth, isAuthAvailable } from '@/lib/auth-client';
import { currentIdentity } from '@/store/identityStore';

export type ESignFormValues = {
  username: string;
  password?: string;
  changeReasonDetail: string;
};

/** True when a password must be collected, i.e. a real credential can be minted. */
export function requiresPassword(): boolean {
  const a = auth();
  return a !== null && !a.isSSOUser();
}

/**
 * The signed payload: identity, reason, and a credential when one can be had.
 *
 * `esign` is undefined when no signature was collected — the model then carries
 * no reason and goes out uncredentialed, same as icorev5's audit-disabled path.
 */
export const buildESignatureModel = async (
  esign?: ESignFormValues,
): Promise<Record<string, unknown>> => {
  const model: Record<string, unknown> = {
    username: esign?.username ?? currentIdentity().userName,
    changeReasonDetail: esign?.changeReasonDetail ?? '',
  };
  // Credential only when a signature was actually collected AND there is a
  // broker to mint against. No client means no credential is possible; the
  // model goes out identity-only rather than carrying an unverifiable secret.
  if (esign && isAuthAvailable()) {
    const a = auth()!;
    try {
      await a.attachCredential(model, { password: esign.password });
    } catch (err) {
      if ((err as { code?: string } | null)?.code !== 'NOT_AUTHENTICATED') throw err;
      // Dead Keycloak session at signing time: popup sign-in recreates it
      // (usually silent via the IdP), then mint against the fresh session.
      // Called from the submit click, so the popup is within user activation.
      await a.reauthenticateSso();
      await a.attachCredential(model, { password: esign.password });
    }
    if (!model.kc_token && !model.password) {
      // The invariant belongs here, not only in the dialog's zod schema: where
      // a credential *can* be minted, a signature must never reach the server
      // without one.
      throw new Error('A password is required to sign.');
    }
  }
  return model;
};

/** User-facing copy for a failed signature — broker errors carry a `code`. */
export function describeSignatureError(err: unknown): string {
  switch ((err as { code?: string } | null)?.code) {
    case 'NOT_AUTHENTICATED':
      return 'Your SSO session ended and could not be renewed. Please sign in again.';
    case 'SSO_DISABLED':
      return 'Single sign-on is unavailable. Contact your administrator.';
    case 'REFRESH_FAILED':
    case 'TIMEOUT':
    case 'BROKER_UNAVAILABLE':
      return 'Could not reach the authentication service. Please try again.';
    default:
      return err instanceof Error ? err.message : 'Signing failed. Please try again.';
  }
}
