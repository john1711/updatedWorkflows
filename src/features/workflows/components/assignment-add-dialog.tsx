import * as React from 'react';
import { Check, Info, TriangleAlert } from 'lucide-react';

import { ApiErrorInline } from '@/components/shared/ApiErrorAlert';
import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { ESignatureDialog } from '@/components/shared/ESignatureDialog';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useMutation } from '@/hooks/use-async';
import { toast } from '@/hooks/use-toast';
import { toApiError, type ApiError } from '@/lib/apiError';
import { cn } from '@/lib/utils';

import { workflowApi } from '../api';
import { attributesReadBy, worklistCovers } from '../document';
import type { DocWorklist, ESignature, StatusAttributeCandidate, WorkflowState } from '../types';
import { canHoldStatus, studyLabel, type RequiredAttribute } from './assignment-helpers';
import { StatusAttributePicker, useStatusAttributeCandidates } from './assignment-status-attribute';
import { StudyPicker } from './study-picker';
import { EntityPill } from './wf-pill';

/**
 * The same question across several studies at once — whether an attribute
 * exists, and who claims it, is a fact about each study's design — answered
 * incrementally.
 *
 * Only studies not loaded yet are fetched, together in one batch request, and
 * what has been loaded is kept while the dialog is open: ticking a study is one
 * small request, unticking one is free, and select-all is a single request.
 * Re-fetching the whole selection on every change made picking N studies one
 * by one N(N+1)/2 requests, and select-all 121 concurrent ones (3.7 s).
 */
function useStatusAttributesByStudy(workflowId: number, studyIds: number[], enabled: boolean) {
  const [cache, setCache] = React.useState<Record<number, StatusAttributeCandidate[]>>({});
  const [error, setError] = React.useState<ApiError | undefined>();
  const inFlight = React.useRef(new Set<number>());
  // Bumped on every reset, so an answer for a cache that has since been
  // dropped (dialog reopened, reload after creating an attribute) is ignored.
  const generation = React.useRef(0);

  const reset = React.useCallback(() => {
    generation.current += 1;
    inFlight.current.clear();
    setCache({});
    setError(undefined);
  }, []);

  // Each opening of the dialog starts from what the server says now.
  React.useEffect(() => { reset(); }, [workflowId, enabled, reset]);

  // After a failure nothing is retried on its own; `reload` asks again.
  const missing = enabled && !error
    ? studyIds.filter((id) => !(id in cache) && !inFlight.current.has(id))
    : [];
  const missingKey = [...missing].sort((a, b) => a - b).join(',');

  React.useEffect(() => {
    if (!missingKey) return;
    const ids = missingKey.split(',').map(Number).filter((id) => !inFlight.current.has(id));
    if (!ids.length) return;
    const gen = generation.current;
    ids.forEach((id) => inFlight.current.add(id));
    workflowApi.statusAttributesBatch(workflowId, ids).then(
      (byStudy) => {
        if (gen !== generation.current) return;
        ids.forEach((id) => inFlight.current.delete(id));
        setCache((prev) => ({ ...prev, ...Object.fromEntries(ids.map((id) => [id, byStudy[id] ?? []])) }));
      },
      (err) => {
        if (gen !== generation.current) return;
        ids.forEach((id) => inFlight.current.delete(id));
        setError(toApiError(err));
      },
    );
  }, [missingKey, workflowId]);

  const loaded = studyIds.filter((id) => id in cache);
  return {
    data: enabled && loaded.length
      ? (Object.fromEntries(loaded.map((id) => [id, cache[id]])) as Record<number, StatusAttributeCandidate[]>)
      : undefined,
    loading: enabled && !error && loaded.length < studyIds.length,
    error,
    // Async to match the picker's reload signature; the refetch follows the reset.
    reload: async () => { reset(); },
  };
}

/** What assigning `attributeName` would do to one study. */
type StudyPlan = {
  studyId: number;
  label: string;
  /** 'create' — the study has no such attribute and one will be declared. */
  outcome: 'ready' | 'create' | 'blocked';
  claimedByName?: string | null;
};

