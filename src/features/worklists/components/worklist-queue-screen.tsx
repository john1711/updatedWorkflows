import * as React from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, CheckCircle2, EyeOff, Filter,
  Inbox, PlayCircle, ShieldCheck, X,
} from 'lucide-react';

import { ApiErrorAlert } from '@/components/shared/ApiErrorAlert';
import { EmptyState, TableSkeleton } from '@/components/shared/EmptyState';
import { PageHeader } from '@/components/shared/PageHeader';
import { Pagination } from '@/components/shared/Pagination';
import { TokenPicker } from '@/components/shared/TokenPicker';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { useAsync } from '@/hooks/use-async';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { DEFAULT_PAGE_SIZE } from '@/lib/constants';
import { cn } from '@/lib/utils';
import { useIdentityStore } from '@/store/identityStore';

import { worklistApi } from '../api';
import { formatCell } from '../format';
import type { CellValue, QueueRow, TransitionResponse, WorklistColumn } from '../types';
import { RecordDetailSheet } from './record-detail-sheet';
import { TransitionDialog } from './transition-dialog';

/** Reserved sort keys the runtime accepts alongside the resolved columns. */
const RESERVED_SORT = ['recordId', 'status'] as const;

/** A record a transition moved this session, captured before it left the queue. */
interface MovedRecord {
  recordId: number;
  values: Record<string, CellValue>;
  toStatus: string;
}

interface DisplayRow {
  recordId: number;
  statusName: string | null;
  values: Record<string, CellValue>;
  /** Non-null when this record was moved in this session. */
  movedTo: string | null;
  /** True when the queue no longer returns it and it is only shown because it moved. */
  gone: boolean;
  /** Above 1 when several entity rows carry this record id; see QueueRow. */
  duplicateRows?: number;
}

/**
 * One queue. Columns, filters and sort keys are all dictated by what the API
 * resolved for the chosen study — a column the study does not define comes back
 * `isAvailable: false`, and the server rejects filtering or sorting on it with a
 * 400, so those affordances are disabled here rather than offered and refused.
 *
 * `isVisible` and `isFilter` are independent: the grid renders visible fields,
 * while a filter-only field (hidden, filterable) gets its input in the filter
 * panel since it has no column to sit under.
 *
 * `studyId` lives in the URL so a queue for a particular study can be linked to
 * and survives a reload.
 */
