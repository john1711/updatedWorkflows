import * as React from 'react';
import { AlertTriangle, ArrowRight, Check, CheckCircle2, ShieldCheck, X } from 'lucide-react';

import { ApiErrorInline } from '@/components/shared/ApiErrorAlert';
import { BusyOverlay } from '@/components/shared/BusyOverlay';
import { ESignatureDialog } from '@/components/shared/ESignatureDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useMutation } from '@/hooks/use-async';
import { toast } from '@/hooks/use-toast';
import { toApiError, type ApiError } from '@/lib/apiError';
import { MAX_BULK_RECORDS } from '@/lib/constants';
import { cn } from '@/lib/utils';

import { worklistApi } from '../api';
import type { AvailableTransition, RoleTransition, TransitionResponse } from '../types';

/** Anything the transition list can hold — the queue and the record detail differ. */
type Transition = RoleTransition | AvailableTransition;

const transitionId = (t: Transition) => t.transitionId;
const fromLabel = (t: Transition) => ('fromStatus' in t ? t.fromStatus : undefined);

/**
 * Runs one transition over the selected records.
 *
 * The request is deliberately all-or-nothing only at the request level: the API
 * returns a per-record result, so some records can succeed while others are
 * refused (wrong current status, out of scope). That report is shown rather
 * than collapsed into a single success/failure, because a partial bulk move is
 * the normal case when a selection spans statuses.
 */