/**
 * Per study, what the button is about to do — worked out before it is pressed
 * rather than discovered in a failure. Every input is already on screen: the
 * attribute lists say what each study declares and who claims it.
 */
function planFor(
  studyIds: number[],
  labels: Record<number, string>,
  byStudy: Record<number, StatusAttributeCandidate[]> | undefined,
  attributeName: string,
): StudyPlan[] {
  const name = attributeName.trim();
  return studyIds.map((studyId) => {
    const label = labels[studyId] ?? `Study ${studyId}`;
    const hit = byStudy?.[studyId]?.find((c) => c.attributeName === name);
    if (!hit) return { studyId, label, outcome: 'create' };
    if (hit.claimedBy !== null) {
      return { studyId, label, outcome: 'blocked', claimedByName: hit.claimedByName };
    }
    return { studyId, label, outcome: 'ready' };
  });
}

/**
 * Attribute names every selected study already declares and nobody claims —
 * the ones that will simply work across the whole selection. Offered as
 * suggestions, because the picker's per-study list cannot be shown as-is once
 * there is more than one study behind it.
 */
function sharedCandidates(
  studyIds: number[],
  byStudy: Record<number, StatusAttributeCandidate[]> | undefined,
): string[] {
  if (!byStudy || studyIds.length === 0) return [];

  /** Attribute names this study declares that no workflow has claimed yet, and that can hold a status. */
  const freeIn = (studyId: number) =>
    (byStudy[studyId] ?? []).filter((c) => c.claimedBy === null && canHoldStatus(c)).map((c) => c.attributeName);

  // Keep only names every study has: start with the first study's list, then
  // drop anything a later study is missing.
  let shared = freeIn(studyIds[0]);
  for (const studyId of studyIds.slice(1)) {
    const namesHere = new Set(freeIn(studyId));
    shared = shared.filter((name) => namesHere.has(name));
  }
  return shared.sort();
}

/**
 * Attribute names every selected study declares that hold record data — the
 * ones an author would expect beside the suggestions. Shown disabled, with the
 * reason, rather than left out without a word.
 */
function sharedDataNames(
  studyIds: number[],
  byStudy: Record<number, StatusAttributeCandidate[]> | undefined,
): string[] {
  if (!byStudy || studyIds.length === 0) return [];
  const dataIn = (studyId: number) =>
    new Set((byStudy[studyId] ?? []).filter((c) => !canHoldStatus(c)).map((c) => c.attributeName));
  let names = [...dataIn(studyIds[0])];
  for (const studyId of studyIds.slice(1)) {
    const here = dataIn(studyId);
    names = names.filter((n) => here.has(n));
  }
  return names.sort();
}

