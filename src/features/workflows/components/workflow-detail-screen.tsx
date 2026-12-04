import * as React from 'react';
import {
  AlertTriangle, ArrowLeft, Lock, LogIn, Plus, SearchX,
} from 'lucide-react';

import { ApiErrorAlert } from '@/components/shared/ApiErrorAlert';
import { BusyOverlay } from '@/components/shared/BusyOverlay';
import { ESignatureDialog } from '@/components/shared/ESignatureDialog';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useAsync, useMutation } from '@/hooks/use-async';
import { toast } from '@/hooks/use-toast';
import { toApiError, type ApiError } from '@/lib/apiError';
import { downloadJson, getISTDateTimeSystemFormat } from '@/lib/utils.helpers';
import { useEntities, useReferenceStore, useRoles } from '@/store/referenceStore';

import { workflowApi } from '../api';
import type { ESignature } from '../types';
import {
  addEntryTransition,
  addWorklist,
  changedParts,
  entryTransitionState,
  finalName,
  referencedRoles,
  roleGrantChanges,
  toDraft,
  toPayload,
  validateDraft,
  validateForDeploy,
  type DraftDocument,
  type DraftError,
} from '../document';
import { describeProblems } from '../problem-copy';
import { countBySection, locateAll } from '../problem-locate';
import {
  rowAnchor, rowOfAnchor, SECTIONS, step, stepAnchor, stepBadge, stepOfAnchor, stepsIn, TOTAL_STEPS, type Section, type StepId,
} from '../steps';
import { readinessRows } from '../readiness';
import { useSectionNav, type NavTarget } from '../use-section-nav';
import {
  applyAddStatus,
  applyAddTransition,
  applyDeleteStatus,
  applyDeleteTransition,
  applyUpdateStatus,
  applyUpdateTransition,
  entryTransitions,
  toGraphStatuses,
  toGraphTransitions,
} from '../vb-adapter';
import { requiredAttributes, studyLabel } from './assignment-helpers';
import { AssignmentsPanel } from './assignments-panel';
import { ConfigureNextBar, configureNext } from './configure-next';
import { ReadinessPanel, READINESS_ANCHOR } from './readiness-panel';
import { RoutingMap } from './routing-map';
import { StatusEditor } from './status-editor';
import { StepSwitch } from './step-switch';
import { TransitionEditor } from './transition-editor';
import { VisualBuilder } from './visual-builder';
import { WorkflowHeader } from './workflow-header';
import { LifecycleBar } from './workflow-lifecycle';
import { SaveBar } from './workflow-save-bar';
import { Card, Code, KpiStrip, Meta, StepHead } from './workflow-ui';
import { WorklistEditor } from './worklist-editor';

/**
 * One workflow, in the three sections icorev5_react's studio uses: Overview is
 * the shape of the thing, Configure is its state machine, Routing is where the
 * work shows up.
 *
 * Authoring is one document: Configure and the worklists step edit a local
 * draft, and Save replaces the whole document in one `PUT` guarded by the
 * loaded version. Assignments and lifecycle actions are separate resources
 * that take effect immediately, kept out of the draft so saving never silently
 * changes which studies a workflow runs on.
 */

/** One line per step for the guide above each section, keyed by the step itself. */
const GUIDE_TEXT: Record<StepId, string> = {
  details: 'Name it, and pick the entity its worklists are lists of.',
  statuses: 'Name the states, and mark the one records start in.',
  transitions: 'Draw the allowed moves, and who may make them.',
  studies: 'Pick the study and the attribute that will hold each record’s status.',
  worklists: 'For the assigned studies: pick the status attribute, then the statuses, roles, columns and row filters.',
};

/** The lanes the canvas draws. v2 has no stage column; see `vb-adapter.ts`. */
const VB_CONFIG = {
  stages: {
    queue: { name: 'ENTRY' },
    exceptions: { name: 'UNFLAGGED' },
  },
};