export function TransitionDialog({
  open,
  worklistId,
  recordIds,
  transitions,
  /** Preselects a transition; used from the record detail, where only legal ones are offered. */
  initialTransitionId,
  onClose,
  onDone,
}: {
  open: boolean;
  worklistId: number;
  recordIds: number[];
  transitions: Transition[];
  initialTransitionId?: number;
  onClose: () => void;
  /** Carries the per-record outcome so a caller can keep the moved rows in view. */
  onDone: (result?: TransitionResponse) => void;
}) {
  const [chosenId, setChosenId] = React.useState<number | null>(initialTransitionId ?? null);
  const [comment, setComment] = React.useState('');
  const [signOpen, setSignOpen] = React.useState(false);
  const [error, setError] = React.useState<ApiError | null>(null);
  const [result, setResult] = React.useState<TransitionResponse | null>(null);
  const mutation = useMutation();

  React.useEffect(() => {
    if (!open) return;
    setChosenId(initialTransitionId ?? (transitions.length === 1 ? transitions[0].transitionId : null));
    setComment('');
    setSignOpen(false);
    setError(null);
    setResult(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialTransitionId]);

  const chosen = transitions.find((t) => transitionId(t) === chosenId);
  const tooMany = recordIds.length > MAX_BULK_RECORDS;

  const submit = async (confirm: boolean, signature: Record<string, unknown>) => {
    if (!chosen) return;
    setError(null);
    try {
      const response = await mutation.run(
        () =>
          worklistApi.transition(worklistId, {
            recordIds,
            transitionId: transitionId(chosen),
            comment: comment.trim() || undefined,
            confirm: confirm || undefined,
            // Carries changeReasonDetail and the credential together: the
            // reason and the signature are one act, not two.
            ...(signature as { changeReasonDetail: string }),
          }),
        `Moving ${recordIds.length} record${recordIds.length === 1 ? '' : 's'}…`,
      );
      setResult(response);
      toast({
        title: response.failed === 0
          ? `${response.succeeded} record${response.succeeded === 1 ? '' : 's'} moved to ${response.toStatus}`
          : `${response.succeeded} of ${response.results.length} records moved to ${response.toStatus}`,
        description: response.failed > 0
          ? `${response.failed} ${response.failed === 1 ? 'was' : 'were'} refused — the report lists why.`
          : `${response.transitionName} ran without a refusal.`,
        variant: response.failed === 0 ? 'success' : 'warning',
      });
    } catch (err) {
      const apiError = toApiError(err);
      // requiresApproval transitions are refused until confirm: true, which is
      // the API asking for a second click rather than a real failure.
      if (apiError.code === 'CONFIRMATION_REQUIRED') {
        setError(apiError);
        return;
      }
      setError(apiError);
    }
  };

  const needsConfirm = error?.code === 'CONFIRMATION_REQUIRED' || (chosen?.requiresApproval ?? false);

  /* ---------------------------------------------------------------- */
  /* Result view                                                      */
  /* ---------------------------------------------------------------- */
  if (result) {
    const failures = result.results.filter((r) => !r.ok);
    return (
      <Dialog open={open} onOpenChange={() => onDone(result)}>
        <DialogContent className="max-h-[80vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {result.failed === 0 ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />
              ) : (
                <AlertTriangle className="h-4 w-4 shrink-0 text-warning" />
              )}
              {result.transitionName} — {result.succeeded} of {result.results.length} moved
            </DialogTitle>
            <DialogDescription className="type-body-sm mt-1">
              {result.failed === 0
                ? `All selected records are now ${result.toStatus}.`
                : `${result.failed} record${result.failed === 1 ? ' was' : 's were'} refused. The rest are now ${result.toStatus}.`}
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg border border-success/30 bg-success-50 p-3 dark:bg-success/10">
              <p className="type-overline text-success-700 dark:text-success">Moved</p>
              <p className="type-h4 tabular-nums text-success-700 dark:text-success">{result.succeeded}</p>
            </div>
            <div
              className={cn(
                'rounded-lg border p-3',
                result.failed > 0
                  ? 'border-warning/40 bg-warning-50 dark:bg-warning/10'
                  : 'border-border bg-muted/30',
              )}
            >
              <p className="type-overline text-muted-foreground">Refused</p>
              <p className="type-h4 tabular-nums">{result.failed}</p>
            </div>
          </div>

          {failures.length > 0 ? (
            <div className="space-y-2">
              <p className="type-label flex items-center gap-1.5 text-warning-700 dark:text-warning">
                <AlertTriangle className="h-3.5 w-3.5" />
                Not moved
              </p>
              <ul className="table-scroll max-h-56 divide-y divide-border overflow-y-auto rounded-lg border border-border">
                {failures.map((failure) => (
                  <li key={failure.recordId} className="flex items-start justify-between gap-3 px-3 py-2 hover:bg-muted/40">
                    <span className="type-caption tabular-nums">Record {failure.recordId}</span>
                    <span className="type-caption text-right text-muted-foreground">
                      {describeFailure(failure.code, failure.currentStatus)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <DialogFooter>
            <Button onClick={() => onDone(result)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  /* ---------------------------------------------------------------- */
  /* Form view                                                        */
  /* ---------------------------------------------------------------- */
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !mutation.busy) onClose(); }}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Run a transition</DialogTitle>
          <DialogDescription className="type-body-sm mt-1">
            {recordIds.length} record{recordIds.length === 1 ? '' : 's'} selected. A record whose
            current status the transition does not start from is reported back, not moved.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {tooMany ? (
            <p role="alert" className="type-caption text-destructive">
              At most {MAX_BULK_RECORDS} records per request. Narrow the selection.
            </p>
          ) : null}

          <div className="space-y-1.5">
            <Label>
              Transition <span className="text-destructive">*</span>
            </Label>
            {transitions.length === 0 ? (
              <p className="type-caption text-muted-foreground">
                Your role has no transitions in this workflow.
              </p>
            ) : (
              <div
                role="radiogroup"
                aria-label="Transitions on offer"
                className="table-scroll max-h-56 space-y-1.5 overflow-y-auto p-0.5"
              >
                {transitions.map((transition) => {
                  const id = transitionId(transition);
                  const from = fromLabel(transition);
                  const chosenHere = chosenId === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={chosenHere}
                      onClick={() => setChosenId(id)}
                      className={cn(
                        'group/option flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-left transition-all',
                        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        chosenHere
                          ? 'border-primary/50 bg-accent text-accent-foreground shadow-1'
                          : 'border-border hover:border-primary/30 hover:bg-accent/50',
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn(
                          'flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors',
                          chosenHere ? 'border-primary bg-primary text-primary-foreground' : 'border-border',
                        )}
                      >
                        {chosenHere ? <Check className="h-2.5 w-2.5" /> : null}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="type-label block truncate">{transition.transitionName}</span>
                        <span className="type-caption flex items-center gap-1 text-muted-foreground">
                          {from === undefined ? null : (
                            <>
                              {from === null ? '(entry)' : from}
                              <ArrowRight className="h-3 w-3 transition-transform duration-200 group-hover/option:translate-x-0.5" />
                            </>
                          )}
                          {transition.toStatus}
                        </span>
                      </span>
                      {transition.requiresApproval ? (
                        <Badge variant="warning" className="shrink-0">
                          <ShieldCheck className="mr-1 h-3 w-3" />
                          confirm
                        </Badge>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="tr-comment">Comment</Label>
            <Input
              id="tr-comment"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Optional; appended to the reason."
            />
          </div>

          {needsConfirm && !error ? (
            <p className="type-caption flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-50 p-2.5 text-warning-700 dark:bg-warning/10 dark:text-warning">
              <ShieldCheck className="mt-px h-3.5 w-3.5 shrink-0" />
              This transition is marked as needing confirmation, so running it takes the explicit
              confirm below.
            </p>
          ) : null}

          {error ? <ApiErrorInline error={error} /> : null}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={mutation.busy}>
            <X className="mr-1.5 h-3.5 w-3.5" />
            Cancel
          </Button>
          <Button
            onClick={() => setSignOpen(true)}
            disabled={!chosen || mutation.busy || tooMany || recordIds.length === 0}
          >
            <Check className="mr-1.5 h-3.5 w-3.5" />
            {needsConfirm ? 'Confirm and run' : 'Run'}
          </Button>
        </DialogFooter>

        {mutation.busy ? <BusyOverlay label={mutation.label} /> : null}
      </DialogContent>

      {/*
        Moving a record is the act the audit trail exists for, so it is signed
        rather than merely explained. The signature collects the reason, which
        is why the form above no longer asks for one separately.
      */}
      <ESignatureDialog
        open={signOpen}
        title={needsConfirm ? 'Confirm and run transition' : 'Run transition'}
        description={
          chosen
            ? `${recordIds.length} record${recordIds.length === 1 ? '' : 's'} will move to ${chosen.toStatus} via ${chosen.transitionName}.`
            : ''
        }
        confirmLabel={needsConfirm ? 'Sign & confirm' : 'Sign & run'}
        onConfirm={async (model) => { setSignOpen(false); await submit(needsConfirm, model); }}
        onCancel={() => setSignOpen(false)}
      >
        {needsConfirm ? (
          <p className="type-caption flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-50 p-2.5 text-warning-700 dark:bg-warning/10 dark:text-warning">
            <ShieldCheck className="mt-px h-3.5 w-3.5 shrink-0" />
            This transition is marked as needing approval. Signing is the explicit confirmation.
          </p>
        ) : null}
      </ESignatureDialog>
    </Dialog>
  );
}

function describeFailure(code: string | undefined, currentStatus: string | null | undefined): string {
  switch (code) {
    case 'NOT_IN_SCOPE':
      return 'Not in this worklist’s study scope';
    case 'TRANSITION_FAILED':
      return 'The write failed; try again';
    default:
      return currentStatus
        ? `Currently ${currentStatus}, which this transition does not start from`
        : code || 'Refused';
  }
}