export function WorklistQueueScreen() {
  const { worklistId: worklistIdParam } = useParams<{ worklistId: string }>();
  const worklistId = Number(worklistIdParam);
  const identity = useIdentityStore((s) => s.identity);

  const [searchParams, setSearchParams] = useSearchParams();
  const studyIdFromUrl = Number(searchParams.get('studyId')) || undefined;

  const [page, setPage] = React.useState(1);
  const [count, setCount] = React.useState(DEFAULT_PAGE_SIZE);
  const [sortBy, setSortBy] = React.useState<string>('recordId');
  const [sortOrder, setSortOrder] = React.useState<'asc' | 'desc'>('asc');
  const [filterDraft, setFilterDraft] = React.useState<Record<string, string>>({});
  const [statusFilter, setStatusFilter] = React.useState<string[]>([]);
  const [showFilters, setShowFilters] = React.useState(false);
  // recordId -> its current status name, so the transitions on offer can be
  // narrowed to what is actually legal from where the selected records are.
  const [selected, setSelected] = React.useState<Map<number, string | null>>(new Map());
  const [transitionOpen, setTransitionOpen] = React.useState(false);
  const [openRecordId, setOpenRecordId] = React.useState<number | null>(null);
  // Records a transition just moved, kept on screen so the result is visible
  // instead of the row vanishing out of the queue the moment it succeeds.
  const [moved, setMoved] = React.useState<Map<number, MovedRecord>>(new Map());

  // Text filters hit the API on every keystroke otherwise.
  const filters = useDebouncedValue(filterDraft, 400);

  const detail = useAsync(
    () => worklistApi.get(worklistId, studyIdFromUrl),
    [worklistId, studyIdFromUrl, identity.roleId],
    { enabled: Number.isInteger(worklistId) && worklistId > 0 },
  );

  const studyId = detail.data?.studyId ?? undefined;
  const needsStudy = detail.data?.requiresStudySelection ?? false;

  const activeFilters = React.useMemo(() => {
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(filters)) {
      if (value.trim()) out[key] = value.trim();
    }
    if (statusFilter.length) out.status = statusFilter.join(',');
    return out;
  }, [filters, statusFilter]);

  const records = useAsync(
    () =>
      worklistApi.records(worklistId, {
        studyId,
        filters: Object.keys(activeFilters).length ? activeFilters : undefined,
        page,
        count,
        sortBy,
        sortOrder,
      }),
    [worklistId, studyId, activeFilters, page, count, sortBy, sortOrder, identity.roleId],
    { enabled: !!studyId && !needsStudy },
  );

  // Any change to what is being asked for invalidates the page and selection.
  React.useEffect(() => {
    setPage(1);
    setSelected(new Map());
  }, [activeFilters, count, studyId, worklistId]);

  // Asking a different question drops the overlay; a plain reload after a
  // transition does not, which is what keeps the moved rows in view.
  React.useEffect(() => {
    setMoved(new Map());
  }, [activeFilters, count, studyId, worklistId, page, sortBy, sortOrder]);

  const columns: WorklistColumn[] = records.data?.columns ?? detail.data?.columns ?? [];
  /*
    The status column is the assignment's attribute, so its header is the name
    that study gave it — `image_status` in one study and
    `abbvie_demo_464_image_status` in the next, under the same worklist. It
    changes with the study rather than reading a fixed "Status".
  */
  const statusColumn = records.data?.statusColumn ?? detail.data?.statusColumn;
  const statusLabel = statusColumn?.displayName || 'Status';
  const gridColumns = columns.filter((c) => c.isVisible);
  const rows = records.data?.data ?? [];
  const statusNames = detail.data?.statuses.map((s) => s.name) ?? [];

  /*
   * What the grid actually renders: the page the API returned, plus any record
   * this session moved that the query no longer matches. A record whose new
   * status is still in this queue comes back in `rows` and is only flagged; one
   * whose status left the queue is re-appended from what was captured, and
   * cannot be selected or opened because the API no longer counts it as being
   * in this worklist.
   */
  const displayRows: DisplayRow[] = React.useMemo(() => {
    const present = new Set(rows.map((r) => r.recordId));
    const fetched = rows.map((row) => ({
      recordId: row.recordId,
      statusName: row.status.name,
      values: row.values,
      movedTo: moved.get(row.recordId)?.toStatus ?? null,
      gone: false,
      duplicateRows: row.duplicateRows,
    }));
    const departed = [...moved.values()]
      .filter((m) => !present.has(m.recordId))
      .map((m) => ({
        recordId: m.recordId,
        statusName: m.toStatus,
        values: m.values,
        movedTo: m.toStatus,
        gone: true,
      }));
    return [...fetched, ...departed];
  }, [rows, moved]);

  const departedCount = displayRows.filter((r) => r.gone).length;

  const filterableColumns = columns.filter((c) => c.isFilter && c.isAvailable);
  // Filter-only fields: no column, so their inputs live in the panel.
  const panelFilterColumns = filterableColumns.filter((c) => !c.isVisible);
  const gridFilterColumns = filterableColumns.filter((c) => c.isVisible);
  // The server refuses a sort on a column whose isSortable is off, so the
  // header does not offer one either.
  const sortableKeys = [
    ...RESERVED_SORT,
    ...gridColumns.filter((c) => c.isAvailable && c.isSortable).map((c) => c.fieldName),
  ];

  const toggleSort = (key: string) => {
    if (!sortableKeys.includes(key as (typeof RESERVED_SORT)[number])) return;
    if (sortBy === key) setSortOrder((o) => (o === 'asc' ? 'desc' : 'asc'));
    else {
      setSortBy(key);
      setSortOrder('asc');
    }
  };

  const selectStudy = (nextStudyId: number) => {
    const next = new URLSearchParams(searchParams);
    next.set('studyId', String(nextStudyId));
    setSearchParams(next, { replace: true });
  };

  const allOnPageSelected = rows.length > 0 && rows.every((r) => selected.has(r.recordId));

  // An entry transition takes records that are not in any queue, so the button
  // that reaches them belongs here rather than on a row.

  /**
   * Only what the selection can actually run next. `detail.transitions` is every
   * transition the role may run anywhere in this workflow, which offered moves
   * out of statuses no selected record is in — each of those comes back a
   * per-record refusal. Entry transitions are excluded too: every record the
   * queue shows is in the workflow already, auto-entered ones included, so an
   * entry transition has nothing here to act on.
   */
  const selectedStatuses = React.useMemo(() => new Set(selected.values()), [selected]);
  const offeredTransitions = React.useMemo(
    () =>
      (detail.data?.transitions ?? []).filter(
        (t) => t.fromStatus !== null && selectedStatuses.has(t.fromStatus),
      ),
    [detail.data, selectedStatuses],
  );
  const spansStatuses = selectedStatuses.size > 1;

  /** Captures the rows a transition moved, before the reload drops them. */
  const rememberMoved = (result: TransitionResponse) => {
    const byId = new Map(rows.map((r) => [r.recordId, r]));
    setMoved((prev) => {
      const next = new Map(prev);
      for (const outcome of result.results) {
        if (!outcome.ok) continue;
        const row: QueueRow | undefined = byId.get(outcome.recordId);
        const values = row ? row.values : prev.get(outcome.recordId)?.values;
        if (!values) continue; // selected on another page; nothing captured to show
        next.set(outcome.recordId, {
          recordId: outcome.recordId,
          values,
          toStatus: outcome.toStatus ?? result.toStatus,
        });
      }
      return next;
    });
  };

  const clearFilters = () => {
    setFilterDraft({});
    setStatusFilter([]);
  };
  const filterCount = Object.keys(activeFilters).length;

  /**
   * One dismissable chip per thing currently narrowing the queue. Built from
   * the debounced `filters`, not the draft, so a half-typed value does not
   * appear as an applied filter and then vanish.
   */
  const activeChips = React.useMemo(() => {
    const chips: Array<{ key: string; label: string; value: string; clear: () => void }> = [];
    for (const name of statusFilter) {
      chips.push({
        key: `status:${name}`,
        label: statusLabel,
        value: name,
        clear: () => setStatusFilter((s) => s.filter((x) => x !== name)),
      });
    }
    for (const [key, value] of Object.entries(filters)) {
      if (!value.trim()) continue;
      const column = columns.find((c) => c.fieldName === key);
      chips.push({
        key: `col:${key}`,
        label: column?.displayName ?? key,
        value: value.trim(),
        clear: () => setFilterDraft((f) => ({ ...f, [key]: '' })),
      });
    }
    return chips;
  }, [statusFilter, filters, columns]);

  if (!Number.isInteger(worklistId) || worklistId <= 0) {
    return (
      <ApiErrorAlert
        error={{ status: 400, indxCode: null, code: null, message: 'Invalid worklist id.', data: null, errors: [] }}
      />
    );
  }

  if (detail.error) {
    return (
      <div className="space-y-4">
        <BackLink />
        <ApiErrorAlert error={detail.error} onRetry={detail.reload} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <BackLink />

      <PageHeader
        title={detail.data?.worklistName ?? 'Loading…'}
        description={
          detail.data
            ? `${detail.data.workflowName} · ${detail.data.entityName}${
                detail.data.workflowState === 'Retired' ? ' · workflow retired' : ''
              }`
            : undefined
        }
        actions={
          <>
            {filterableColumns.length > 0 || statusNames.length > 0 ? (
              <Button
                variant={showFilters ? 'secondary' : 'outline'}
                onClick={() => setShowFilters((v) => !v)}
              >
                <Filter className="mr-1.5 h-4 w-4" />
                Filters
                {filterCount > 0 ? (
                  <Badge variant="info" className="ml-1.5">{filterCount}</Badge>
                ) : null}
              </Button>
            ) : null}
            <Button
              onClick={() => setTransitionOpen(true)}
              disabled={selected.size === 0 || offeredTransitions.length === 0}
              title={
                selected.size === 0
                  ? 'Select records first'
                  : offeredTransitions.length === 0
                    ? `Your role has no transition out of ${[...selectedStatuses].map((s) => s ?? 'no status').join(' / ')}`
                    : undefined
              }
            >
              <PlayCircle className="mr-1.5 h-4 w-4" />
              Run transition{selected.size > 0 ? ` (${selected.size})` : ''}
            </Button>
          </>
        }
      />

      {/*
        Server-applied narrowing. These predicates are not in the filter panel
        because there is nothing to operate: they are applied before the queue
        reaches the client and cannot be cleared. Saying so is the difference
        between a queue that looks short and one that is visibly narrowed.
      */}
      {detail.data && detail.data.narrowedBy.length > 0 ? (
        <div className="flex flex-col gap-1.5 rounded-xl border border-info/40 bg-info-50 p-3 dark:bg-info/10">
          <p className="type-label flex items-center gap-1.5 text-info">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
            This queue is narrowed for you
          </p>
          <p className="type-caption text-muted-foreground">
            Records are hidden unless {detail.data.narrowedBy.join(' and ')}. This applies to the
            counts and to what you can act on, and it cannot be switched off here.
          </p>
        </div>
      ) : null}

      {/* Study picker — required when the worklist spans more than one study. */}
      {detail.data && detail.data.studies.length > 1 ? (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-3">
          <Label htmlFor="study-select" className="shrink-0">Study</Label>
          <Select value={studyId ? String(studyId) : ''} onValueChange={(v) => selectStudy(Number(v))}>
            <SelectTrigger id="study-select" className="max-w-sm">
              <SelectValue placeholder="Choose a study to open the queue" />
            </SelectTrigger>
            <SelectContent>
              {detail.data.studies.map((study) => (
                <SelectItem key={study.studyId} value={String(study.studyId)}>
                  {study.studyName || `Study ${study.studyId}`}
                  {study.studyIdentifier ? ` · ${study.studyIdentifier}` : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="type-caption text-muted-foreground">
            Columns resolve per study, so each one can show a different set.
          </p>
        </div>
      ) : null}

      {needsStudy ? (
        <div className="rounded-xl border border-border bg-card">
          <EmptyState
            icon={Inbox}
            title="Choose a study"
            description="This worklist spans several studies. Pick one above to load its queue."
          />
        </div>
      ) : null}

      {/*
        The column filters themselves now live in the table header, under the
        column each one narrows. What is left here is the part that has no
        column to sit under — status — and a readout of what is currently
        applied, so a narrowed queue says so without the panel being open.
      */}
      {!needsStudy && (showFilters || activeChips.length > 0) ? (
        <div className="animate-in fade-in slide-in-from-top-1 space-y-3 rounded-xl border border-border bg-card p-3 duration-200">
          {showFilters && statusNames.length > 0 ? (
            <div className="flex flex-wrap items-start gap-3">
              <Label className="mt-1.5 shrink-0" title={statusColumn?.attributeName}>{statusLabel}</Label>
              <div className="min-w-[240px] flex-1">
                <TokenPicker
                  value={statusFilter}
                  onChange={setStatusFilter}
                  options={statusNames}
                  placeholder="Search statuses…"
                  emptyHint="All statuses in this queue"
                />
              </div>
            </div>
          ) : null}

          {showFilters && panelFilterColumns.length > 0 ? (
            <div className="flex flex-wrap items-end gap-3">
              {panelFilterColumns.map((column) => (
                <div key={column.fieldName} className="w-[200px] space-y-1">
                  <Label htmlFor={`filter-${column.fieldName}`} className="flex items-center gap-1">
                    {column.displayName}
                    <EyeOff className="h-3 w-3 text-muted-foreground" aria-label="no column" />
                  </Label>
                  <Input
                    id={`filter-${column.fieldName}`}
                    type={column.filterType === 'date' ? 'date' : column.filterType === 'number' ? 'number' : 'text'}
                    value={filterDraft[column.fieldName] ?? ''}
                    onChange={(e) => setFilterDraft((f) => ({ ...f, [column.fieldName]: e.target.value }))}
                    placeholder={column.filterType ?? 'text'}
                    aria-label={`Filter by ${column.displayName}`}
                    className="h-8"
                  />
                </div>
              ))}
              <p className="type-caption basis-full text-muted-foreground">
                Filter-only fields narrow the queue without taking a column.
              </p>
            </div>
          ) : null}

          {activeChips.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="type-caption flex items-center gap-1.5 text-muted-foreground">
                <Filter className="h-3.5 w-3.5" />
                {records.data?.totalCount ?? 0} row{(records.data?.totalCount ?? 0) === 1 ? '' : 's'} match
              </span>
              {activeChips.map((chip) => (
                <button
                  key={chip.key}
                  type="button"
                  onClick={chip.clear}
                  title={`Remove the ${chip.label} filter`}
                  aria-label={`Remove the ${chip.label} filter`}
                  className={cn(
                    'type-caption inline-flex items-center gap-1 rounded-full border border-border bg-muted/50 py-0.5 pl-2 pr-1.5',
                    'transition-colors hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  )}
                >
                  <span className="text-muted-foreground">{chip.label}</span>
                  <span className="font-medium">{chip.value}</span>
                  <X className="h-3 w-3" />
                </button>
              ))}
              <Button variant="ghost" size="xs" onClick={clearFilters}>Clear all</Button>
            </div>
          ) : showFilters && filterableColumns.length === 0 && statusNames.length === 0 ? (
            <p className="type-caption text-muted-foreground">
              Nothing in this queue is filterable for the selected study.
            </p>
          ) : null}
        </div>
      ) : null}

      {records.error ? <ApiErrorAlert error={records.error} onRetry={records.reload} /> : null}

      {moved.size > 0 ? (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-success/30 bg-success-50 px-3 py-2 dark:bg-success/10">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />
          <p className="type-caption flex-1 text-success-700 dark:text-success">
            {moved.size} record{moved.size === 1 ? '' : 's'} moved.
            {departedCount > 0
              ? ` ${departedCount} left this queue and ${departedCount === 1 ? 'is' : 'are'} still listed below so you can see where ${departedCount === 1 ? 'it' : 'they'} went.`
              : ''}
          </p>
          <Button variant="ghost" size="xs" onClick={() => setMoved(new Map())}>Dismiss</Button>
        </div>
      ) : null}

      {!needsStudy ? (
        <div className="rounded-xl border border-border bg-card">
          <Table containerClassName="table-scroll">
            {/* Sticky so the column names survive a long queue; the inset
                shadow stands in for the border a collapsed table drops, and
                belongs on whichever row is last once the filter row is in. */}
            <TableHeader className="sticky top-0 z-10 [&_th]:bg-card [&>tr:last-child>th]:shadow-head-rule">
              <TableRow>
                <TableHead className="w-[44px]">
                  <Checkbox
                    checked={allOnPageSelected}
                    onCheckedChange={(checked) =>
                      setSelected((prev) => {
                        const next = new Map(prev);
                        rows.forEach((r) =>
                          checked ? next.set(r.recordId, r.status.name) : next.delete(r.recordId));
                        return next;
                      })
                    }
                    aria-label="Select all rows on this page"
                    disabled={rows.length === 0}
                  />
                </TableHead>
                <SortableHead
                  label="Record"
                  sortKey="recordId"
                  sortBy={sortBy}
                  sortOrder={sortOrder}
                  onSort={toggleSort}
                  className="w-[110px]"
                />
                {/* A queue spans several statuses, so which one a record is in
                    is part of reading it — and it is where a record moved this
                    session reports where it went. */}
                <SortableHead
                  label={statusLabel}
                  hint={statusColumn ? `Status, tracked in ${statusColumn.attributeName}` : undefined}
                  sortKey="status"
                  sortBy={sortBy}
                  sortOrder={sortOrder}
                  onSort={toggleSort}
                  className="w-[170px]"
                />
                {gridColumns.map((column) => (
                  <SortableHead
                    key={column.fieldName}
                    label={column.displayName}
                    sortKey={column.fieldName}
                    sortBy={sortBy}
                    sortOrder={sortOrder}
                    onSort={column.isAvailable ? toggleSort : undefined}
                    hint={!column.isAvailable ? 'Not defined for this study' : undefined}
                    unavailable={!column.isAvailable}
                  />
                ))}
              </TableRow>

              {/*
                Filters sit under the column they narrow rather than in a panel
                above the grid: it is one less place to look, and the input is
                beside the values it is being matched against.
              */}
              {showFilters && gridFilterColumns.length > 0 ? (
                <TableRow className="hover:bg-transparent">
                  <TableHead className="py-1.5" />
                  <TableHead className="py-1.5" />
                  {/* Status is filtered by the token picker above — it is not a
                      resolved column, so there is no box to put here. */}
                  <TableHead className="py-1.5" />
                  {gridColumns.map((column) => (
                    <TableHead key={column.fieldName} className="py-1.5">
                      {column.isFilter && column.isAvailable ? (
                        <Input
                          id={`filter-${column.fieldName}`}
                          type={column.filterType === 'date' ? 'date' : column.filterType === 'number' ? 'number' : 'text'}
                          value={filterDraft[column.fieldName] ?? ''}
                          onChange={(e) =>
                            setFilterDraft((f) => ({ ...f, [column.fieldName]: e.target.value }))
                          }
                          placeholder={column.filterType ?? 'text'}
                          aria-label={`Filter by ${column.displayName}`}
                          className="h-7 font-normal"
                        />
                      ) : null}
                    </TableHead>
                  ))}
                </TableRow>
              ) : null}
            </TableHeader>
            <TableBody>
              {records.loading && rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={gridColumns.length + 3} className="p-0">
                    <TableSkeleton rows={6} columns={Math.min(gridColumns.length + 2, 6)} />
                  </TableCell>
                </TableRow>
              ) : displayRows.length === 0 && !records.error ? (
                <TableRow>
                  <TableCell colSpan={gridColumns.length + 3} className="p-0">
                    <EmptyState
                      icon={Inbox}
                      title={filterCount > 0 ? 'No records match these filters' : 'Queue is empty'}
                      description={
                        filterCount > 0
                          ? 'Clear or loosen the filters to see the rest of the queue.'
                          : 'Nothing is waiting in this queue for the selected study.'
                      }
                      action={
                        filterCount > 0 ? (
                          <Button variant="outline" size="sm" onClick={clearFilters}>Clear filters</Button>
                        ) : undefined
                      }
                    />
                  </TableCell>
                </TableRow>
              ) : (
                displayRows.map((row) => (
                  <TableRow
                    key={row.recordId}
                    data-state={selected.has(row.recordId) ? 'selected' : undefined}
                    className={cn(
                      'group/row',
                      !row.gone && 'cursor-pointer hover:bg-accent/40',
                      row.gone && 'bg-muted/40',
                    )}
                    onClick={row.gone ? undefined : () => setOpenRecordId(row.recordId)}
                    title={row.gone ? undefined : 'Open this record'}
                  >
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <Checkbox
                        checked={selected.has(row.recordId)}
                        onCheckedChange={(checked) =>
                          setSelected((prev) => {
                            const next = new Map(prev);
                            if (checked) next.set(row.recordId, row.statusName);
                            else next.delete(row.recordId);
                            return next;
                          })
                        }
                        aria-label={`Select record ${row.recordId}`}
                        // Out of the queue: the API would refuse any transition on it.
                        disabled={row.gone}
                      />
                    </TableCell>
                    <TableCell className="tabular-nums">
                      <span className="inline-flex items-center gap-1">
                        {row.recordId}
                        {/* The id is not unique in the entity table, so this is
                            one of several rows carrying it. They share a single
                            status, which is why only one is listed. */}
                        {row.duplicateRows && row.duplicateRows > 1 ? (
                          <span
                            className="text-warning-700 dark:text-warning"
                            title={`${row.duplicateRows} rows of this study share record id ${row.recordId}. They hold one status between them, so this row stands for all of them and a transition moves every one. Only the first row's column values are shown.`}
                            aria-label={`${row.duplicateRows} rows share record id ${row.recordId}`}
                          >
                            <AlertTriangle className="h-3.5 w-3.5" />
                          </span>
                        ) : null}
                        {!row.gone ? (
                          <ArrowRight
                            aria-hidden
                            className="h-3 w-3 text-muted-foreground opacity-0 transition-opacity group-hover/row:opacity-100"
                          />
                        ) : null}
                      </span>
                    </TableCell>
                    <TableCell>
                      <span className="inline-flex flex-wrap items-center gap-1.5">
                        {row.statusName ? (
                          <Badge variant="secondary">{row.statusName}</Badge>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                        {/* Where it went, on the row it went from — otherwise a
                            successful transition just makes the row vanish. */}
                        {row.movedTo ? (
                          <Badge
                            variant="success"
                            title={
                              row.gone
                                ? 'Moved out of this queue in this session'
                                : 'Moved in this session; still in this queue'
                            }
                          >
                            moved
                          </Badge>
                        ) : null}
                      </span>
                    </TableCell>
                    {gridColumns.map((column) => (
                      <TableCell
                        key={column.fieldName}
                        className={cn('type-table', !column.isAvailable && 'text-muted-foreground')}
                      >
                        {String(row.values[column.fieldName] ?? '').length > 15 ? (
                          <span
                            className="inline-block max-w-[15ch] truncate align-bottom"
                            title={String(row.values[column.fieldName])}
                          >
                            {formatCell(row.values[column.fieldName], column)}
                          </span>
                        ) : (
                          formatCell(row.values[column.fieldName], column)
                        )}
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      ) : null}

      {records.data && records.data.totalCount > 0 ? (
        <Pagination
          page={page}
          count={count}
          totalCount={records.data.totalCount}
          onPageChange={setPage}
          onCountChange={setCount}
          disabled={records.loading}
        />
      ) : null}

      {/*
        What the selection amounts to, kept in view while you build it — the
        action itself is the Run transition button in the page header. Sticky
        rather than parked under the table, so selecting a record far down the
        page still says what you have and what it will and will not move.
      */}
      {!needsStudy && selected.size > 0 ? (
        <div
          className={cn(
            'sticky bottom-0 z-20 -mx-1 flex flex-wrap items-center gap-3 rounded-xl border border-primary/40 px-3 py-2',
            'bg-card/95 shadow-lg backdrop-blur supports-[backdrop-filter]:bg-card/80',
          )}
        >
          <p className="type-caption flex-1 text-foreground">
            {selected.size} selected
            {selected.size > rows.length ? ' (including rows on other pages)' : ''}
            {spansStatuses
              ? ` · spanning ${[...selectedStatuses].map((s) => s ?? 'no status').join(', ')}, so a transition will only move the records it starts from`
              : ''}
          </p>
          <Button variant="ghost" size="xs" onClick={() => setSelected(new Map())}>
            Clear selection
          </Button>
        </div>
      ) : null}

      {detail.data ? (
        <TransitionDialog
          open={transitionOpen}
          worklistId={worklistId}
          recordIds={[...selected.keys()]}
          transitions={offeredTransitions}
          onClose={() => setTransitionOpen(false)}
          onDone={(result) => {
            setTransitionOpen(false);
            if (result) rememberMoved(result);
            setSelected(new Map());
            void records.reload();
            // Counts on the queue card and the status list can both move.
            void detail.reload();
          }}
        />
      ) : null}

      <RecordDetailSheet
        worklistId={worklistId}
        recordId={openRecordId}
        studyId={studyId}
        onClose={() => setOpenRecordId(null)}
        onTransitioned={() => {
          void records.reload();
          void detail.reload();
        }}
      />
    </div>
  );
}

function BackLink() {
  return (
    <Link
      to="/worklists"
      className="type-caption inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="h-3.5 w-3.5" />
      My worklists
    </Link>
  );
}

function SortableHead({
  label,
  sortKey,
  sortBy,
  sortOrder,
  onSort,
  className,
  hint,
  unavailable,
}: {
  label: string;
  sortKey: string;
  sortBy: string;
  sortOrder: 'asc' | 'desc';
  onSort?: (key: string) => void;
  className?: string;
  hint?: string;
  unavailable?: boolean;
}) {
  const active = sortBy === sortKey;
  return (
    <TableHead className={className}>
      <span className="inline-flex items-center gap-1">
        {onSort ? (
          <button
            type="button"
            onClick={() => onSort(sortKey)}
            className="inline-flex items-center gap-1 hover:text-foreground"
          >
            {label}
            {active ? (
              sortOrder === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />
            ) : null}
          </button>
        ) : (
          <span className={unavailable ? 'text-muted-foreground' : undefined}>{label}</span>
        )}
        {unavailable ? (
          <span title={hint} className="inline-flex">
            <EyeOff className="h-3 w-3 text-muted-foreground" />
          </span>
        ) : null}
      </span>
      {hint && !unavailable ? <span className="type-caption block font-normal text-muted-foreground">{hint}</span> : null}
    </TableHead>
  );
}