export function WorkflowDetailPane({
  workflowId,
  section: sectionProp,
  onSectionChange,
  onChanged,
  onDeleted,
  onBack,
}: {
  workflowId: number;
  /**
   * The open section, when the screen keeps it somewhere linkable. Left out,
   * the pane holds it itself — which is how it is mounted unrouted.
   */
  section?: Section;
  onSectionChange?: (section: Section) => void;
  /** The rail shows counts and state, so it reloads whenever this pane writes. */
  onChanged?: () => void;
  onDeleted?: () => void;
  /** Way out of the not-found state. Navigation is the screen's job, not this pane's. */
  onBack?: () => void;
}) {
  const learnRoles = useReferenceStore((s) => s.learnRoles);
  const { entities, names: entityNames, status: entityStatus } = useEntities();
  const { roles: knownRoles } = useRoles();

  const { section, setSection, goTo: goToSection } = useSectionNav(
    sectionProp && onSectionChange ? { section: sectionProp, onSectionChange } : undefined,
  );

  const [draft, setDraft] = React.useState<DraftDocument | null>(null);

  /*
   * Configure and Routing each show one of their steps at a time, so the page
   * is the length of one editor instead of every step stacked. Anything that
   * sends the author to a step (a Fix button, a readiness row, the routing
   * map's next step) has to bring that step forward first, or there would be
   * nothing on screen to scroll to. Both updates land in the same render,
   * before `goTo` looks for the anchor.
   *
   * Worklists also open one at a time, so a route to one worklist opens it.
   * The open one is held here rather than in the editor so the routing map can
   * open the worklist it creates, and so it survives a switch of step.
   */
  const [configureView, setConfigureView] = React.useState<StepId>('statuses');
  // Null until the author picks a routing step (or is sent to one): until then
  // Routing opens where the work is — see `routingStep` below.
  const [routingView, setRoutingView] = React.useState<StepId | null>(null);
  const [openWorklistUid, setOpenWorklistUid] = React.useState<string | null>(null);
  const goTo = React.useCallback(
    (target: NavTarget) => {
      const id = stepOfAnchor(target.anchor) ?? stepOfAnchor(target.fallbackAnchor);
      if (id && step(id).section === 'configure') setConfigureView(id);
      if (id && step(id).section === 'routing') setRoutingView(id);
      const row = rowOfAnchor('worklists', target.anchor);
      const uid = row === null ? undefined : draft?.worklists[row]?.uid;
      if (uid) setOpenWorklistUid(uid);
      goToSection(target);
    },
    [goToSection, draft],
  );
  const [saveOpen, setSaveOpen] = React.useState(false);
  const [deployOpen, setDeployOpen] = React.useState(false);
  const [deactivateOpen, setDeactivateOpen] = React.useState(false);
  const [activateOpen, setActivateOpen] = React.useState(false);
  const [retireOpen, setRetireOpen] = React.useState(false);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [exportOpen, setExportOpen] = React.useState(false);
  const [entryPromptOpen, setEntryPromptOpen] = React.useState(false);
  // Bumped by the routing map's "Assign a study" to open the assign dialog,
  // and cleared once the panel has opened it — see `onAddRequestHandled`.
  const [assignRequest, setAssignRequest] = React.useState(0);
  const clearAssignRequest = React.useCallback(() => setAssignRequest(0), []);
  const [saveError, setSaveError] = React.useState<ApiError | null>(null);
  const mutation = useMutation();

  const doc = useAsync(() => workflowApi.get(workflowId), [workflowId], {
    enabled: Number.isInteger(workflowId) && workflowId > 0,
  });
  const assignments = useAsync(() => workflowApi.assignments(workflowId), [workflowId], {
    enabled: Number.isInteger(workflowId) && workflowId > 0,
  });
  // Drives the worklist field picker: the workflow entity's columns plus the
  // attributes of every assigned study, with per-study coverage.
  const fields = useAsync(() => workflowApi.availableFields(workflowId), [workflowId], {
    enabled: Number.isInteger(workflowId) && workflowId > 0,
  });

  /*
   * The preview is of one study, because that is what the runtime resolves.
   * The author's pick holds while it is still assigned, otherwise the first
   * assignment stands in — falling back rather than keeping a stale id keeps
   * the preview honest when an assignment is released.
   */
  const [pickedStudyId, setPickedStudyId] = React.useState<number | null>(null);
  const previewStudies = React.useMemo(
    () =>
      (assignments.data ?? []).map((a) => {
        const label = studyLabel(a);
        return {
          studyId: a.studyId,
          label,
          // Only when it adds something: an identifier already standing in as
          // the label would just be printed twice under itself.
          hint: a.studyIdentifier && a.studyIdentifier !== label ? a.studyIdentifier : undefined,
        };
      }),
    [assignments.data],
  );
  const previewStudyId =
    previewStudies.find((s) => s.studyId === pickedStudyId)?.studyId ?? previewStudies[0]?.studyId ?? null;

  // The same universe as `fields`, narrowed to that one study: its labels, and
  // by their absence the attributes it does not declare.
  const previewFields = useAsync(
    () => workflowApi.availableFields(workflowId, { studyId: previewStudyId as number }),
    [workflowId, previewStudyId],
    { enabled: Number.isInteger(workflowId) && workflowId > 0 && previewStudyId !== null },
  );

  // Reset the draft whenever a fresh document arrives (load, save, reload).
  React.useEffect(() => {
    if (!doc.data) return;
    setDraft(toDraft(doc.data));
    learnRoles(referencedRoles(doc.data));
  }, [doc.data, learnRoles]);

  // Only meaningful while the picker describes the draft's entity: a changed
  // (unsaved) anchor would otherwise flag every column as foreign.
  const entityColumns = React.useMemo(
    () =>
      fields.data && fields.data.entityName === draft?.entityName
        ? fields.data.data.filter((f) => f.fieldSource === 'ENTITY_COLUMN').map((f) => f.fieldName)
        : undefined,
    [fields.data, draft?.entityName],
  );
  const assignmentCount = assignments.data?.length ?? 0;

  const readOnly = doc.data?.workflowState === 'Retired';
  // Which parts are unsaved, not only whether anything is: the save bar names
  // them, so an author can tell a stray keystroke from a rebuilt state machine.
  const dirtyParts = React.useMemo(
    () => (draft && doc.data ? changedParts(draft, doc.data) : []),
    [draft, doc.data],
  );
  const dirty = dirtyParts.length > 0;

  /*
   * Which attributes each assigned study defines, for the ATTRIBUTES_MISSING
   * check: a worklist may only read what every assigned study defines. Only
   * once both lists are in, and only while the picker counts against the
   * assigned studies — before either loads, everything would read as missing.
   */
  /** Assigned studies with where each keeps its status, for the worklists' status attribute. */
  const scopeStudies = React.useMemo(
    () =>
      (assignments.data ?? []).map((a) => ({
        studyId: a.studyId,
        label: studyLabel(a),
        statusAttributeName: a.statusAttributeName,
      })),
    [assignments.data],
  );
  const assignedStudies = React.useMemo(() => {
    const universe = fields.data;
    if (!scopeStudies.length || !universe || universe.totalStudies === 0) return undefined;
    const definedIn = new Map(
      universe.data.filter((f) => f.fieldSource === 'ENTITY_ATTRIBUTE').map((f) => [f.fieldName, new Set(f.studyIds ?? [])]),
    );
    return {
      studies: scopeStudies,
      defines: (studyId: number, attributeName: string) => definedIn.get(attributeName)?.has(studyId) ?? false,
    };
  }, [scopeStudies, fields.data]);

  const problems: DraftError[] = React.useMemo(
    () =>
      draft
        ? validateDraft(draft, {
            // Role names are only checked when we actually have a list; an
            // unknown-role warning on a partial list would be a false alarm.
            knownRoles: knownRoles.length ? new Set(knownRoles) : undefined,
            // Only once the registry is in: checking against an empty list
            // while it loads would flag every entity as unsupported.
            supportedEntities: entityStatus === 'ready' ? entityNames : undefined,
            entityColumns,
            assignedStudies,
          })
        : [],
    [draft, knownRoles, entityColumns, entityStatus, entityNames, assignedStudies],
  );

  const deployProblems = React.useMemo(
    () => (draft ? [...problems, ...validateForDeploy(draft, assignmentCount)] : []),
    [draft, problems, assignmentCount],
  );

  /*
   * Problems carry a document path. `locate` turns that into the step and the
   * row it belongs to, and `describeProblems` names the thing the author named
   * and rewrites the message as a sentence — so a list can offer a route
   * instead of printing `worklists[0].filters[2].role` and leaving them to search.
   */
  const describedProblems = React.useMemo(
    () => (draft ? describeProblems(locateAll(problems), draft) : []),
    [problems, draft],
  );
  const describedBlockers = React.useMemo(
    () => (draft ? describeProblems(locateAll(deployProblems), draft) : []),
    [deployProblems, draft],
  );
  const problemsBySection = React.useMemo(() => countBySection(describedProblems), [describedProblems]);
  /*
   * Where each step stands — the rows the Overview lists. Configure's next
   * step reads the same rows, so it cannot tell the author something different
   * about how far along they are.
   */
  const readiness = React.useMemo(
    () => (draft ? readinessRows(draft, assignmentCount, describedBlockers) : []),
    [draft, assignmentCount, describedBlockers],
  );
  /** For the dot on each Configure step, the way the section tabs have one. */
  const problemSteps = React.useMemo(
    () => new Set(describedProblems.map((p) => p.location?.step.id).filter(Boolean)),
    [describedProblems],
  );

  /** Takes the author to the readiness list, wherever they pressed from. */
  const showProblems = React.useCallback(
    () => goTo({ section: 'overview', anchor: READINESS_ANCHOR }),
    [goTo],
  );

  // Warn before a reload/close drops unsaved document edits.
  React.useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  /*
   * Prompts for the entry transition when the document has none — a prompt,
   * not a rule, since auto-entry gets records in without one. What is worth
   * catching is an entry aimed somewhere other than where records start.
   */
  const entryState = draft ? entryTransitionState(draft) : null;
  const askForEntry = !!entryState && entryState.initial !== null && !entryState.hasEntryToInitial;

  const startSave = () => {
    if (askForEntry) setEntryPromptOpen(true);
    else setSaveOpen(true);
  };

  /** Adds the transition, then carries straight on to the signature. */
  const addEntryAndSave = () => {
    setDraft((d) => (d ? addEntryTransition(d) : d));
    setEntryPromptOpen(false);
    setSaveOpen(true);
  };

  const save = async (signature: ESignature) => {
    if (!draft) return;
    setSaveError(null);
    try {
      const result = await mutation.run(
        // The signature carries the reason; spreading it over the payload is
        // what puts the credential on the same request as the change it signs.
        () => workflowApi.save(workflowId, {
          ...toPayload(draft, String(signature.changeReasonDetail)),
          ...signature,
        }),
        'Saving workflow…',
      );
      setSaveOpen(false);
      // Read off the draft and the document it was taken from, before the
      // reload below swaps both for the server's copy.
      const grants = result.changed && doc.data ? roleGrantChanges(draft, doc.data) : [];
      toast({
        title: result.changed ? 'Workflow saved' : 'Nothing to save',
        description: result.changed ? (
          <>
            The document is now at version {result.version}.
            {grants.length > 0 ? (
              <ul className="mt-1.5 space-y-1">
                {grants.map((g) => (
                  <li key={g.worklist}>
                    <span className="font-medium">{g.worklist}</span>
                    {g.roles.length === 0 ? (
                      <> is assigned to no roles — nobody can open it.</>
                    ) : (
                      <> is assigned to {g.roles.join(', ')}.</>
                    )}
                    {g.removed.length > 0 && g.roles.length > 0 ? (
                      <span className="opacity-80"> Dropped {g.removed.join(', ')}.</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        ) : (
          'The draft already matches what is stored.'
        ),
        variant: result.changed ? 'success' : 'default',
      });
      // Reload rather than patching locally: the server resolves renames and
      // re-derives inUseCounts, and the next save needs the new version.
      void doc.reload();
      onChanged?.();
    } catch (err) {
      setSaveError(toApiError(err));
    }
  };

  const deploy = async (signature: ESignature) => {
    setSaveError(null);
    try {
      await mutation.run(() => workflowApi.deploy(workflowId, signature), 'Activating…');
      setDeployOpen(false);
      toast({
        title: 'Workflow activated',
        description:
          'Its worklists are live. Records of the assigned studies are in them now, at the initial status.',
        variant: 'success',
      });
      void doc.reload();
      onChanged?.();
    } catch (err) {
      setSaveError(toApiError(err));
    }
  };

  const deactivate = async (signature: ESignature) => {
    setSaveError(null);
    try {
      await mutation.run(() => workflowApi.deactivate(workflowId, signature), 'Pausing…');
      setDeactivateOpen(false);
      toast({
        title: 'Workflow paused',
        description:
          'Its queues are closed and no record can be moved through it, in flight or not. Nothing was written to the records, so resuming puts the queues back unchanged.',
        variant: 'warning',
      });
      void doc.reload();
      onChanged?.();
    } catch (err) {
      setSaveError(toApiError(err));
    }
  };

  const activate = async (signature: ESignature) => {
    setSaveError(null);
    try {
      await mutation.run(() => workflowApi.activate(workflowId, signature), 'Resuming…');
      setActivateOpen(false);
      toast({
        title: 'Workflow resumed',
        description:
          'Its queues are open again, holding exactly what they held, with each record at the status it had reached.',
        variant: 'success',
      });
      void doc.reload();
      onChanged?.();
    } catch (err) {
      setSaveError(toApiError(err));
    }
  };

  const retire = async (signature: ESignature) => {
    setSaveError(null);
    try {
      await mutation.run(() => workflowApi.retire(workflowId, signature), 'Retiring…');
      setRetireOpen(false);
      toast({
        title: 'Workflow retired',
        description:
          'The document is read-only. Records already in flight can still be moved; ones that never entered leave the queues.',
        variant: 'warning',
      });
      void doc.reload();
      onChanged?.();
    } catch (err) {
      setSaveError(toApiError(err));
    }
  };

  const remove = async (signature: ESignature) => {
    setSaveError(null);
    try {
      await mutation.run(() => workflowApi.remove(workflowId, signature), 'Deleting…');
      setDeleteOpen(false);
      toast({
        title: 'Workflow deleted',
        description: `"${doc.data?.workflowName ?? ''}" is removed from the studio. Its rows are soft-deleted, so the audit trail keeps them.`,
        variant: 'success',
      });
      onDeleted?.();
    } catch (err) {
      // WORKFLOW_IN_USE names the studies and statuses still holding records.
      setDeleteOpen(false);
      setSaveError(toApiError(err));
    }
  };

  /*
   * Signed like any other privileged act: an export puts the whole document —
   * statuses, roles, the row predicates that enforce segregation of duties —
   * into a file that leaves the system. icorev5 signs its downloads for the
   * same reason.
   */
  const exportDocument = async () => {
    try {
      const envelope = await mutation.run(() => workflowApi.export(workflowId), 'Exporting…');
      const fileName = `${envelope.document.workflowName.replace(/[^\w.-]+/g, '_')}.workflow.json`;
      downloadJson(envelope, fileName);
      toast({ title: 'Workflow exported', description: `Downloaded as ${fileName}.`, variant: 'success' });
    } catch (err) {
      toast({
        title: 'Could not export the workflow',
        description: toApiError(err).message,
        variant: 'destructive',
      });
    }
  };

  /*
   * A bad id and a 404 are the same thing to the reader — the workflow is not
   * there — and neither is transient, so retrying could only fail again. They
   * get a heading and a way back instead of a bare alert with a dead Retry.
   * Every other error keeps the alert, where Retry is the right offer.
   */
  const missing = !Number.isInteger(workflowId) || workflowId <= 0 || doc.error?.status === 404;
  if (missing) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-border bg-card px-6 py-14 text-center">
        <div className="rounded-full bg-muted p-3">
          <SearchX className="h-5 w-5 text-muted-foreground" aria-hidden />
        </div>
        <div className="space-y-1">
          <h1 className="type-h6">Workflow not found</h1>
          <p className="type-body-sm mx-auto max-w-md text-muted-foreground">
            {Number.isInteger(workflowId) && workflowId > 0
              ? `There is no workflow with id ${workflowId}.`
              : 'That link does not name a workflow.'}{' '}
            It may have been deleted, or the link may be out of date.
          </p>
        </div>
        {onBack ? (
          <Button size="sm" onClick={onBack}>
            <ArrowLeft className="mr-1.5 h-3.5 w-3.5" />
            Back to workflows
          </Button>
        ) : null}
      </div>
    );
  }

  if (doc.error) return <ApiErrorAlert error={doc.error} onRetry={doc.reload} />;

  if (!doc.data || !draft) {
    return (
      <div className="space-y-4">
        <div className="h-8 w-64 animate-pulse rounded bg-muted" />
        <div className="h-64 animate-pulse rounded-xl bg-muted" />
      </div>
    );
  }

  const document = doc.data;
  // The anchor is immutable once any assignment exists (409 on PUT): status
  // attributes, field rows and records are all resolved against it.
  const entityLocked = assignmentCount > 0;
  const entries = entryTransitions(draft);

  /*
   * Routing opens on its worklists once a study is assigned — that is where
   * most of the editing is — and on the studies before then, since nothing can
   * be routed without one. An explicit choice, or a route to a step, wins.
   */
  const routingStep: StepId = routingView ?? (assignmentCount > 0 ? 'worklists' : 'studies');

  /** Starts a worklist for a group of studies, then shows it open, ready to fill in. */
  const createWorklist = (statusAttributeName: string) => {
    const next = addWorklist(draft, statusAttributeName);
    setDraft(next);
    setOpenWorklistUid(next.worklists[next.worklists.length - 1]?.uid ?? null);
    goTo({ section: 'routing', anchor: rowAnchor('worklists', draft.worklists.length) });
  };

  return (
    <>
      <WorkflowHeader
        document={document}
        name={draft.workflowName}
        description={draft.description}
        readOnly={readOnly}
        busy={mutation.busy}
        /* One field, one editor: the pencil goes to the card that owns the
           name rather than opening a second copy of it up here. */
        onEditDetails={() =>
          goTo({ section: step('details').section, anchor: stepAnchor('details') })
        }
        onExport={() => setExportOpen(true)}
        onDelete={() => setDeleteOpen(true)}
      />

      <LifecycleBar
        state={document.workflowState}
        dirty={dirty}
        blockers={describedBlockers}
        busy={mutation.busy}
        readOnly={readOnly}
        onDeploy={() => setDeployOpen(true)}
        onDeactivate={() => setDeactivateOpen(true)}
        onActivate={() => setActivateOpen(true)}
        onRetire={() => setRetireOpen(true)}
        onFix={goTo}
      />

      <Tabs value={section} onValueChange={(v) => setSection(v as Section)}>
        <TabsList className="mb-5 h-auto gap-1 rounded-lg border border-border p-1">
          {SECTIONS.map((sec) => {
            /*
             * Which steps of the job the tab holds, so the whole journey reads
             * off the tab row from anywhere: "Configure · Steps 2–3".
             * Configure and Routing show one step at a time, so this is the
             * only place outside Overview that every step is accounted for.
             */
            const ns = stepsIn(sec.id).map((s) => s.n);
            const range = ns.length > 1 ? `Steps ${ns[0]}–${ns[ns.length - 1]}` : `Step ${ns[0]}`;
            const hasProblem = problemsBySection[sec.id] > 0;
            return (
              <TabsTrigger
                key={sec.id}
                value={sec.id}
                title={`${sec.blurb} ${range} of ${TOTAL_STEPS}.`}
                className="gap-1.5 rounded-md px-4 py-1.5 text-sm font-semibold"
              >
                {sec.label}
                {/*
                  Purely visual: the accessible name stays the tab's label (the
                  tooltip carries the same facts), and the problems themselves
                  are listed in full on Overview, where they can be read and
                  acted on rather than counted.
                */}
                <span aria-hidden className="text-[11px] font-medium tabular-nums text-muted-foreground">
                  {range}
                </span>
                {hasProblem ? (
                  <span aria-hidden className="size-1.5 rounded-full bg-warning" />
                ) : null}
              </TabsTrigger>
            );
          })}
        </TabsList>

        <div className="mb-4 space-y-3">
          {readOnly ? (
            <Banner tone="muted">
              This workflow is Retired: the document is read-only and it takes no new assignments.
              Records already in flight can still be moved by their worklists.
            </Banner>
          ) : null}

          {document.workflowState === 'Active' ? (
            <Banner tone="info">
              Active. Edits take effect as soon as they are saved — a status or worklist that still
              holds records cannot be removed.
            </Banner>
          ) : null}

          {document.workflowState === 'Inactive' ? (
            <Banner tone="warning">
              Paused. Its queues are closed to everyone and no record can be moved through it —
              including records already in flight. Nothing was written to the records, so resuming
              puts every queue back exactly as it was. The document stays editable while paused.
            </Banner>
          ) : null}

          {/*
            No problem banners here any more. They used to stack above every
            tab, in two lists, printing document paths; they belong to the step
            that owns them, which is where the readiness panel puts them. The
            save bar's count is the way back to it from anywhere.
          */}
          {saveError ? <ApiErrorAlert error={saveError} /> : null}
        </div>

        {/* ---------------------------------------------------------------- */}
        {/* Overview                                                         */}
        {/* ---------------------------------------------------------------- */}
        <TabsContent value="overview" className="mt-0">
          <ReadinessPanel
            draft={draft}
            workflowState={document.workflowState}
            assignmentCount={assignmentCount}
            /* Everything in the way of running, not only of saving: the
               deploy-only checks had their own banner and it only appeared
               once the save problems were gone, so they were never read together. */
            problems={describedBlockers}
            dirty={dirty}
            onGoTo={goTo}
          />

          <KpiStrip
            items={[
              { val: draft.statuses.length, label: 'Statuses' },
              { val: draft.transitions.length, label: 'Transitions' },
              { val: draft.worklists.length, label: 'Worklists' },
              { val: assignmentCount, label: 'Assigned studies' },
              { val: document.version, label: 'Version' },
            ]}
          />

          <Card>
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-foreground">The state machine</h3>
                <p className="mt-1 text-sm text-muted-foreground">
                  Click a status or a transition to edit it. A lane is a status's <b>stage</b>; a
                  status that names none falls back to the flags, so the initial one sits in{' '}
                  <b>Entry</b> and final ones in <b>Final</b>.
                </p>
              </div>
              <button
                onClick={() => setSection('configure')}
                className="shrink-0 text-sm font-medium text-primary"
              >
                Open list view →
              </button>
            </div>

            <VisualBuilder
              statuses={toGraphStatuses(draft)}
              transitions={toGraphTransitions(draft)}
              readOnly={readOnly}
              showStage
              config={VB_CONFIG}
              onAddStatus={(s) => setDraft((d) => (d ? applyAddStatus(d, s) : d))}
              onUpdateStatus={(id, s) => setDraft((d) => (d ? applyUpdateStatus(d, id, s) : d))}
              onDeleteStatus={(id) => setDraft((d) => (d ? applyDeleteStatus(d, id) : d))}
              onAddTransition={(t) => setDraft((d) => (d ? applyAddTransition(d, t) : d))}
              onUpdateTransition={(id, t) => setDraft((d) => (d ? applyUpdateTransition(d, id, t) : d))}
              onDeleteTransition={(id) => setDraft((d) => (d ? applyDeleteTransition(d, id) : d))}
            />

            {/*
              An entry transition starts nowhere — it is what lets a record that
              holds no status yet into the workflow — so there is no source node
              to draw it from. It is listed instead of being dropped silently.
            */}
            {entries.length > 0 ? (
              <div
                aria-label="Entry transitions"
                className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground"
              >
                <span className="font-semibold uppercase tracking-wide text-[10px]">Entry</span>
                {entries.map((t) => (
                  <span
                    key={t.index}
                    className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2 py-0.5"
                  >
                    {t.name} <span aria-hidden="true">→</span> <b className="font-semibold">{t.toStatus}</b>
                  </span>
                ))}
              </div>
            ) : null}
          </Card>

          <Card id={stepAnchor('details')}>
            <StepHead
              step={stepBadge('details')}
              title="Name, entity and description"
              sub={<>What this workflow is, and the entity every one of its worklists is a list of.</>}
            />
            <div className="max-w-xl space-y-4">
              <div className="space-y-2">
                <Label htmlFor="wf-rename">Name</Label>
                <Input
                  id="wf-rename"
                  value={draft.workflowName}
                  onChange={(e) => setDraft({ ...draft, workflowName: e.target.value })}
                  disabled={readOnly}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="wf-entity" className="flex items-center gap-1.5">
                  Entity
                  {entityLocked ? <Lock className="h-3 w-3 text-muted-foreground" aria-label="locked" /> : null}
                </Label>
                <Select
                  value={draft.entityName}
                  onValueChange={(v) => setDraft({ ...draft, entityName: v })}
                  disabled={readOnly || entityLocked}
                >
                  <SelectTrigger id="wf-entity">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {/* The stored entity is always listed, even if the registry
                        no longer offers it — the select would otherwise read blank. */}
                    {[...new Set([...entityNames, draft.entityName])].filter(Boolean).map((e) => (
                      <SelectItem key={e} value={e}>
                        {e}
                        {entities.find((x) => x.entityName === e)?.isAvailable === false ? (
                          <span className="type-caption ml-1.5 text-muted-foreground">no records here</span>
                        ) : null}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="type-caption text-muted-foreground">
                  {entityLocked
                    ? 'Fixed: study assignments resolve their status attribute against it. To run this state machine over another entity, export it and import it with the entity changed.'
                    : 'The row grain of every worklist. Fields are resolved against it, so changing it leaves ENTITY_COLUMN fields that do not exist on the new entity flagged. It locks once a study is assigned.'}
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="wf-desc">Description</Label>
                <Textarea
                  id="wf-desc"
                  value={draft.description ?? ''}
                  onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                  rows={3}
                  disabled={readOnly}
                />
              </div>
              <dl className="grid grid-cols-2 gap-3 border-t border-border pt-4 text-sm">
                {/* The formatter answers '' for a missing or unparseable date, so
                    fall back here too — otherwise "Created" reads as a blank cell
                    rather than as a value the server did not send. */}
                <Meta label="Created" value={getISTDateTimeSystemFormat(document.dateCreated || '') || '—'} />
                <Meta label="Created by" value={document.createdBy || '—'} />
              </dl>
            </div>
          </Card>
        </TabsContent>

        {/* ---------------------------------------------------------------- */}
        {/* Configure                                                        */}
        {/* ---------------------------------------------------------------- */}
        <TabsContent value="configure" className="mt-0">
          <Tabs value={configureView} onValueChange={(v) => setConfigureView(v as StepId)}>
            {/*
              The step cards are the switch, and the whole of the guide. They used
              to sit in a guide box, under an intro that repeated them, above both
              editors stacked one under the other. Now one editor shows at a time,
              and each card's one line says what its step is for — the numbering
              says which comes first. Numbered from the same list as the step
              badges, so the two cannot drift apart.
            */}
            <div className="mb-4">
              <StepSwitch
                label="Configure step"
                items={stepsIn('configure').map((s) => ({
                  id: s.id,
                  n: s.n,
                  title: s.title,
                  detail: GUIDE_TEXT[s.id],
                  count: s.id === 'statuses' ? draft.statuses.length : draft.transitions.length,
                  problem: problemSteps.has(s.id),
                }))}
              />
              {/* The same "Next:" Routing has, so finishing one step leads to
                  the next instead of leaving the author to find it. */}
              {!readOnly ? (
                <div className="mt-3">
                  <ConfigureNextBar
                    next={configureNext(readiness)}
                    dirty={dirty}
                    onOpenStep={(id) => goTo({ section: 'configure', anchor: stepAnchor(id) })}
                    onFix={(p) =>
                      goTo({
                        section: p.location?.step.section ?? 'configure',
                        anchor: p.location?.anchor,
                        fallbackAnchor: p.location?.fallbackAnchor,
                      })
                    }
                    onGoToRouting={() => setSection('routing')}
                    onGoToOverview={() => goTo({ section: 'overview', anchor: READINESS_ANCHOR })}
                  />
                </div>
              ) : null}
            </div>

            <TabsContent value="statuses" className="mt-0">
              <Card id={stepAnchor('statuses')}>
                <StepHead
                  step={stepBadge('statuses')}
                  title="Statuses"
                  sub={
                    /* One description per card: the editor used to open with a
                       second paragraph saying most of this again. What only it
                       said (initial, order, stage) is folded in here. */
                    <>
                      The states a record can be in, such as <Code>Selected</Code> or{' '}
                      <Code>QC Passed</Code>. Exactly one is <b>initial</b>, where records start. Order
                      sets the sequence the runtime reports; <b>stage</b> optionally groups statuses
                      into lanes on the canvas. A status still holding records cannot be removed.
                    </>
                  }
                />
                <StatusEditor
                  draft={draft}
                  onChange={setDraft}
                  inUseCounts={document.inUseCounts.statuses}
                  autoEntered={document.inUseCounts.autoEntered}
                  readOnly={readOnly}
                />
              </Card>
            </TabsContent>

            <TabsContent value="transitions" className="mt-0">
              <Card id={stepAnchor('transitions')}>
                <StepHead
                  step={stepBadge('transitions')}
                  title="Transitions"
                  sub={
                    <>
                      The moves a record can make between statuses, and the roles that may make them.
                      One with no from-status is an <b>entry</b>: it admits records that hold no status
                      yet. Names follow the two statuses until you type your own.
                    </>
                  }
                />
                <TransitionEditor draft={draft} onChange={setDraft} readOnly={readOnly} />
              </Card>
            </TabsContent>
          </Tabs>
        </TabsContent>

        {/* ---------------------------------------------------------------- */}
        {/* Routing                                                          */}
        {/* ---------------------------------------------------------------- */}
        <TabsContent value="routing" className="mt-0">
          <Tabs value={routingStep} onValueChange={(v) => setRoutingView(v as StepId)}>
            <RoutingMap
              worklists={draft.worklists}
              assignedStudies={scopeStudies}
              loading={assignments.loading && !assignments.data}
              readOnly={readOnly}
              dirty={dirty}
              problems={{ studies: problemSteps.has('studies'), worklists: problemSteps.has('worklists') }}
              onAssign={() => {
                setAssignRequest((n) => n + 1);
                goTo({ section: step('studies').section, anchor: stepAnchor('studies') });
              }}
              onCreateWorklist={createWorklist}
              onOpenWorklist={(index) => goTo({ section: 'routing', anchor: rowAnchor('worklists', index) })}
            />

            <TabsContent value="studies" className="mt-0">
              <Card id={stepAnchor('studies')}>
                <StepHead
                  step={stepBadge('studies')}
                  title="Assigned studies"
                  sub={
                    /* One description per card: the panel used to open with a
                       paragraph saying most of this again, and the routing map
                       with another. What only they said is folded in here. */
                    <>
                      The studies this workflow runs on. Each keeps its <b>{document.entityName}</b> records&apos;
                      status in a <b>status attribute</b>; studies with the same one form a group, and each
                      group gets a worklist.
                    </>
                  }
                />
                {draft.entityName !== document.entityName ? (
                  <Banner tone="warning" icon>
                    The entity was changed to <code className="font-mono">{draft.entityName}</code> but not
                    saved. Assignments always bind the stored entity,{' '}
                    <code className="font-mono">{document.entityName}</code>; save or discard first.
                  </Banner>
                ) : null}
                <AssignmentsPanel
                  workflowId={workflowId}
                  workflowState={document.workflowState}
                  entityName={document.entityName}
                  assignments={assignments.data ?? []}
                  // The saved worklists, not the draft: they are what the server
                  // checks a study against.
                  requiredAttributes={requiredAttributes(document.worklists)}
                  // Saved too: which worklists a new study joins, and which it may be added to.
                  worklists={document.worklists}
                  // The draft's, for the Worklists column: a worklist just created
                  // shows there at once, marked unsaved.
                  draftWorklists={draft.worklists}
                  openAddRequest={assignRequest}
                  onAddRequestHandled={clearAssignRequest}
                  onCreateWorklist={readOnly ? undefined : createWorklist}
                  loading={assignments.loading}
                  error={assignments.error}
                  onChanged={() => {
                    void assignments.reload();
                    // Assignments change which studies resolve worklist columns.
                    void fields.reload();
                    void previewFields.reload();
                    void doc.reload();
                    onChanged?.();
                  }}
                />
              </Card>
            </TabsContent>

            <TabsContent value="worklists" className="mt-0">
              <Card id={stepAnchor('worklists')}>
                <StepHead
                  step={stepBadge('worklists')}
                  title="Worklists"
                  sub={
                    <>
                      The <b>queues</b> people work from. Each shows {document.entityName} records of one group
                      of studies — the ones with the status attribute it is for. Open one to choose the
                      statuses it shows and the roles that may open it (<b>Access</b>), and its columns
                      (<b>Fields</b>).
                    </>
                  }
                />
                <WorklistEditor
                  draft={draft}
                  onChange={setDraft}
                  inUseCounts={document.inUseCounts.worklists}
                  availableFields={fields.data}
                  statusAttributeNames={(assignments.data ?? []).map((a) => a.statusAttributeName)}
                  assignedStudies={scopeStudies}
                  fieldsLoading={fields.loading}
                  assignmentCount={assignmentCount}
                  preview={{
                    workflowId,
                    studies: previewStudies,
                    studyId: previewStudyId,
                    onStudyChange: setPickedStudyId,
                    fields: previewFields.data?.data,
                  }}
                  readOnly={readOnly}
                  openUid={openWorklistUid}
                  onOpenChange={setOpenWorklistUid}
                  /* The same move any "Fix" button makes: open the step's section,
                     scroll its card in and put the cursor there. */
                  onGoToAssignments={() =>
                    goTo({ section: step('studies').section, anchor: stepAnchor('studies') })
                  }
                />
              </Card>
            </TabsContent>
          </Tabs>
        </TabsContent>
      </Tabs>

      {!readOnly ? (
        <SaveBar
          parts={dirtyParts}
          problemCount={problems.length}
          busy={mutation.busy}
          onDiscard={() => setDraft(toDraft(document))}
          onSave={startSave}
          onShowProblems={showProblems}
        />
      ) : null}

      {/*
        Asked at save time rather than enforced at activation: the document is
        valid without it, so this offers the transition and takes "save without
        it" for an answer.
      */}
      <Dialog open={entryPromptOpen} onOpenChange={(o: boolean) => { if (!o) setEntryPromptOpen(false); }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <LogIn className="h-4 w-4 text-info" />
              Add the entry transition?
            </DialogTitle>
            <DialogDescription className="type-body-sm mt-1">
              {entryState && entryState.entries.length > 0 ? (
                <>
                  This workflow&rsquo;s entry transition points at{' '}
                  <b>{entryState.entries.map((t) => t.toStatus).join(', ')}</b>, but records start at{' '}
                  <b>{entryState.initial ? finalName(entryState.initial) : ''}</b>. Two different answers to
                  where a record begins.
                </>
              ) : (
                <>
                  Nothing in the document draws the way in to{' '}
                  <b>{entryState?.initial ? finalName(entryState.initial) : ''}</b>, the initial status.
                </>
              )}
            </DialogDescription>
          </DialogHeader>

          <p className="type-caption rounded-md border border-border bg-muted/40 p-2.5 text-muted-foreground">
            Records reach the initial status on their own once this workflow is active, so the save is
            fine without it. Adding it draws the entry on the canvas and leaves the transition available
            to run explicitly. It comes in with no roles — grant those on the Transitions tab.
          </p>

          <DialogFooter>
            <Button variant="outline" onClick={() => { setEntryPromptOpen(false); setSaveOpen(true); }}>
              Save without it
            </Button>
            <Button onClick={addEntryAndSave}>
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              Add it and save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ESignatureDialog
        open={exportOpen}
        title="Export workflow"
        description="The whole document — statuses, transitions, roles and the row predicates behind them — is downloaded as a file."
        confirmLabel="Sign & export"
        onConfirm={async () => { setExportOpen(false); await exportDocument(); }}
        onCancel={() => setExportOpen(false)}
      />

      <ESignatureDialog
        open={saveOpen}
        title="Save workflow"
        description="The whole document is replaced in one transaction, guarded by the version you loaded."
        confirmLabel="Sign & save"
        onConfirm={(model) => save(model as ESignature)}

        onCancel={() => setSaveOpen(false)}
      />

      <ESignatureDialog
        open={deployOpen}
        title="Activate workflow"
        description="Activating validates the graph, the assignments and every worklist's roles and statuses. From then on, records of the assigned studies are in its queues at the initial status."
        confirmLabel="Sign & activate"
        onConfirm={(model) => deploy(model as ESignature)}
        onCancel={() => setDeployOpen(false)}
      />

      <ESignatureDialog
        open={deactivateOpen}
        title="Pause workflow"
        description="Pausing closes every queue of this workflow at once: they leave everyone's queue list, and no record can be moved through it — including records already in flight. Nothing is written to the records, so resuming puts every queue back exactly as it is now. The document stays editable while paused."
        confirmLabel="Sign & pause"
        onConfirm={(model) => deactivate(model as ESignature)}
        onCancel={() => setDeactivateOpen(false)}
      />

      <ESignatureDialog
        open={activateOpen}
        title="Resume workflow"
        description="Resuming reopens this workflow's queues, holding exactly what they held when it was paused. It is re-validated first, because the document stayed editable while it was paused."
        confirmLabel="Sign & resume"
        onConfirm={(model) => activate(model as ESignature)}
        onCancel={() => setActivateOpen(false)}
      />

      <ESignatureDialog
        open={retireOpen}
        title="Retire workflow"
        description="A retired workflow stops taking records and becomes read-only. Records already in flight can still be moved. Unlike pausing, this cannot be undone."
        confirmLabel="Sign & retire"
        onConfirm={(model) => retire(model as ESignature)}
        onCancel={() => setRetireOpen(false)}
      />

      <ESignatureDialog
        open={deleteOpen}
        title={`Delete "${document.workflowName}"?`}
        description="The workflow and its statuses, transitions and worklists are soft-deleted. This is refused while any record still holds one of its statuses."
        confirmLabel="Sign & delete"
        onConfirm={(model) => remove(model as ESignature)}
        onCancel={() => setDeleteOpen(false)}
      />

      {mutation.busy ? <BusyOverlay label={mutation.label} /> : null}
    </>
  );
}

const TONE_CLASS = {
  muted: 'border-border bg-muted/50 text-muted-foreground',
  info: 'border-info/30 bg-info-50 text-info-700 dark:bg-info/10 dark:text-info',
  warning: 'border-warning/40 bg-warning-50 text-warning-700 dark:bg-warning/10 dark:text-warning',
} as const;

function Banner({
  tone,
  icon,
  children,
}: {
  tone: keyof typeof TONE_CLASS;
  icon?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className={`flex items-start gap-2.5 rounded-lg border p-3 ${TONE_CLASS[tone]}`}>
      {icon ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> : null}
      <div className="type-body-sm min-w-0 flex-1">{children}</div>
    </div>
  );
}
