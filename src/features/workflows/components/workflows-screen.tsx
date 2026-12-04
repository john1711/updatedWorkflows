import * as React from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowDown, ArrowUp, ArrowUpDown, Check, Plus, Search, Upload, Workflow as WorkflowIcon,
} from 'lucide-react';

import { ApiErrorAlert } from '@/components/shared/ApiErrorAlert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useAsync } from '@/hooks/use-async';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { cn } from '@/lib/utils';

import { workflowApi } from '../api';
import { SECTIONS, type Section } from '../steps';
import type { WorkflowListParams, WorkflowState, WorkflowSummary } from '../types';
import { WorkflowDetailPane } from './workflow-detail-screen';
import { CreateWorkflowDialog, ImportWorkflowDialog } from './workflow-dialogs';
import { KpiStrip } from './workflow-ui';
import { EntityPill, WfDot, WorkflowStatePill } from './wf-pill';

/**
 * The Workflow Studio: a rail of workflows on the left, the selected one on
 * the right. The layout, the rail and the dashboard are icorev5_react's
 * workflow studio; what they are driven by is the v2 document API.
 *
 * The route carries the selection (`/workflows/:workflowId`), so a workflow is
 * still linkable and the browser's back button still works.
 */

type SortKey = 'name' | 'created' | 'modified';

const SORT_LABELS: Record<SortKey, string> = {
  name: 'Alphabetical',
  created: 'Date created',
  modified: 'Date modified',
};

const SORT_FIELD: Record<SortKey, NonNullable<WorkflowListParams['sortBy']>> = {
  name: 'workflowName',
  created: 'dateCreated',
  modified: 'dateModified',
};

const STATES: WorkflowState[] = ['Draft', 'Active', 'Inactive', 'Retired'];

/** Rail window. The state pills count what is loaded, so they stay truthful. */
const RAIL_PAGE = 50;
/** Cards per page on the no-selection dashboard. */
const DASH_PAGE_SIZE = 9;

