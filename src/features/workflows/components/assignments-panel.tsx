import * as React from 'react';
import {
  ArrowDown, ArrowUp, Building2, Check, Copy, Database, Link2, Lock, Pencil, Plus, Search,
  Trash2, TriangleAlert,
} from 'lucide-react';

import { ApiErrorAlert } from '@/components/shared/ApiErrorAlert';
import { BusyOverlay } from '@/components/shared/BusyOverlay';
import { EmptyState, TableSkeleton } from '@/components/shared/EmptyState';
import { ESignatureDialog } from '@/components/shared/ESignatureDialog';
import { Pagination } from '@/components/shared/Pagination';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { SearchInput } from '@/components/ui/search-input';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { useMutation } from '@/hooks/use-async';
import { toast } from '@/hooks/use-toast';
import { toApiError, type ApiError } from '@/lib/apiError';
import { DEFAULT_PAGE_SIZE } from '@/lib/constants';
import { getISTDateTimeSystemFormat } from '@/lib/utils.helpers';

import { workflowApi } from '../api';
import { finalName, worklistCovers } from '../document';
import type { Assignment, DocWorklist, ESignature, WorkflowState } from '../types';
import { AddAssignmentDialog } from './assignment-add-dialog';
import { ChangeAttributeDialog } from './assignment-change-dialog';
import {
  compareAssignments, studyLabel, type RequiredAttribute, type SortKey,
} from './assignment-helpers';

/**
 * Assignments bind the workflow to studies and name, per study, the
 * `study_attribute` on the workflow's entity that stores each record's status.
 * The entity is the workflow's own (`workflow.entity_name`), so it is shown,
 * never picked. They are a separate resource from the document and take effect
 * immediately — there is no draft to save here.
 *
 * Rules the UI respects rather than discovers by failing:
 *  - (study, entity, status attribute) is the collision rule: an attribute
 *    already claimed by another workflow is refused (`ASSIGNMENT_CONFLICT`),
 *    so claimed candidates are marked in the picker;
 *  - `statusAttributeName` can change only while no record holds a status
 *    under it (Change attribute), and an assignment whose records hold one
 *    cannot be removed without releasing them (`ASSIGNMENT_IN_USE` for both).
 *    The lock icon and the record count show why a row is locked.
 */
