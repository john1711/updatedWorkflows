import * as React from 'react';
import { PenLine, ShieldAlert } from 'lucide-react';

import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { isAuthAvailable } from '@/lib/auth-client';
import {
  buildESignatureModel, describeSignatureError, requiresPassword, type ESignFormValues,
} from '@/lib/esignature';
import { currentIdentity } from '@/store/identityStore';

export type { ESignFormValues };

/** Shortest reason the server will take seriously, and what icorev5 enforces. */
const MIN_REASON = 5;

interface ESignatureDialogProps {
  open: boolean;
  title?: string;
  description?: string;
  /** Extra content above the reason box — a blocker list or impact summary. */
  children?: React.ReactNode;
  /** Holds the submit button even with a valid signature: `children` has an unmet condition. */
  confirmDisabled?: boolean;
  confirmLabel?: string;
  /**
   * Receives the finished model — the dialog owns the signing round-trip
   * (`buildESignatureModel`), so it stays open on "Signing…" until the
   * credential is minted, and only then hands off to the call site.
   */
  onConfirm: (model: Record<string, unknown>, values: ESignFormValues) => void | Promise<void>;
  onCancel: () => void;
}

/**
 * Collects a 21 CFR Part 11 electronic signature: the reason that lands on
 * every audit row the request writes, plus the credential that attests who
 * gave it.
 *
 * Supersedes `ReasonDialog` at every privileged mutation — a reason alone is
 * an audit note, not a signature, and stacking two dialogs to collect both
 * would make the reason and the credential separate acts when the regulation
 * treats them as one.
 *
 * Degrades honestly. Where no auth client is loaded there is no broker to mint
 * a credential against and nothing server-side to verify one, so the password
 * field is not shown and the signature goes out identity-only, with a notice
 * saying so. Showing a password box that is ignored end-to-end would assert an
 * identity check that never happened, which is the one thing a Part 11 control
 * must never do. See `lib/auth-client.ts`.
 */
export function ESignatureDialog({
  open,
  title = 'Electronic Signature',
  description,
  children,
  confirmDisabled = false,
  confirmLabel = 'Sign & Submit',
  onConfirm,
  onCancel,
}: ESignatureDialogProps) {
  // Read once per mount: whether a credential is possible does not change
  // while a dialog is open.
  const verified = React.useMemo(() => isAuthAvailable(), []);
  const needsPassword = React.useMemo(() => requiresPassword(), []);

  const [reason, setReason] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [signError, setSignError] = React.useState<string | null>(null);
  const [signing, setSigning] = React.useState(false);

  const username = currentIdentity().userName;

  // A fresh signature per opening. Carrying the last reason or password over
  // would attribute this act to the previous one's justification.
  React.useEffect(() => {
    if (open) {
      setReason('');
      setPassword('');
      setSignError(null);
      setSigning(false);
    }
  }, [open]);

  const trimmedReason = reason.trim();
  const reasonTooShort = trimmedReason.length > 0 && trimmedReason.length < MIN_REASON;
  const complete = trimmedReason.length >= MIN_REASON && (!needsPassword || password.length > 0);

  const submit = async () => {
    if (!complete || signing || confirmDisabled) return;
    setSignError(null);
    setSigning(true);
    try {
      const values: ESignFormValues = {
        username,
        password: needsPassword ? password : undefined,
        changeReasonDetail: trimmedReason,
      };
      const model = await buildESignatureModel(values);
      await onConfirm(model, values);
    } catch (err) {
      // Keep what was typed on screen so the signature can be retried.
      setSignError(describeSignatureError(err));
      setSigning(false);
      return;
    }
    setSigning(false);
  };

  return (
    // Dismissal is blocked while signing: once the broker round-trip is in
    // flight, closing would let the pending onConfirm fire a privileged action
    // the user believes they cancelled.
    <Dialog open={open} onOpenChange={(o) => { if (!o && !signing) onCancel(); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <PenLine className="h-4 w-4 text-primary" />
            {title}
          </DialogTitle>
          {description ? (
            <DialogDescription className="type-body-sm mt-1">{description}</DialogDescription>
          ) : null}
        </DialogHeader>

        {children}

        <form
          className="space-y-4"
          onSubmit={(e) => { e.preventDefault(); void submit(); }}
        >
          <div className="space-y-2">
            <Label htmlFor="esign-reason">
              Reason for this operation <span className="text-destructive">*</span>
            </Label>
            <Textarea
              id="esign-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={`Recorded against every audit row this writes (min. ${MIN_REASON} characters).`}
              rows={3}
              autoFocus
            />
            {reasonTooShort ? (
              <p className="type-caption text-destructive">
                Reason must be at least {MIN_REASON} characters long.
              </p>
            ) : null}
          </div>

          <hr className="border-border" />

          <div className={needsPassword ? 'grid gap-3 sm:grid-cols-2' : 'space-y-2'}>
            <div className="space-y-2">
              <Label htmlFor="esign-username">Signed by</Label>
              <Input
                id="esign-username"
                value={username}
                readOnly
                tabIndex={-1}
                autoComplete="username"
                className="h-9 select-all bg-muted"
              />
            </div>
            {needsPassword ? (
              <div className="space-y-2">
                <Label htmlFor="esign-password">
                  Password <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="esign-password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  className="h-9"
                />
              </div>
            ) : null}
          </div>

          {/*
            Said plainly rather than hidden: without a console behind us there
            is no credential to mint and no server-side check to pass, so this
            records who the session says you are — not proof of it.
          */}
          {!verified ? (
            <p className="type-caption flex items-start gap-1.5 rounded-md border border-warning/40 bg-warning-50 p-2.5 text-warning-700 dark:bg-warning/10 dark:text-warning">
              <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                No authentication service is connected, so this signature records the signed-in
                identity and your reason without verifying a credential.
              </span>
            </p>
          ) : null}

          {signError ? <p className="type-caption text-destructive">{signError}</p> : null}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onCancel} disabled={signing}>
              Cancel
            </Button>
            <Button type="submit" disabled={!complete || signing || confirmDisabled}>
              {signing ? 'Signing…' : confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
