import * as React from 'react';
import { ArrowRight, Info } from 'lucide-react';

import { ApiErrorInline } from '@/components/shared/ApiErrorAlert';
import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { ESignatureDialog } from '@/components/shared/ESignatureDialog';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { useMutation } from '@/hooks/use-async';
import { toast } from '@/hooks/use-toast';
import { toApiError, type ApiError } from '@/lib/apiError';

import { workflowApi } from '../api';
import { worklistsForStatusAttribute } from '../document';
import type { Assignment, DocWorklist, ESignature, WorkflowState } from '../types';
import { canHoldStatus, studyLabel } from './assignment-helpers';
import { StatusAttributePicker, useStatusAttributeCandidates } from './assignment-status-attribute';
import { EntityPill } from './wf-pill';

/**
 * Points one assignment at another status attribute, in place
 * (`PATCH /assignments/:aid`).
 *
 * Only offered while no record holds a status under it — the panel does not
 * open it otherwise, and the API refuses it (ASSIGNMENT_IN_USE) if a record
 * entered in the meantime. Before that point nothing depends on the attribute,
 * so this is the same as removing and assigning again, without the window in
 * which the study is unassigned and without losing the assignment's id.
 *
 * The same three steps as assigning: pick, confirm, sign.
 */
export function ChangeAttributeDialog({
  workflowId,
  entityName,
  workflowState,
  assignment,
  worklists,
  onClose,
  onChanged,
}: {
  workflowId: number;
  entityName: string;
  workflowState: WorkflowState;
  /** The assignment being changed; the dialog is open while this is set. */
  assignment: Assignment | null;
  /** The saved worklists, to say which ones the study leaves and joins. */
  worklists: DocWorklist[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const open = assignment !== null;
  const current = assignment?.statusAttributeName ?? '';
  const [value, setValue] = React.useState(current);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [signOpen, setSignOpen] = React.useState(false);
  const [error, setError] = React.useState<ApiError | null>(null);
  const mutation = useMutation();

  // Each opening starts from the attribute the assignment has now.
  React.useEffect(() => {
    if (!assignment) return;
    setValue(assignment.statusAttributeName);
    setConfirmOpen(false);
    setSignOpen(false);
    setError(null);
  }, [assignment]);

  const candidates = useStatusAttributeCandidates(workflowId, assignment?.studyId ?? null, open);
  const study = assignment ? studyLabel(assignment) : '';
  const next = value.trim();
  const chosen = candidates.data?.find((c) => c.attributeName === next);
  const changed = !!next && next !== current;

  /*
   * Only a declared, unclaimed attribute that can hold a status. A new name
   * is declared first with the picker's own form, as when assigning; the
   * picker explains every other refusal in place.
   */
  const canChange = changed && !!chosen && chosen.claimedBy === null && canHoldStatus(chosen) && !mutation.busy;

  const before = worklistsForStatusAttribute(worklists, current);
  const after = worklistsForStatusAttribute(worklists, next);
  const leaving = before.filter((n) => !after.includes(n));
  const joining = after.filter((n) => !before.includes(n));

  const submit = async (signature: ESignature) => {
    if (!assignment) return;
    setError(null);
    try {
      const result = await mutation.run(
        () => workflowApi.changeAssignmentAttribute(workflowId, assignment.assignmentId, {
          statusAttributeName: next,
          ...signature,
        }),
        'Changing the status attribute…',
      );
      toast({
        title: 'Status attribute changed',
        description: `${entityName} records in ${study} now keep their status in ${result.statusAttributeName}`
          + (result.worklists.length ? `, in ${result.worklists.join(', ')}.` : '; no worklist works with it yet.'),
        variant: 'success',
      });
      onChanged();
    } catch (err) {
      setError(toApiError(err));
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !mutation.busy) onClose(); }}>
      <DialogContent className="table-scroll max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Change status attribute</DialogTitle>
          <DialogDescription className="type-body-sm mt-1">
            Where <EntityPill entityName={entityName} className="mx-0.5" /> records in{' '}
            <span className="font-medium text-foreground">{study}</span> keep this workflow&apos;s status. No record
            holds a status in <code className="font-mono">{current}</code> yet, so it can still change.
          </DialogDescription>
        </DialogHeader>

        {assignment ? (
          <div className="space-y-4">
            <StatusAttributePicker
              candidates={candidates}
              value={value}
              onChange={setValue}
              inputId="change-attr"
              workflowId={workflowId}
              studyId={assignment.studyId}
              studyName={study}
              entityName={entityName}
              studyKnown
              currentAttributeName={current}
            />

            {changed && chosen ? (
              <div className="type-caption space-y-1 rounded-md border border-border bg-muted/30 p-3 text-muted-foreground">
                <p className="flex flex-wrap items-center gap-1.5">
                  <code className="font-mono">{current}</code>
                  <ArrowRight className="h-3 w-3" aria-label="to" />
                  <code className="font-mono text-foreground">{next}</code>
                </p>
                {leaving.length > 0 ? <p>Leaves {leaving.join(', ')}.</p> : null}
                {joining.length > 0 ? <p>Joins {joining.join(', ')}.</p> : null}
                {after.length === 0 ? (
                  <p className="flex items-start gap-1.5">
                    <Info className="mt-px h-3.5 w-3.5 shrink-0 text-info" />
                    <span>
                      No worklist works with <code className="font-mono">{next}</code> yet, so its records will be in
                      no queue until one does.
                    </span>
                  </p>
                ) : null}
              </div>
            ) : null}

            {error ? <ApiErrorInline error={error} /> : null}
          </div>
        ) : null}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={mutation.busy}>Cancel</Button>
          <Button onClick={() => setConfirmOpen(true)} disabled={!canChange}>
            Change attribute
          </Button>
        </DialogFooter>
      </DialogContent>

      <ConfirmDialog
        open={confirmOpen}
        title={`Change the status attribute to ${next}?`}
        description={`${entityName} records in ${study} will keep this workflow’s status in ${next} instead of ${current}.`}
        confirmLabel={`Yes, use ${next}`}
        onConfirm={() => {
          setConfirmOpen(false);
          setSignOpen(true);
        }}
        onCancel={() => setConfirmOpen(false)}
      >
        <ul className="type-body-sm list-disc space-y-1.5 pl-5 text-muted-foreground">
          <li>
            {chosen?.usage === 'STATUS' ? (
              <>
                <code className="font-mono">{next}</code> already holds workflow statuses in other studies;
                reusing it changes nothing for them.
              </>
            ) : chosen?.usage === 'UNUSED' ? (
              <>
                <code className="font-mono">{next}</code> is empty: no record holds a value in it yet.
              </>
            ) : (
              <>
                <code className="font-mono">{next}</code> is already declared in this study.
              </>
            )}
          </li>
          <li>
            Nothing is lost: no record holds a status in <code className="font-mono">{current}</code>. It stays
            declared on the study, just no longer as this workflow&apos;s status attribute.
          </li>
          <li>
            From now on only workflow transitions can change <code className="font-mono">{next}</code>. Ordinary
            attribute edits to it are refused on {entityName} records in every study.
          </li>
          {leaving.length > 0 || joining.length > 0 ? (
            <li>
              {leaving.length > 0 ? <>The study leaves {leaving.join(', ')}. </> : null}
              {joining.length > 0 ? <>It joins {joining.join(', ')}.</> : null}
            </li>
          ) : null}
          {workflowState === 'Active' && (assignment?.autoEnteredCount ?? 0) > 0 ? (
            <li>
              The {assignment?.autoEnteredCount} record(s) shown at the initial status hold no stored value, so they
              move with it.
            </li>
          ) : null}
        </ul>
      </ConfirmDialog>

      <ESignatureDialog
        open={signOpen}
        title="Change status attribute"
        description={`${entityName} records in ${study} will keep their status in ${next} instead of ${current}.`}
        confirmLabel="Sign & change"
        onConfirm={async (model) => {
          setSignOpen(false);
          await submit(model as ESignature);
        }}
        onCancel={() => setSignOpen(false)}
      />
    </Dialog>
  );
}