export function AddAssignmentDialog({
  open,
  workflowId,
  entityName,
  workflowState,
  existingAttributeNames,
  requiredAttributes,
  worklists = [],
  onClose,
  onAdded,
  onChangedQuietly,
}: {
  open: boolean;
  workflowId: number;
  entityName: string;
  /** Active means the study's records are in the queues the moment it binds. */
  workflowState: WorkflowState;
  /** What this workflow already calls its status attribute, in the studies it holds. */
  existingAttributeNames: string[];
  /** Attributes the saved worklists read; a study lacking any cannot be assigned. */
  requiredAttributes: RequiredAttribute[];
  /**
   * The saved worklists. A new study joins those working with the status
   * attribute it is assigned with, and those naming none.
   */
  worklists?: DocWorklist[];
  onClose: () => void;
  onAdded: () => void;
  /** Refreshes the table without closing: a partial batch has results to read. */
  onChangedQuietly: () => void;
}) {
  const [studyIds, setStudyIds] = React.useState<number[]>([]);
  /*
   * The rows the picker handed over, kept only so this dialog can name the
   * studies it is talking about instead of numbering them. Empty on the
   * typed-id path, where the list could not be loaded and there are no names.
   */
  const [labels, setLabels] = React.useState<Record<number, string>>({});
  const [attributeName, setAttributeName] = React.useState('');
  // Assign asks to confirm the attribute first, then collects the signature.
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [signOpen, setSignOpen] = React.useState(false);
  const [error, setError] = React.useState<ApiError | null>(null);
  const [results, setResults] = React.useState<AssignResult[] | null>(null);
  const mutation = useMutation();

  React.useEffect(() => {
    if (!open) return;
    setStudyIds([]);
    setLabels({});
    setAttributeName('');
    setConfirmOpen(false);
    setSignOpen(false);
    setError(null);
    setResults(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const nameOf = (id: number) => labels[id] ?? `Study ${id}`;

  // One list per study: whether an attribute exists there, and who claims it,
  // is a fact about that study's design rather than the workflow's.
  const byStudy = useStatusAttributesByStudy(workflowId, studyIds, open);
  const plan = planFor(studyIds, labels, byStudy.data, attributeName);
  const blocked = plan.filter((p) => p.outcome === 'blocked');
  const toCreate = plan.filter((p) => p.outcome === 'create');
  const shared = sharedCandidates(studyIds, byStudy.data);
  const sharedData = sharedDataNames(studyIds, byStudy.data);
  /*
   * What this workflow already calls its status attribute elsewhere. A study
   * that declares nothing usable leaves the author inventing a name, and
   * inventing one per study is how a workflow ends up tracking status under
   * two spellings. Offered first, above the names the studies share.
   */
  const worklistAttributes = [...new Set(worklists.map((w) => w.statusAttributeName).filter((n): n is string => !!n))].sort();
  const convention = [...new Set([...worklistAttributes, ...existingAttributeNames])].filter((n) => !shared.includes(n));

  /*
   * The same data `byStudy` already holds, in the shape the single-study
   * picker expects — asking the endpoint a second time for the one study it is
   * showing would only invite the two to disagree. `reload` goes back to the
   * real fetch, which is what the create form calls after declaring one.
   */
  const singleStudyCandidates = {
    data: studyIds.length === 1 ? byStudy.data?.[studyIds[0]] : undefined,
    loading: byStudy.loading,
    error: byStudy.error,
    reload: byStudy.reload,
    setData: () => {},
  } as ReturnType<typeof useStatusAttributeCandidates>;

  const trimmed = attributeName.trim();
  /*
   * Whether the name already holds record data. That is a fact about the
   * entity, not one study — the status guard matches on entity and name — so
   * any selected study listing it as DATA settles it for all of them.
   */
  const holdsData = !!trimmed && Object.values(byStudy.data ?? {}).some(
    (list) => list.some((c) => c.attributeName === trimmed && !canHoldStatus(c)),
  );

  /*
   * Which worklists the new studies end up in: the ones working with the
   * status attribute they are assigned with, and those naming none. Only
   * those have to work in them, so only their attributes are required.
   */
  // With no attribute typed yet, only the worklists naming none.
  const covering = worklists.filter((w) => worklistCovers(w, trimmed || null));
  const coveringNames = new Set(covering.map((w) => w.name));
  const required = requiredAttributes
    .map((r) => ({ ...r, worklists: r.worklists.filter((n) => coveringNames.has(n)) }))
    .filter((r) => r.worklists.length > 0);
  /*
   * STATUS_ATTRIBUTE_MISMATCH, worked out before signing. A worklist with a
   * status attribute of its own reads only that one (its save checks it), so
   * only a worklist naming none can clash: it covers every study, so it may
   * read a status attribute only while they all use it. The server has the
   * final say.
   */
  const statusNames = new Set([...existingAttributeNames, ...worklistAttributes, trimmed].filter(Boolean));
  const statusConflicts = trimmed
    ? covering.filter((w) => !w.statusAttributeName).flatMap((w) =>
      [...attributesReadBy({ ...w, filters: w.filters ?? [] })]
        .filter((a) => statusNames.has(a))
        .filter((a) => a !== trimmed || existingAttributeNames.some((n) => n !== trimmed))
        .map((a) => ({ worklist: w.name, attributeName: a })))
    : [];

  /*
   * The worklists apply to a study only if it defines every attribute they
   * read; the API refuses the rest (ATTRIBUTES_MISSING). Worked out from the
   * attribute lists already loaded, so a study is flagged the moment it is
   * picked rather than after signing. The status attribute is not counted:
   * it is created where missing as part of assigning.
   */
  const missing = studyIds.flatMap((studyId) => {
    const declared = byStudy.data?.[studyId];
    if (!declared) return [];
    const names = new Set(declared.map((c) => c.attributeName));
    if (trimmed) names.add(trimmed);
    const lacking = required.filter((r) => !names.has(r.attributeName));
    return lacking.length ? [{ studyId, label: nameOf(studyId), lacking }] : [];
  });

  const canAssign =
    studyIds.length > 0 && !!trimmed && blocked.length === 0 && missing.length === 0
    && statusConflicts.length === 0 && !holdsData && !byStudy.loading && !mutation.busy;

  /*
   * What the chosen attribute is, for the confirmation. Usage is a fact about
   * the entity rather than one study, so the first study that declares it
   * answers for all; a name no selected study declares is about to be created.
   */
  const chosenUsage = trimmed
    ? studyIds.map((id) => byStudy.data?.[id]?.find((c) => c.attributeName === trimmed)?.usage).find(Boolean)
    : undefined;
  const studiesPhrase = studyIds.length === 1 ? nameOf(studyIds[0]) : `${studyIds.length} studies`;

  /**
   * One study at a time: assignments are independent, so a conflict on the
   * tenth is no reason to undo the nine that worked. The attribute is declared
   * first where the study lacks it — re-declaring is an idempotent relabel, so
   * this is safe even if the plan went stale between render and press.
   */
  const submit = async (signature: ESignature) => {
    setError(null);
    const done: AssignResult[] = [];
    await mutation.run(async () => {
      for (const studyId of studyIds) {
        const label = nameOf(studyId);
        try {
          if (plan.find((p) => p.studyId === studyId)?.outcome === 'create') {
            await workflowApi.createStatusAttribute(workflowId, {
              studyId,
              attributeName: trimmed,
              displayName: trimmed,
              dataType: 'text',
              changeReasonDetail: signature.changeReasonDetail,
            });
          }
          const r = await workflowApi.addAssignment(workflowId, {
            studyId,
            statusAttributeName: trimmed,
            ...signature,
          });
          done.push({ studyId, label, ok: true, unresolvedFields: r.unresolvedFields });
        } catch (err) {
          done.push({ studyId, label, ok: false, message: toApiError(err).message });
        }
      }
    }, `Assigning ${studyIds.length} stud${studyIds.length === 1 ? 'y' : 'ies'}…`);

    setResults(done);
    const ok = done.filter((r) => r.ok).length;
    const failed = done.length - ok;
    toast({
      title: failed === 0 ? 'Studies assigned' : `${ok} assigned, ${failed} refused`,
      description:
        failed === 0
          ? `${entityName} records in ${ok} stud${ok === 1 ? 'y' : 'ies'} now hold their status in ${trimmed}${
            workflowState === 'Active' ? ', and are already in this workflow’s queues' : ''
          }.`
          : 'The ones that succeeded are saved. The rest are listed with their reason.',
      variant: failed === 0 ? 'success' : 'warning',
    });
    // Successes are real whatever else happened, so the table refreshes either way.
    if (ok > 0) onChangedQuietly();
  };

  if (results) {
    return (
      <AssignResults
        open={open}
        results={results}
        attributeName={trimmed}
        onClose={onAdded}
      />
    );
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !mutation.busy) onClose(); }}>
      <DialogContent className="table-scroll max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Assign studies</DialogTitle>
          <DialogDescription className="type-body-sm mt-1">
            The workflow governs <EntityPill entityName={entityName} className="mx-0.5" /> records in every
            chosen study. One attribute name holds their status across all of them — it is declared per
            study, and created where a study does not have it yet. It cannot change once records carry
            values.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>
              Studies <span className="text-destructive">*</span>
            </Label>
            <StudyPicker
              workflowId={workflowId}
              entityName={entityName}
              value={studyIds}
              onChange={(ids, studies) => {
                setStudyIds(ids);
                setLabels((prev) => ({
                  ...prev,
                  ...Object.fromEntries(studies.map((s) => [s.studyId, studyLabel(s)])),
                }));
              }}
            />
          </div>

          {/*
            One study keeps the richer single-study control: it can list that
            study's own attributes with their claimants, and its create form
            takes a display name and recovers from ATTRIBUTE_TYPE_MISMATCH in a
            click. Neither survives contact with several studies at once —
            their attribute lists rarely agree — so a multi-selection inverts
            the control and names the attribute first.
          */}
          {studyIds.length === 1 ? (
            <StatusAttributePicker
              candidates={singleStudyCandidates}
              value={attributeName}
              onChange={setAttributeName}
              inputId="as-attr"
              workflowId={workflowId}
              studyId={studyIds[0]}
              studyName={nameOf(studyIds[0])}
              entityName={entityName}
              studyKnown
            />
          ) : (
            <MultiStudyAttribute
              value={attributeName}
              onChange={setAttributeName}
              entityName={entityName}
              studyCount={studyIds.length}
              loading={byStudy.loading}
              error={byStudy.error}
              shared={shared}
              dataNames={sharedData}
              convention={convention}
              plan={plan}
              toCreate={toCreate.length}
              blocked={blocked}
              holdsData={holdsData}
            />
          )}

          {/* Studies come first; a study no worklist covers yet is the normal
              next step (add its worklist), not an error. */}
          {trimmed && !holdsData ? (
            covering.length > 0 ? (
              <p className="type-caption flex items-start gap-1.5 text-muted-foreground">
                <Check className="mt-px h-3.5 w-3.5 shrink-0 text-success" />
                <span>
                  {studyIds.length > 1 ? 'They' : 'It'} will appear in{' '}
                  <span className="font-medium text-foreground">{covering.map((w) => w.name).join(', ')}</span>
                  {covering.some((w) => w.statusAttributeName === trimmed)
                    ? <> — the worklist{covering.length > 1 ? 's' : ''} working with <code className="font-mono">{trimmed}</code>.</>
                    : '.'}
                </span>
              </p>
            ) : (
              <p role="status" className="type-caption flex items-start gap-1.5 text-muted-foreground">
                <Info className="mt-px h-3.5 w-3.5 shrink-0 text-info" />
                <span>
                  No worklist works with <code className="font-mono">{trimmed}</code> yet. Next, add one in{' '}
                  <span className="font-medium text-foreground">Worklists</span> with status attribute{' '}
                  <code className="font-mono">{trimmed}</code>; until then {studyIds.length > 1 ? 'their' : 'its'} records
                  are in no queue.
                  {worklistAttributes.length > 0 ? (
                    <> The worklists work with {worklistAttributes.map((n, i) => (
                      <React.Fragment key={n}>{i > 0 ? ', ' : ''}<code className="font-mono">{n}</code></React.Fragment>
                    ))}.</>
                  ) : null}
                </span>
              </p>
            )
          ) : null}

          {statusConflicts.length > 0 ? (
            <div role="alert" className="space-y-1.5 rounded-md border border-destructive/30 bg-error-50 p-3 dark:bg-destructive/10">
              {statusConflicts.map((c) => (
                <p key={`${c.worklist}|${c.attributeName}`} className="type-caption flex items-start gap-1.5 text-destructive">
                  <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" />
                  <span>
                    <span className="font-semibold">{c.worklist}</span> reads the status attribute{' '}
                    <code className="font-mono">{c.attributeName}</code>, so every study it covers must keep its
                    status there{c.attributeName === trimmed ? ', and the studies already in it do not' : ''}.
                  </span>
                </p>
              ))}
              <p className="type-caption text-muted-foreground">
                Pick <code className="font-mono">{statusConflicts[0].attributeName}</code> as that worklist’s status
                attribute on its Studies tab, then add a worklist for <code className="font-mono">{trimmed}</code>.
              </p>
            </div>
          ) : null}

          {missing.length > 0 ? (
            <div role="alert" className="space-y-1.5 rounded-md border border-destructive/30 bg-error-50 p-3 dark:bg-destructive/10">
              {missing.map((m) => (
                <p key={m.studyId} className="type-caption flex items-start gap-1.5 text-destructive">
                  <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" />
                  <span>
                    <span className="font-semibold">{m.label}</span> does not define{' '}
                    {m.lacking.map((r, i) => (
                      <React.Fragment key={r.attributeName}>
                        {i > 0 ? ', ' : ''}
                        <code className="font-mono">{r.attributeName}</code>
                        <span className="text-muted-foreground"> ({r.worklists.join(', ')})</span>
                      </React.Fragment>
                    ))}{' '}
                    on {entityName}, so the worklists cannot apply to this study.
                  </span>
                </p>
              ))}
              <p className="type-caption text-muted-foreground">
                Deselect {missing.length === 1 ? 'it' : 'them'}, or define the attributes for the study first.
              </p>
            </div>
          ) : null}

          {error ? <ApiErrorInline error={error} /> : null}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={mutation.busy}>Cancel</Button>
          <Button onClick={() => setConfirmOpen(true)} disabled={!canAssign}>
            {studyIds.length > 1 ? `Assign ${studyIds.length} studies` : 'Assign'}
          </Button>
        </DialogFooter>
      </DialogContent>

      {/* The attribute is the one choice here that is hard to undo, so it is
          confirmed on its own before the signature is asked for. */}
      <ConfirmDialog
        open={confirmOpen}
        title={`Use ${trimmed} as the status attribute?`}
        description={`${entityName} records in ${studiesPhrase} will hold this workflow’s status in ${trimmed}.`}
        confirmLabel={`Yes, use ${trimmed}`}
        onConfirm={() => {
          setConfirmOpen(false);
          setSignOpen(true);
        }}
        onCancel={() => setConfirmOpen(false)}
      >
        <ul className="type-body-sm list-disc space-y-1.5 pl-5 text-muted-foreground">
          <li>
            {toCreate.length > 0 ? (
              toCreate.length === studyIds.length ? (
                <>
                  <code className="font-mono">{trimmed}</code> does not exist yet; it will be created
                  {studyIds.length > 1 ? ' in each study' : ''}.
                </>
              ) : (
                <>
                  <code className="font-mono">{trimmed}</code> will be created in {toCreate.length} of the{' '}
                  {studyIds.length} studies.
                </>
              )
            ) : chosenUsage === 'STATUS' ? (
              <>
                <code className="font-mono">{trimmed}</code> already holds workflow statuses in other studies;
                reusing it changes nothing for them.
              </>
            ) : chosenUsage === 'UNUSED' ? (
              <>
                <code className="font-mono">{trimmed}</code> is empty: no record holds a value in it yet.
              </>
            ) : (
              // A server that predates `usage` cannot say whether it is empty.
              <>
                <code className="font-mono">{trimmed}</code> is already declared in{' '}
                {studyIds.length === 1 ? 'this study' : 'every selected study'}.
              </>
            )}
          </li>
          <li>
            From now on only workflow transitions can change it. Ordinary attribute edits to{' '}
            <code className="font-mono">{trimmed}</code> are refused on {entityName} records in every study.
          </li>
          <li>
            Once a record holds a status, the attribute cannot be changed for{' '}
            {studyIds.length === 1 ? 'this study' : 'these studies'}, and unassigning means releasing those
            records first.
          </li>
          {workflowState === 'Active' ? (
            <li>The workflow is Active, so the records enter its queues straight away.</li>
          ) : null}
        </ul>
      </ConfirmDialog>

      <ESignatureDialog
        open={signOpen}
        title={studyIds.length > 1 ? `Assign ${studyIds.length} studies` : 'Assign study'}
        description={
          studyIds.length > 0
            ? `${entityName} records in ${
              studyIds.length === 1 ? nameOf(studyIds[0]) : `${studyIds.length} studies`
            } will hold their status in ${trimmed}.${
              toCreate.length > 0
                ? ` ${trimmed} will be created in ${toCreate.length} of them.`
                : ''
            }`
            : ''
        }
        confirmLabel="Sign & assign"
        onConfirm={async (model) => { setSignOpen(false); await submit(model as ESignature); }}
        onCancel={() => setSignOpen(false)}
      />
    </Dialog>
  );
}