export function AssignmentsPanel({
  workflowId,
  workflowState,
  entityName,
  assignments,
  requiredAttributes,
  worklists = [],
  draftWorklists,
  openAddRequest = 0,
  onAddRequestHandled,
  onCreateWorklist,
  loading,
  error,
  onChanged,
}: {
  workflowId: number;
  workflowState: WorkflowState;
  /** The workflow's anchor entity. */
  entityName: string;
  assignments: Assignment[];
  /** Attributes the saved worklists read; a study lacking any cannot be assigned. */
  requiredAttributes: RequiredAttribute[];
  /** The saved worklists: what the assign dialog checks a new study against. */
  worklists?: DocWorklist[];
  /**
   * The draft's worklists, for the Worklists column, so one created a moment
   * ago shows there (marked unsaved). Falls back to the saved ones.
   */
  draftWorklists?: Array<{ name: string; newName?: string; statusAttributeName?: string | null; isNew?: boolean }>;
  /** Bumped from outside (the routing map) to open the assign dialog. */
  openAddRequest?: number;
  /**
   * Told once the request has opened the dialog, so the caller can clear it.
   * The panel unmounts when Routing shows its other step; a request left
   * standing would open the dialog again every time the panel came back.
   */
  onAddRequestHandled?: () => void;
  /** Creates a draft worklist for a status attribute; offered where a study is in none. */
  onCreateWorklist?: (statusAttributeName: string) => void;
  loading: boolean;
  error: ApiError | undefined;
  onChanged: () => void;
}) {
  const [addOpen, setAddOpen] = React.useState(false);
  const [pendingRemove, setPendingRemove] = React.useState<Assignment | null>(null);
  const [changing, setChanging] = React.useState<Assignment | null>(null);
  // Opt-in for an assignment whose records are in the workflow: removing it
  // takes them out, which is a bigger act than unbinding a study.
  const [releaseRecords, setReleaseRecords] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [sort, setSort] = React.useState<{ by: SortKey; desc: boolean }>({ by: 'study', desc: false });
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(DEFAULT_PAGE_SIZE);
  const mutation = useMutation();

  React.useEffect(() => {
    if (openAddRequest > 0 && workflowState !== 'Retired') {
      setAddOpen(true);
      onAddRequestHandled?.();
    }
  }, [openAddRequest, workflowState, onAddRequestHandled]);

  const retired = workflowState === 'Retired';
  const studyCount = new Set(assignments.map((a) => a.studyId)).size;
  /**
   * What the queues hold: records with a stored status plus the ones auto-entry
   * shows at the initial status. `recordCount` alone read as "none" on a study
   * whose queue was full, because a freshly activated workflow has written no
   * status rows yet.
   */
  const inWorkflow = (a: Assignment) => (a.recordCount ?? 0) + (a.autoEnteredCount ?? 0);
  const recordTotal = assignments.reduce((n, a) => n + inWorkflow(a), 0);

  // Sorting, filtering and paging are all local: the endpoint returns every
  // assignment for the workflow in one response, so there is nothing to fetch
  // per page — only rows to slice.
  const rows = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? assignments.filter((a) =>
          [a.studyName, a.studyIdentifier, String(a.studyId), a.statusAttributeName]
            .some((text) => (text ?? '').toLowerCase().includes(q)))
      : assignments;
    const direction = sort.desc ? -1 : 1;
    return [...filtered].sort((a, b) => direction * compareAssignments(sort.by, a, b));
  }, [assignments, query, sort]);

  /*
   * Paging appears once more than one default page of assignments matches, and
   * stays from then on — tying it to the chosen page size instead would make
   * the controls vanish the moment someone picked a size big enough to hold
   * everything, taking the way back to a smaller size with them.
   */
  const paged = rows.length > DEFAULT_PAGE_SIZE;
  const lastPage = Math.max(1, Math.ceil(rows.length / pageSize));
  // Clamped rather than corrected in an effect, so removing the last row of
  // the last page falls back a page instead of rendering an empty table.
  const currentPage = Math.min(page, lastPage);
  const visibleRows = paged ? rows.slice((currentPage - 1) * pageSize, currentPage * pageSize) : rows;

  // A new filter, order or page size is a new list to read, so it starts at
  // the top rather than wherever the old one had been paged to.
  React.useEffect(() => { setPage(1); }, [query, sort, pageSize]);

  const toggleSort = (by: SortKey) =>
    setSort((prev) => (prev.by === by ? { by, desc: !prev.desc } : { by, desc: false }));

  const remove = async (signature: ESignature) => {
    const target = pendingRemove;
    if (!target) return;
    try {
      const result = await mutation.run(
        () => workflowApi.removeAssignment(workflowId, target.assignmentId, signature, releaseRecords),
        'Removing assignment…',
      );
      setPendingRemove(null);
      const study = studyLabel(target);
      toast({
        title: 'Assignment removed',
        description: result.released > 0
          ? `${result.released} record(s) were taken out of the workflow; ${entityName} records in ${study} are no longer governed by it.`
          : `${entityName} records in ${study} are no longer governed by this workflow.`,
        variant: 'success',
      });
      onChanged();
    } catch (err) {
      const apiError = toApiError(err);
      toast({
        title: 'Could not remove the assignment',
        description: apiError.message,
        variant: 'destructive',
      });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="max-w-2xl space-y-2">
          {/* What an assignment and a status attribute are is in the card
              heading above; this row is the counts. */}
          {assignments.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="secondary">
                <Building2 className="mr-1 h-3 w-3" />
                {studyCount} stud{studyCount === 1 ? 'y' : 'ies'}
              </Badge>
              <Badge variant="secondary">
                <Database className="mr-1 h-3 w-3" />
                {recordTotal} record{recordTotal === 1 ? '' : 's'} in flight
              </Badge>
            </div>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          {assignments.length > 3 ? (
            <SearchInput
              value={query}
              onValueChange={setQuery}
              placeholder="Filter by study or attribute…"
              containerClassName="w-64"
            />
          ) : null}
          {!retired ? (
            <Button size="sm" onClick={() => setAddOpen(true)}>
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              Assign a study
            </Button>
          ) : null}
        </div>
      </div>

      {error ? <ApiErrorAlert error={error} /> : null}

      <div className="rounded-xl border border-border bg-card">
        {loading && assignments.length === 0 ? (
          <TableSkeleton rows={3} columns={4} />
        ) : assignments.length === 0 ? (
          <EmptyState
            icon={Link2}
            title="No study assignments"
            description="Start here: assign the studies this workflow runs on. You will then create a worklist for them below."
            action={
              !retired ? (
                <Button size="sm" onClick={() => setAddOpen(true)}>
                  <Plus className="mr-1.5 h-3.5 w-3.5" />
                  Assign a study
                </Button>
              ) : undefined
            }
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <SortableHead label="Study" sortKey="study" sort={sort} onSort={toggleSort} />
                <SortableHead label="Status attribute" sortKey="attribute" sort={sort} onSort={toggleSort} />
                <TableHead>Worklists</TableHead>
                <SortableHead label="Records" sortKey="records" sort={sort} onSort={toggleSort} className="w-[120px]" />
                <SortableHead label="Created" sortKey="created" sort={sort} onSort={toggleSort} className="w-[180px]" />
                <TableHead className="w-[88px]" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="p-0">
                    <EmptyState
                      icon={Search}
                      title="No assignment matches"
                      description={`Nothing is on a study or attribute matching "${query.trim()}".`}
                      action={
                        <Button variant="outline" size="sm" onClick={() => setQuery('')}>
                          Clear filter
                        </Button>
                      }
                      className="py-8"
                    />
                  </TableCell>
                </TableRow>
              ) : null}
              {visibleRows.map((assignment) => (
                <TableRow key={assignment.assignmentId} className="group/row">
                  <TableCell>
                    <span className="flex items-center gap-2.5">
                      <span
                        aria-hidden
                        className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground transition-colors group-hover/row:bg-primary group-hover/row:text-primary-foreground"
                      >
                        <Building2 className="h-4 w-4" />
                      </span>
                      {/* The id is the wire value, not something to read: the
                          name and the identifier are what a person recognises.
                          `Study <id>` survives only for a study with neither,
                          where there is nothing else to call it. */}
                      <span className="min-w-0">
                        <span className="type-label block truncate">{studyLabel(assignment)}</span>
                        {assignment.studyName && assignment.studyIdentifier ? (
                          <span className="type-caption block truncate text-muted-foreground">
                            {assignment.studyIdentifier}
                          </span>
                        ) : null}
                      </span>
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className="flex items-center gap-1.5">
                      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
                        {assignment.statusAttributeName}
                      </code>
                      {assignment.recordCount > 0 ? (
                        <span title="Records hold values under this attribute, so it can no longer change">
                          <Lock className="h-3 w-3 text-muted-foreground" aria-label="locked" />
                        </span>
                      ) : null}
                      <CopyButton value={assignment.statusAttributeName} />
                    </span>
                  </TableCell>
                  {/* Which queues show this study's records: the worklists working
                      with its status attribute, or naming none. */}
                  <TableCell>
                    {(() => {
                      const shown = draftWorklists ?? worklists;
                      const covering = shown.filter((w) => worklistCovers(w, assignment.statusAttributeName));
                      if (covering.length > 0) {
                        return (
                          <span className="flex flex-wrap gap-1">
                            {covering.map((w) => (
                              <Badge key={finalName(w)} variant="secondary">
                                {finalName(w)}
                                {'isNew' in w && w.isNew ? <span className="ml-1 font-normal opacity-70">unsaved</span> : null}
                              </Badge>
                            ))}
                          </span>
                        );
                      }
                      return onCreateWorklist && !retired ? (
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7 border-dashed border-warning/60 text-warning-700 hover:bg-warning-50 dark:text-warning dark:hover:bg-warning/10"
                          title={`No worklist works with ${assignment.statusAttributeName} yet, so nobody can see these records`}
                          onClick={() => onCreateWorklist(assignment.statusAttributeName)}
                        >
                          <Plus className="mr-1 h-3.5 w-3.5" />
                          Create worklist
                        </Button>
                      ) : (
                        <span
                          className="type-caption flex items-center gap-1 text-warning-700 dark:text-warning"
                          title={`No worklist works with ${assignment.statusAttributeName}, so nobody can see these records`}
                        >
                          <TriangleAlert className="h-3 w-3 shrink-0" />
                          none yet
                        </span>
                      );
                    })()}
                  </TableCell>
                  <TableCell className="tabular-nums">
                    {inWorkflow(assignment) > 0 ? (
                      <Badge
                        variant="info"
                        title={
                          assignment.autoEnteredCount > 0
                            ? `${assignment.recordCount} with a stored status, ${assignment.autoEnteredCount} at the initial status with none written yet`
                            : `${assignment.recordCount} with a stored status`
                        }
                      >
                        {inWorkflow(assignment)}
                      </Badge>
                    ) : (
                      <span className="type-caption text-muted-foreground">none</span>
                    )}
                  </TableCell>
                  <TableCell className="type-caption text-muted-foreground">
                    {getISTDateTimeSystemFormat(assignment.dateCreated)}
                    <span className="block">{assignment.createdBy}</span>
                  </TableCell>
                  <TableCell>
                    <span className="flex items-center gap-0.5 opacity-70 transition-opacity group-hover/row:opacity-100 focus-within:opacity-100">
                      {/* Disabled rather than hidden once records hold a status,
                          so the reason is there to read on hover. */}
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => setChanging(assignment)}
                        disabled={retired || assignment.recordCount > 0}
                        aria-label={`Change status attribute for ${studyLabel(assignment)}`}
                        title={
                          retired
                            ? 'A retired workflow’s assignments cannot change'
                            : assignment.recordCount > 0
                              ? `${assignment.recordCount} record(s) hold a status in ${assignment.statusAttributeName}, so it can no longer change`
                              : 'Change the status attribute'
                        }
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => {
                          setReleaseRecords(false);
                          setPendingRemove(assignment);
                        }}
                        disabled={retired}
                        aria-label={`Remove assignment for ${studyLabel(assignment)}`}
                        title={
                          assignment.recordCount > 0
                            ? `${assignment.recordCount} record(s) hold a stored status; removing takes them out`
                            : 'Remove this assignment'
                        }
                        className="hover:bg-destructive/10 hover:text-destructive"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}

        {paged ? (
          <div className="border-t border-border px-4 py-3">
            <Pagination
              page={currentPage}
              count={pageSize}
              totalCount={rows.length}
              onPageChange={setPage}
              onCountChange={setPageSize}
            />
          </div>
        ) : null}
      </div>

      <AddAssignmentDialog
        open={addOpen}
        workflowId={workflowId}
        entityName={entityName}
        workflowState={workflowState}
        // What the workflow already calls its status attribute, so a study
        // that declares nothing usable does not invite a second spelling.
        existingAttributeNames={assignments.map((a) => a.statusAttributeName)}
        requiredAttributes={requiredAttributes}
        worklists={worklists}
        onClose={() => setAddOpen(false)}
        onChangedQuietly={onChanged}
        onAdded={() => {
          setAddOpen(false);
          onChanged();
        }}
      />

      <ChangeAttributeDialog
        workflowId={workflowId}
        entityName={entityName}
        workflowState={workflowState}
        assignment={changing}
        worklists={worklists}
        onClose={() => setChanging(null)}
        onChanged={() => {
          setChanging(null);
          onChanged();
        }}
      />

      <ESignatureDialog
        open={pendingRemove !== null}
        title="Remove assignment?"
        description={
          pendingRemove
            ? `The workflow stops governing ${entityName} records in ${studyLabel(pendingRemove)}.`
            : ''
        }
        confirmLabel="Sign & remove"
        confirmDisabled={(pendingRemove?.recordCount ?? 0) > 0 && !releaseRecords}
        onConfirm={(model) => remove(model as ESignature)}
        onCancel={() => setPendingRemove(null)}
      >
        {pendingRemove && pendingRemove.recordCount > 0 ? (
          <label className="flex items-start gap-2.5 rounded-lg border border-warning/40 bg-warning-50 p-3 dark:bg-warning/10">
            <Checkbox
              checked={releaseRecords}
              onCheckedChange={(v) => setReleaseRecords(v === true)}
              aria-label={`Take the ${pendingRemove.recordCount} records out of the workflow`}
              className="mt-0.5"
            />
            <span className="type-body-sm">
              Take the <b>{pendingRemove.recordCount}</b> record(s) in this study out of the workflow.
              {' '}
              <span className="text-muted-foreground">
                Their status is cleared, and they leave the workflow with the assignment. Nothing else
                takes a record out of a workflow — every transition lands on a status — so the assignment
                cannot be removed without this. The old values stay in the audit trail.
              </span>
            </span>
          </label>
        ) : null}
      </ESignatureDialog>

      {mutation.busy ? <BusyOverlay label={mutation.label} /> : null}
    </div>
  );
}

/**
 * Copies an attribute name. The confirmation is the button itself turning into
 * a tick for a moment — a toast for something this small would be noise.
 */
function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = React.useState(false);

  React.useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1200);
    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label={`Copy ${value}`}
      title={copied ? 'Copied' : 'Copy'}
      className="opacity-0 transition-opacity group-hover/row:opacity-100 focus-visible:opacity-100"
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => setCopied(true)).catch(() => undefined);
      }}
    >
      {copied ? (
        <Check className="h-3 w-3 text-success" />
      ) : (
        <Copy className="h-3 w-3 text-muted-foreground" />
      )}
    </Button>
  );
}

function SortableHead({
  label,
  sortKey,
  sort,
  onSort,
  className,
}: {
  label: string;
  sortKey: SortKey;
  sort: { by: SortKey; desc: boolean };
  onSort: (by: SortKey) => void;
  className?: string;
}) {
  const active = sort.by === sortKey;
  return (
    <TableHead className={className} aria-sort={active ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className="inline-flex items-center gap-1 transition-colors hover:text-primary"
      >
        {label}
        {active ? (
          sort.desc ? <ArrowDown className="h-3 w-3" /> : <ArrowUp className="h-3 w-3" />
        ) : (
          <ArrowUp className="h-3 w-3 opacity-0 transition-opacity group-hover:opacity-40" />
        )}
      </button>
    </TableHead>
  );
}