export function WorkflowsScreen() {
  const navigate = useNavigate();
  const { workflowId: workflowIdParam } = useParams<{ workflowId: string }>();
  const selectedId =
    Number.isInteger(Number(workflowIdParam)) && Number(workflowIdParam) > 0
      ? Number(workflowIdParam)
      : null;

  /*
   * The open section rides in the query string beside the selected workflow.
   * It was local state in the pane, so a refresh or a Back dropped the author
   * on Overview and a link to "the worklists of workflow 21" could not be sent.
   * `replace` keeps tab switching out of the history: Back should leave the
   * workflow, not walk its tabs.
   */
  const [params, setParams] = useSearchParams();
  const tabParam = params.get('tab');
  const section: Section = SECTIONS.some((s) => s.id === tabParam) ? (tabParam as Section) : 'overview';
  const setSection = React.useCallback(
    (next: Section) => {
      setParams(
        (prev) => {
          const copy = new URLSearchParams(prev);
          if (next === 'overview') copy.delete('tab');
          else copy.set('tab', next);
          return copy;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  const [search, setSearch] = React.useState('');
  const debouncedSearch = useDebouncedValue(search, 300);
  const [filterState, setFilterState] = React.useState<WorkflowState | 'all'>('all');
  const [sortKey, setSortKey] = React.useState<SortKey>('modified');
  const [sortDir, setSortDir] = React.useState<'asc' | 'desc'>('desc');
  const [railCount, setRailCount] = React.useState(RAIL_PAGE);
  const [dashPage, setDashPage] = React.useState(1);

  const [createOpen, setCreateOpen] = React.useState(false);
  const [importOpen, setImportOpen] = React.useState(false);

  /*
    Search and sort are the server's (`GET /workflows`), the state filter is
    not: the pills have to say how many Drafts and Active ones there are, and a
    filtered response cannot answer that. One window, filtered in the rail.
  */
  const list = useAsync(
    () =>
      workflowApi.list({
        searchTerm: debouncedSearch || undefined,
        sortBy: SORT_FIELD[sortKey],
        sortOrder: sortDir,
        page: 1,
        count: railCount,
      }),
    [debouncedSearch, sortKey, sortDir, railCount],
  );

  const workflows = React.useMemo(() => list.data?.data ?? [], [list.data]);
  const totalCount = list.data?.totalCount ?? 0;

  const counts = React.useMemo(() => {
    const byState: Record<WorkflowState | 'all', number> = {
      all: workflows.length, Draft: 0, Active: 0, Inactive: 0, Retired: 0,
    };
    for (const w of workflows) byState[w.workflowState] += 1;
    return byState;
  }, [workflows]);

  const filtered = React.useMemo(
    () => (filterState === 'all' ? workflows : workflows.filter((w) => w.workflowState === filterState)),
    [workflows, filterState],
  );

  React.useEffect(() => setDashPage(1), [debouncedSearch, filterState, sortKey, sortDir]);

  const chooseSort = (key: SortKey) => {
    if (key === sortKey) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir(key === 'name' ? 'asc' : 'desc');
    }
  };

  return (
    <div className="flex h-full min-h-0">
      {/* Workflow list rail */}
      <aside className="flex w-72 shrink-0 flex-col border-r bg-card">
        <button
          type="button"
          className="flex items-center gap-2 px-4 pb-3 pt-4 text-left transition-opacity hover:opacity-85"
          onClick={() => navigate('/workflows')}
        >
          <span className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <WorkflowIcon className="size-4" />
          </span>
          <span className="text-sm font-semibold tracking-tight text-foreground">Workflow Studio</span>
        </button>

        <div className="flex gap-2 px-3 pb-2">
          <Button className="flex-1" onClick={() => setCreateOpen(true)}>
            <Plus className="size-4 mr-1" /> New workflow
          </Button>
          <Button variant="outline" title="Import workflow configuration" onClick={() => setImportOpen(true)}>
            <Upload className="size-4 mr-1" /> Import
          </Button>
        </div>

        <div className="flex items-center gap-2 px-3 pb-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search…"
              aria-label="Search workflows"
              className="h-9 pl-8"
            />
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                className="size-9 shrink-0"
                title={`Sort by ${SORT_LABELS[sortKey].toLowerCase()} (${sortDir === 'asc' ? 'ascending' : 'descending'})`}
                aria-label="Sort workflows"
              >
                <ArrowUpDown className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              {(Object.keys(SORT_LABELS) as SortKey[]).map((key) => (
                <DropdownMenuItem key={key} onClick={() => chooseSort(key)}>
                  <span className="flex-1">{SORT_LABELS[key]}</span>
                  {sortKey === key ? <Check className="size-3.5 shrink-0" /> : null}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}>
                {sortDir === 'asc' ? <ArrowUp className="size-3.5" /> : <ArrowDown className="size-3.5" />}
                <span className="flex-1">{sortDir === 'asc' ? 'Ascending' : 'Descending'}</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <div className="flex flex-wrap gap-1.5 px-3 pb-2.5">
          {(['all', ...STATES] as const).map((f) => (
            <button
              key={f}
              onClick={() => setFilterState(f)}
              className={cn(
                'rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors',
                filterState === f
                  ? 'border-primary/40 bg-accent text-primary'
                  : 'text-muted-foreground hover:bg-muted/60',
              )}
            >
              {f === 'all' ? `All ${counts.all}` : `${f} ${counts[f]}`}
            </button>
          ))}
        </div>

        <nav className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-4" aria-label="Workflows">
          {list.loading && workflows.length === 0 ? (
            <div className="space-y-0.5" aria-busy="true" aria-label="Loading workflows">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="flex items-start gap-2.5 rounded-lg px-3 py-2.5">
                  <Skeleton className="mt-1.5 size-2 shrink-0 rounded-full" />
                  <span className="min-w-0 flex-1">
                    <Skeleton className="h-3.5 w-3/4 rounded" />
                    <Skeleton className="mt-2 h-2.5 w-1/2 rounded" />
                  </span>
                </div>
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="p-4 text-center text-xs text-muted-foreground">
              {workflows.length === 0 ? 'No workflows yet' : 'No matches'}
            </div>
          ) : (
            filtered.map((w) => (
              <button
                key={w.workflowId}
                onClick={() => navigate(`/workflows/${w.workflowId}`)}
                aria-current={selectedId === w.workflowId ? 'true' : undefined}
                className={cn(
                  'flex w-full items-start gap-2.5 rounded-lg px-3 py-2.5 text-left transition-colors',
                  selectedId === w.workflowId ? 'bg-accent' : 'hover:bg-muted/60',
                )}
              >
                <span className="mt-1.5">
                  <WfDot state={w.workflowState} />
                </span>
                <span className="min-w-0 flex-1">
                  <span
                    className={cn(
                      'block truncate text-sm font-semibold',
                      selectedId === w.workflowId && 'text-primary',
                    )}
                  >
                    {w.workflowName}
                  </span>
                  <span className="mt-0.5 block text-[11px] text-muted-foreground">
                    {w.statusCount} statuses · {w.transitionCount} transitions
                  </span>
                </span>
              </button>
            ))
          )}

          {workflows.length < totalCount ? (
            <div className="px-1 pt-2">
              <Button
                variant="outline"
                size="sm"
                className="w-full"
                disabled={list.loading}
                onClick={() => setRailCount((c) => c + RAIL_PAGE)}
              >
                Show more ({workflows.length} of {totalCount})
              </Button>
            </div>
          ) : null}
        </nav>
      </aside>

      {/* Main */}
      <main className="flex-1 overflow-y-auto bg-background">
        <div className="mx-auto max-w-[1180px] px-6 py-4 lg:px-9">
          {list.error && !selectedId ? <ApiErrorAlert error={list.error} onRetry={list.reload} /> : null}

          {selectedId ? (
            <WorkflowDetailPane
              key={selectedId}
              workflowId={selectedId}
              section={section}
              onSectionChange={setSection}
              onChanged={() => void list.reload()}
              onDeleted={() => {
                void list.reload();
                navigate('/workflows');
              }}
              onBack={() => navigate('/workflows')}
            />
          ) : list.loading && workflows.length === 0 ? (
            <DashboardSkeleton />
          ) : (
            <Dashboard
              workflows={filtered}
              totalCount={totalCount}
              page={dashPage}
              onPageChange={setDashPage}
              onOpen={(id) => navigate(`/workflows/${id}`)}
              onCreate={() => setCreateOpen(true)}
            />
          )}
        </div>
      </main>

      <CreateWorkflowDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(id) => {
          setCreateOpen(false);
          void list.reload();
          navigate(`/workflows/${id}`);
        }}
      />

      <ImportWorkflowDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={(id) => {
          setImportOpen(false);
          void list.reload();
          navigate(`/workflows/${id}`);
        }}
      />
    </div>
  );
}

/** What the main pane shows with nothing selected: the studio's own numbers. */
function Dashboard({
  workflows,
  totalCount,
  page,
  onPageChange,
  onOpen,
  onCreate,
}: {
  workflows: WorkflowSummary[];
  totalCount: number;
  page: number;
  onPageChange: (page: number) => void;
  onOpen: (workflowId: number) => void;
  onCreate: () => void;
}) {
  const totals = React.useMemo(
    () =>
      workflows.reduce(
        (acc, w) => ({
          st: acc.st + w.statusCount,
          tr: acc.tr + w.transitionCount,
          wl: acc.wl + w.worklistCount,
          // One study can carry several workflows, so this counts assignments
          // rather than distinct studies — it is the studio's workload, not a
          // study census.
          as: acc.as + w.assignments.length,
        }),
        { st: 0, tr: 0, wl: 0, as: 0 },
      ),
    [workflows],
  );

  const totalPages = Math.max(1, Math.ceil(workflows.length / DASH_PAGE_SIZE));
  const current = Math.min(page, totalPages);
  const pageItems = workflows.slice((current - 1) * DASH_PAGE_SIZE, current * DASH_PAGE_SIZE);

  return (
    <>
      <div className="mb-6">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">Workflows</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">
          Select a workflow on the left to view or edit, or create a new one.
        </p>
      </div>

      <KpiStrip
        items={[
          { val: workflows.length, label: 'Workflows' },
          { val: totals.st, label: 'Statuses' },
          { val: totals.tr, label: 'Transitions' },
          { val: totals.wl, label: 'Worklists' },
          { val: totals.as, label: 'Study assignments' },
        ]}
      />

      <div className="mb-3 text-xs text-muted-foreground">
        {workflows.length === 0
          ? 'No workflows'
          : `Showing ${(current - 1) * DASH_PAGE_SIZE + 1}-${Math.min(current * DASH_PAGE_SIZE, workflows.length)} of ${workflows.length}${
              totalCount > workflows.length ? ` loaded (${totalCount} in total)` : ''
            } workflows`}
      </div>

      {workflows.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border bg-card py-14 text-center">
          <p className="text-sm font-semibold text-foreground">Nothing here yet</p>
          <p className="max-w-sm text-xs text-muted-foreground">
            Create a Draft workflow, add its statuses and transitions, assign it to a study, then deploy.
          </p>
          <Button onClick={onCreate}>
            <Plus className="size-4 mr-1" /> New workflow
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {pageItems.map((w) => (
            <button
              key={w.workflowId}
              onClick={() => onOpen(w.workflowId)}
              className="flex flex-col rounded-xl border bg-card p-4 text-left transition-colors hover:border-primary/40 hover:bg-accent/30"
            >
              <div className="mb-2 flex w-full items-start justify-between gap-2">
                <span className="max-w-[65%] truncate text-sm font-bold leading-tight text-foreground">
                  {w.workflowName}
                </span>
                <WorkflowStatePill state={w.workflowState} />
              </div>
              {w.description ? (
                <p className="mb-3 line-clamp-2 text-xs text-muted-foreground">{w.description}</p>
              ) : null}
              <div className="mt-auto flex items-center gap-1.5 pt-1 text-[11px] text-muted-foreground">
                <EntityPill entityName={w.entityName} />
                <span>{w.statusCount} statuses</span>
                <span>·</span>
                <span>{w.transitionCount} transitions</span>
                <span>·</span>
                <span>{w.worklistCount} worklists</span>
              </div>
            </button>
          ))}
        </div>
      )}

      {totalPages > 1 ? (
        <div className="mt-5 flex items-center justify-center gap-3">
          <Button variant="outline" disabled={current <= 1} onClick={() => onPageChange(current - 1)}>
            Previous
          </Button>
          <span className="text-xs text-muted-foreground">
            Page {current} of {totalPages}
          </span>
          <Button variant="outline" disabled={current >= totalPages} onClick={() => onPageChange(current + 1)}>
            Next
          </Button>
        </div>
      ) : null}
    </>
  );
}

function DashboardSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading workflows">
      <div className="mb-6">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">Workflows</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">
          Select a workflow on the left to view or edit, or create a new one.
        </p>
      </div>
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="rounded-xl border bg-card p-4">
            <Skeleton className="h-7 w-12 rounded" />
            <Skeleton className="mt-2 h-3 w-20 rounded" />
          </div>
        ))}
      </div>
      <Skeleton className="mb-3 h-3 w-40 rounded" />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="flex flex-col rounded-xl border bg-card p-4">
            <div className="mb-2 flex items-start justify-between gap-2">
              <Skeleton className="h-4 w-32 rounded" />
              <Skeleton className="h-5 w-16 rounded-full" />
            </div>
            <Skeleton className="mb-3 h-3 w-full rounded" />
            <Skeleton className="mt-auto h-2.5 w-3/4 rounded" />
          </div>
        ))}
      </div>
    </div>
  );
}