/** One study's outcome. Independent of every other: the loop does not unwind. */
type AssignResult = {
  studyId: number;
  label: string;
  ok: boolean;
  message?: string;
  unresolvedFields?: Array<{ worklistName: string; fieldName: string }>;
};

/**
 * What happened, per study. Shown instead of a toast because a batch has no
 * single outcome to announce: some bound, some were refused, and some bound
 * with worklist fields the study cannot resolve.
 */
function AssignResults({
  open,
  results,
  attributeName,
  onClose,
}: {
  open: boolean;
  results: AssignResult[];
  attributeName: string;
  onClose: () => void;
}) {
  const ok = results.filter((r) => r.ok);
  const failed = results.filter((r) => !r.ok);
  const unresolved = ok.filter((r) => (r.unresolvedFields?.length ?? 0) > 0);

  return (
    <Dialog open={open} onOpenChange={() => onClose()}>
      <DialogContent className="table-scroll max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {failed.length === 0
              ? `${ok.length} stud${ok.length === 1 ? 'y' : 'ies'} assigned`
              : `${ok.length} assigned, ${failed.length} refused`}
          </DialogTitle>
          <DialogDescription className="type-body-sm mt-1">
            {failed.length === 0
              ? <>Status is tracked in <code className="font-mono">{attributeName}</code> in each of them.</>
              : <>The assignments that succeeded are saved — nothing is rolled back. Each refusal says why,
                and can be retried on its own with a different attribute.</>}
          </DialogDescription>
        </DialogHeader>

        <ul className="space-y-1.5">
          {results.map((r) => (
            <li key={r.studyId} className="type-caption flex items-start gap-2">
              {r.ok ? (
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success-700 dark:text-success" />
              ) : (
                <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning-700 dark:text-warning" />
              )}
              <span className="min-w-0">
                <span className="font-semibold">{r.label}</span>
                {r.ok ? null : <span className="block text-muted-foreground">{r.message}</span>}
              </span>
            </li>
          ))}
        </ul>

        {unresolved.length > 0 ? (
          <div className="space-y-1 rounded-md border border-border bg-muted/40 p-3">
            <p className="type-caption text-muted-foreground">
              Some worklist fields have no matching attribute in these studies. They resolve
              <code className="mx-1 font-mono">isAvailable: false</code> there — greyed headers, and a
              filter on them answers 400 — while every other study is unaffected.
            </p>
            {unresolved.map((r) => (
              <p key={r.studyId} className="type-caption">
                <span className="font-semibold">{r.label}</span>
                <span className="text-muted-foreground">
                  {' — '}
                  {r.unresolvedFields!.map((f) => f.fieldName).join(', ')}
                </span>
              </p>
            ))}
          </div>
        ) : null}

        <DialogFooter>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * One name box for the whole selection, with the per-study consequence beneath.
 *
 * Several studies rarely declare the same attributes, so the single-study
 * "pick from a list" control inverts: the author names the attribute and the
 * dialog reports what that means per study. Picking an existing name and
 * inventing a new one become the same act.
 */
function MultiStudyAttribute({
  value,
  onChange,
  entityName,
  studyCount,
  loading,
  error,
  shared,
  dataNames,
  convention,
  plan,
  toCreate,
  blocked,
  holdsData,
}: {
  value: string;
  onChange: (next: string) => void;
  entityName: string;
  studyCount: number;
  loading: boolean;
  error: ApiError | undefined;
  /** Names every selected study already declares, unclaimed, that can hold a status. */
  shared: string[];
  /** Names every selected study declares that hold record data: shown, never offered. */
  dataNames: string[];
  /** Names this workflow already uses in the studies it is assigned to. */
  convention: string[];
  plan: StudyPlan[];
  toCreate: number;
  blocked: StudyPlan[];
  /** The typed name already holds record data on the entity. */
  holdsData: boolean;
}) {
  const name = value.trim();
  // Mirrors the pattern the API enforces, so a refusal is never a surprise.
  const wellFormed = !name || /^[A-Za-z_][A-Za-z0-9_]*$/.test(name);

  if (studyCount === 0) {
    return (
      <div className="space-y-1.5">
        <Label>
          Status attribute <span className="text-destructive">*</span>
        </Label>
        <p className="type-caption rounded-lg border border-dashed border-border bg-muted/30 px-3 py-4 text-center text-muted-foreground">
          Choose one or more studies above.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <Label htmlFor="as-attr">
        Status attribute <span className="text-destructive">*</span>
      </Label>

      <Input
        id="as-attr"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="image_workflow_status"
        className={cn('font-mono text-xs', (blocked.length > 0 || !wellFormed || holdsData) && 'border-destructive/50')}
      />

      {!wellFormed ? (
        <p className="type-caption text-destructive">
          Must start with a letter or underscore, and contain only letters, digits and underscores.
        </p>
      ) : null}

      {convention.length > 0 || shared.length > 0 || dataNames.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {/* The workflow's own spelling first: a study with nothing usable is
              exactly where a second name gets invented by accident. */}
          {convention.map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => onChange(n)}
              title={`This workflow already tracks status in ${n} elsewhere`}
              className="type-caption rounded-md border border-border px-1.5 py-0.5 font-mono hover:bg-accent hover:text-accent-foreground"
            >
              {n}
              <span className="ml-1 font-sans text-muted-foreground">used by this workflow</span>
            </button>
          ))}
          {shared.map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => onChange(n)}
              title={`Declared and unclaimed in all ${studyCount} selected studies`}
              className="type-caption rounded-md border border-border px-1.5 py-0.5 font-mono hover:bg-accent hover:text-accent-foreground"
            >
              {n}
            </button>
          ))}
          {/* Never selectable: the API refuses them (ATTRIBUTE_HOLDS_DATA). */}
          {dataNames.map((n) => (
            <button
              key={n}
              type="button"
              disabled
              aria-disabled
              title={`${n} already holds record data on ${entityName}: tracking status in it would lock those values in every study`}
              className="type-caption cursor-not-allowed rounded-md border border-dashed border-border bg-muted/30 px-1.5 py-0.5 font-mono text-muted-foreground"
            >
              <span className="line-through decoration-muted-foreground/60">{n}</span>
              <span className="ml-1 font-sans text-destructive">holds record data</span>
            </button>
          ))}
        </div>
      ) : null}
      {dataNames.length > 0 ? (
        <p className="type-caption text-muted-foreground">
          Names marked <span className="font-medium">holds record data</span> can&apos;t be used: tracking status in
          one would lock its existing values against edits in every study, and the first transition would overwrite
          them.
        </p>
      ) : null}

      {error ? (
        <ApiErrorInline error={error} />
      ) : loading ? (
        <p className="type-caption text-muted-foreground">Checking the selected studies…</p>
      ) : holdsData ? (
        <p role="alert" className="type-caption text-destructive">
          <code className="font-mono">{name}</code> already holds data on <code className="font-mono">{entityName}</code>{' '}
          records. Tracking status in it would lock those values against edits in every study. Name a new attribute
          instead.
        </p>
      ) : !name ? (
        <p className="type-caption text-muted-foreground">
          Name the attribute that will hold each record&apos;s status. It is declared on{' '}
          <code className="font-mono">{entityName}</code> per study, and created where a study does not
          have it.
        </p>
      ) : (
        <div className="space-y-1">
          <p className="type-caption text-muted-foreground">
            {plan.length - toCreate - blocked.length} ready
            {toCreate > 0 ? ` · ${toCreate} will have ${name} created` : ''}
            {blocked.length > 0 ? ` · ${blocked.length} blocked` : ''}
          </p>
          {/* Only the blockers are listed: the rest need no decision, and a
              list of every study repeats the picker directly above. */}
          {blocked.map((p) => (
            <p key={p.studyId} className="type-caption text-destructive">
              <span className="font-semibold">{p.label}</span> — <code className="font-mono">{name}</code>{' '}
              already tracks status for {p.claimedByName || 'another workflow'} here. Pick another name, or
              deselect this study.
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
