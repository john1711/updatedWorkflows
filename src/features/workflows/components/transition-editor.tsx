import * as React from 'react';
import {
  ArrowRight, ChevronDown, Copy, GitBranch, LogIn, MoreHorizontal, Plus, Search, ShieldCheck,
  Sparkles, Trash2, Users, X,
} from 'lucide-react';

import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { EmptyState } from '@/components/shared/EmptyState';
import { TokenPicker } from '@/components/shared/TokenPicker';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SearchInput } from '@/components/ui/search-input';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { useRoles } from '@/store/referenceStore';

import {
  addTransition, autoTransitionName, draftName, duplicateTransition, finalName, isRenamed,
  nameTransitionFromStatuses, removeTransition, renameTransition, setTransitionEdge,
  transitionNameFollowsStatuses,
  type DraftDocument,
} from '../document';
import { TransitionFlow } from './transition-flow';
import { StatusPill } from './wf-pill';

/** Sentinel for "no from-status", because a Select cannot hold null. */
const ENTRY = '__entry__';

/**
 * Transitions tab. A transition is an edge between two statuses plus the set of
 * roles allowed to run it; only a role listed here can move a record along it.
 *
 * `fromStatus: null` is an entry transition — it accepts records in the
 * worklist's study scope that hold no status yet. It is no longer how records
 * get in: an active workflow shows them at the initial status without one
 * (auto-entry). It draws the way in on the canvas and stays runnable as the
 * explicit path, which is why saving offers to add the one into the initial
 * status when the document has none. Entry transitions are refused on a
 * Retired workflow.
 *
 * The list is the graph, so each card leads with the edge it draws: the
 * from → to flow is the first thing on it, and the fields that qualify the edge
 * sit underneath. A filter is offered because a real workflow carries dozens of
 * edges and the one being edited is usually known by a status it touches.
 */
export function TransitionEditor({
  draft,
  onChange,
  readOnly,
}: {
  draft: DraftDocument;
  onChange: (draft: DraftDocument) => void;
  readOnly: boolean;
}) {
  const { roles: knownRoles } = useRoles();
  const [pendingRemove, setPendingRemove] = React.useState<number | null>(null);
  const [query, setQuery] = React.useState('');
  // Set from the flow map: narrows the list to the edges touching one status.
  const [statusFilter, setStatusFilter] = React.useState<string | null>(null);
  // The card the flow map just sent us to. Flashes, then stops.
  const [focusUid, setFocusUid] = React.useState<string | null>(null);
  /**
   * One card open at a time, and none to start with. Each row already reads as
   * the whole edge (name, from → to, roles, confirmation), so the list is
   * something you can scan, and opening a card is how you say which one you
   * are editing. Opening another closes it, so the page never becomes a stack
   * of open forms. A transition just added or duplicated opens, since it was
   * created to be filled in.
   */
  const [openUid, setOpenUid] = React.useState<string | null>(null);

  const isExpanded = (t: DraftDocument['transitions'][number]) => openUid === t.uid;

  const toggleExpanded = (t: DraftDocument['transitions'][number]) =>
    setOpenUid((uid) => (uid === t.uid ? null : t.uid));

  /** Applies an edit that creates a transition, and opens the one it created. */
  const changeAndOpenNew = (next: DraftDocument) => {
    const before = new Set(draft.transitions.map((t) => t.uid));
    const created = next.transitions.find((t) => !before.has(t.uid));
    onChange(next);
    if (created) setOpenUid(created.uid);
  };

  React.useEffect(() => {
    if (!focusUid) return;
    const card = document.getElementById(`transition-${focusUid}`);
    card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    // Focus the name field: arriving from the map usually means editing it.
    card?.querySelector<HTMLInputElement>('input')?.focus();
    const timer = setTimeout(() => setFocusUid(null), 1600);
    return () => clearTimeout(timer);
  }, [focusUid]);

  // A status that stops existing cannot keep filtering the list.
  const statusNamesKey = draft.statuses.map(finalName).join('\u0000');
  React.useEffect(() => {
    if (statusFilter && !statusNamesKey.split('\u0000').includes(statusFilter)) setStatusFilter(null);
  }, [statusFilter, statusNamesKey]);

  const statusNames = draft.statuses.map(finalName);
  const statusByName = new Map(draft.statuses.map((s) => [finalName(s), s]));

  const update = (index: number, patch: Partial<DraftDocument['transitions'][number]>) =>
    onChange({
      ...draft,
      transitions: draft.transitions.map((t, i) => (i === index ? { ...t, ...patch } : t)),
    });

  const entryCount = draft.transitions.filter((t) => t.fromStatus === null).length;
  const unreachableCount = draft.transitions.filter((t) => t.roles.length === 0).length;

  // Matching on both endpoints and the roles is what makes the filter useful:
  // "who can leave QC Failed" is the question being asked most of the time.
  const q = query.trim().toLowerCase();
  const matches = (index: number) => {
    const t = draft.transitions[index];
    if (statusFilter && t.fromStatus !== statusFilter && t.toStatus !== statusFilter) return false;
    if (!q) return true;
    return [
      draftName(t),
      t.fromStatus ?? 'entry',
      t.toStatus,
      ...t.roles,
    ].some((text) => text.toLowerCase().includes(q));
  };
  const visible = draft.transitions.map((_, i) => i).filter(matches);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        {/* What a transition is, entries and naming, are in the card heading
            above; this row is the counts and the actions. */}
        <div className="max-w-2xl space-y-2">
          {draft.transitions.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="secondary">
                <GitBranch className="mr-1 h-3 w-3" />
                {draft.transitions.length} transition{draft.transitions.length === 1 ? '' : 's'}
              </Badge>
              <Badge variant={entryCount === 0 ? 'warning' : 'info'}>
                <LogIn className="mr-1 h-3 w-3" />
                {entryCount === 0 ? 'no way in' : `${entryCount} entry`}
              </Badge>
              {unreachableCount > 0 ? (
                <Badge variant="warning">
                  <Users className="mr-1 h-3 w-3" />
                  {unreachableCount} with no role
                </Badge>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          {draft.transitions.length > 2 ? (
            <SearchInput
              value={query}
              onValueChange={setQuery}
              placeholder="Filter by name, status or role…"
              containerClassName="w-64"
            />
          ) : null}
          {!readOnly ? (
            <Button size="sm" onClick={() => changeAndOpenNew(addTransition(draft))} disabled={draft.statuses.length === 0}>
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              Add transition
            </Button>
          ) : null}
        </div>
      </div>

      {draft.statuses.length > 0 && draft.transitions.length > 0 ? (
        <TransitionFlow
          draft={draft}
          statusFilter={statusFilter}
          onStatusFilter={setStatusFilter}
          onFocusTransition={(uid) => {
            // Clearing the filters first guarantees the card is actually there
            // to scroll to — the map can point at an edge the list is hiding.
            setQuery('');
            setStatusFilter(null);
            // Arriving from the map means editing it, so open it on the way.
            setOpenUid(uid);
            setFocusUid(uid);
          }}
        />
      ) : null}

      {draft.statuses.length === 0 ? (
        <div className="rounded-xl border border-border bg-card">
          <EmptyState
            icon={GitBranch}
            title="Add statuses first"
            description="A transition connects two statuses, so there is nothing to connect yet."
          />
        </div>
      ) : draft.transitions.length === 0 ? (
        <div className="rounded-xl border border-border bg-card">
          <EmptyState
            icon={GitBranch}
            title="No transitions"
            description="Without an entry transition no record can join the workflow, so start with one into the initial status."
            action={
              !readOnly ? (
                <Button size="sm" onClick={() => changeAndOpenNew(addTransition(draft))}>
                  <Plus className="mr-1.5 h-3.5 w-3.5" />
                  Add transition
                </Button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="space-y-2">
          {visible.length === 0 ? (
            <div className="rounded-xl border border-border bg-card">
              <EmptyState
                icon={Search}
                title="No transition matches"
                description={
                  statusFilter && q
                    ? `Nothing touching ${statusFilter} also matches "${query.trim()}".`
                    : statusFilter
                      ? `No transition starts at or ends at ${statusFilter}.`
                      : `Nothing is named, starts at, ends at or is run by "${query.trim()}".`
                }
                action={
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setQuery('');
                      setStatusFilter(null);
                    }}
                  >
                    <X className="mr-1.5 h-3.5 w-3.5" />
                    Clear filter
                  </Button>
                }
              />
            </div>
          ) : null}

          {draft.transitions.map((transition, index) => {
            const renamed = isRenamed(transition);
            const isEntry = transition.fromStatus === null;
            const fromStatus = transition.fromStatus ? statusByName.get(transition.fromStatus) : undefined;
            const toStatus = statusByName.get(transition.toStatus);
            const noTarget = !transition.toStatus;
            const noRoles = transition.roles.length === 0;
            const generated = autoTransitionName(transition.fromStatus, transition.toStatus);
            // Shown as "auto" while the name is still the generated one, so it
            // is obvious why it moves when an endpoint changes.
            const followsStatuses = !!generated && transitionNameFollowsStatuses(transition);

            return (
              <div
                key={transition.uid}
                id={`transition-${transition.uid}`}
                hidden={!matches(index)}
                className={cn(
                  'group/transition relative overflow-hidden rounded-xl border border-border bg-card',
                  'transition-colors duration-200 hover:border-primary/30 hover:shadow-2',
                  'focus-within:border-primary/40 focus-within:shadow-2',
                  noTarget && 'border-destructive/40',
                  focusUid === transition.uid && 'border-primary ring-2 ring-primary/40',
                )}
              >
                {/* Signal rail: entry edges are the way in and finishing edges
                    the way out, in the colours their status pills use
                    (initial blue, final green). */}
                <span
                  aria-hidden
                  className={cn(
                    'absolute inset-y-0 left-0 w-1',
                    noTarget
                      ? 'bg-destructive/60'
                      : isEntry
                        ? 'bg-info/70'
                        : toStatus?.isFinal
                          ? 'bg-success/70'
                          : 'bg-border',
                  )}
                />

                {/*
                  Summary first, form second. Which edge this is, what it is
                  called, who may run it and whether it needs a confirmation all
                  read without opening anything; the controls underneath are for
                  changing those, not for finding out what they are. A real
                  workflow carries dozens of edges, and a page of open forms is
                  not something you can scan.
                */}
                <div className="py-2 pl-5 pr-3">
                  {/* One line per edge: name, then the edge it draws, then what
                      qualifies it. It wraps only when the screen is too narrow. */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => toggleExpanded(transition)}
                      aria-expanded={isExpanded(transition)}
                      aria-label={`${isExpanded(transition) ? 'Collapse' : 'Expand'} ${finalName(transition) || 'transition'}`}
                      className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      <ChevronDown
                        className={cn(
                          'h-4 w-4 transition-transform duration-200',
                          !isExpanded(transition) && '-rotate-90',
                        )}
                      />
                    </button>

                    <span className="type-caption flex size-6 shrink-0 items-center justify-center rounded-md bg-muted tabular-nums text-muted-foreground">
                      {index + 1}
                    </span>

                    <div className="w-full sm:w-56 sm:shrink-0 lg:w-64">
                      <Label htmlFor={`tr-name-${index}`} className="sr-only">Name</Label>
                      <span className="relative flex items-center">
                        <Input
                          id={`tr-name-${index}`}
                          value={draftName(transition)}
                          onChange={(e) => onChange(renameTransition(draft, index, e.target.value))}
                          disabled={readOnly}
                          className={cn('h-8 font-medium', !readOnly && 'pr-8')}
                          placeholder={generated || 'Transition name'}
                          title={
                            followsStatuses
                              ? 'Named from its statuses — type to name it yourself'
                              : undefined
                          }
                        />
                        {/* Offered only once the name has stopped following the
                            statuses — otherwise it would already say this. */}
                        {!readOnly && generated && !followsStatuses ? (
                          <button
                            type="button"
                            onClick={() => onChange(nameTransitionFromStatuses(draft, index))}
                            aria-label={`Name ${finalName(transition)} from its statuses`}
                            title={`Rename to "${generated}"`}
                            className="absolute right-2 flex items-center text-muted-foreground transition-colors hover:text-primary"
                          >
                            <Sparkles className="h-3.5 w-3.5" />
                          </button>
                        ) : null}
                      </span>
                    </div>

                    {/* The edge itself, read left to right. Each pill doubles as
                        the filter: "what else touches this status". */}
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                      {isEntry ? (
                        <span className="type-caption inline-flex items-center gap-1 rounded-full border border-info/40 bg-info/10 px-2 py-0.5 text-info">
                          <LogIn className="h-3 w-3" />
                          entry
                        </span>
                      ) : fromStatus ? (
                        <StatusFilterPill
                          status={finalName(fromStatus)}
                          isInitial={fromStatus.isInitial}
                          isFinal={fromStatus.isFinal}
                          active={statusFilter === finalName(fromStatus)}
                          onToggle={setStatusFilter}
                        />
                      ) : (
                        <span className="type-caption text-warning-700 dark:text-warning">unknown status</span>
                      )}
                      <ArrowRight
                        aria-hidden
                        className="h-3 w-3 shrink-0 text-muted-foreground transition-transform duration-200 group-hover/transition:translate-x-0.5 group-hover/transition:text-primary"
                      />
                      {toStatus ? (
                        <StatusFilterPill
                          status={finalName(toStatus)}
                          isInitial={toStatus.isInitial}
                          isFinal={toStatus.isFinal}
                          active={statusFilter === finalName(toStatus)}
                          onToggle={setStatusFilter}
                        />
                      ) : (
                        <span className="type-caption text-destructive">no target status</span>
                      )}
                    </div>

                    {followsStatuses && !readOnly ? (
                      <Badge variant="secondary" title="The name follows the From and To statuses">
                        <Sparkles className="mr-1 h-3 w-3" />
                        auto
                      </Badge>
                    ) : null}
                    {transition.requiresApproval ? (
                      <Badge variant="warning" title="The runtime asks for a confirmation first">
                        <ShieldCheck className="mr-1 h-3 w-3" />
                        confirm
                      </Badge>
                    ) : null}
                    <Badge
                      variant={noRoles ? 'warning' : 'secondary'}
                      title={noRoles ? 'Nobody can run this transition' : transition.roles.join(', ')}
                    >
                      <Users className="mr-1 h-3 w-3" />
                      {noRoles ? 'no roles' : `${transition.roles.length} role${transition.roles.length === 1 ? '' : 's'}`}
                    </Badge>

                    {/* One menu rather than a row of icons, as on the worklist
                        cards. Both actions are occasional. */}
                    {!readOnly ? (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            className="opacity-60 transition-opacity group-hover/transition:opacity-100 group-focus-within/transition:opacity-100"
                            aria-label={`Actions for ${finalName(transition)}`}
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={() => changeAndOpenNew(duplicateTransition(draft, index))}>
                            <Copy className="mr-2 h-3.5 w-3.5" />
                            Duplicate
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onSelect={() => setPendingRemove(index)}
                            className="text-destructive focus:text-destructive"
                          >
                            <Trash2 className="mr-2 h-3.5 w-3.5" />
                            Remove transition
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    ) : null}
                  </div>

                  {/* Only when it applies, so an ordinary row stays one line. */}
                  {renamed ? (
                    <p className="type-caption mt-1 pl-16 text-info">
                      Renaming from <code className="font-mono">{transition.name}</code> on save.
                    </p>
                  ) : null}
                </div>

                {isExpanded(transition) ? (
                  <div className="space-y-4 border-t border-border p-4 pl-5">
                    <div className="flex flex-wrap items-end gap-2 rounded-lg border border-border bg-muted/30 p-3">
                      <div className="min-w-[160px] flex-1 space-y-1.5">
                        <Label htmlFor={`tr-from-${index}`}>From</Label>
                        <Select
                          value={transition.fromStatus ?? ENTRY}
                          onValueChange={(v) =>
                            onChange(setTransitionEdge(draft, index, { fromStatus: v === ENTRY ? null : v }))
                          }
                          disabled={readOnly}
                        >
                          <SelectTrigger id={`tr-from-${index}`} className="h-8 bg-card">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value={ENTRY}>(entry — no status yet)</SelectItem>
                            {statusNames.map((name) => (
                              <SelectItem key={name} value={name}>{name}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

                      <ArrowRight aria-hidden className="mb-2 h-4 w-4 shrink-0 text-muted-foreground" />

                      <div className="min-w-[160px] flex-1 space-y-1.5">
                        <Label htmlFor={`tr-to-${index}`}>To</Label>
                        <Select
                          value={transition.toStatus || ''}
                          onValueChange={(v) => onChange(setTransitionEdge(draft, index, { toStatus: v }))}
                          disabled={readOnly}
                        >
                          <SelectTrigger
                            id={`tr-to-${index}`}
                            className={cn('h-8 bg-card', noTarget && 'border-destructive/50')}
                          >
                            <SelectValue placeholder="Choose a status" />
                          </SelectTrigger>
                          <SelectContent>
                            {statusNames
                              .filter((name) => name !== transition.fromStatus)
                              .map((name) => (
                                <SelectItem key={name} value={name}>{name}</SelectItem>
                              ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>

                    {/* What qualifies the edge: who may run it, and how hard it is to run. */}
                    <div className="grid gap-4 md:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor={`tr-roles-${index}`}>
                          Roles allowed to run it {noRoles ? (
                            <span className="type-caption font-normal text-warning-700 dark:text-warning">
                              — none, so nobody can
                            </span>
                          ) : null}
                        </Label>
                        <TokenPicker
                          id={`tr-roles-${index}`}
                          value={transition.roles}
                          onChange={(roles) => update(index, { roles })}
                          options={knownRoles}
                          allowCustom
                          disabled={readOnly}
                          placeholder="Search or type a role name…"
                          emptyHint="No roles — nobody can run this transition."
                        />
                      </div>

                      <label
                        className={cn(
                          'flex h-fit cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors',
                          transition.requiresApproval
                            ? 'border-warning/40 bg-warning-50 dark:bg-warning/10'
                            : 'border-border hover:bg-muted/40',
                          readOnly && 'cursor-default',
                        )}
                      >
                        <Switch
                          checked={transition.requiresApproval}
                          onCheckedChange={(checked) => update(index, { requiresApproval: checked })}
                          disabled={readOnly}
                          className="mt-0.5"
                        />
                        <span className="space-y-0.5">
                          <span className="type-label block">Requires confirmation</span>
                          <span className="type-caption block text-muted-foreground">
                            The runtime asks the user to confirm before this runs. It is a confirmation
                            step, not a second-person approval.
                          </span>
                        </span>
                      </label>
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}

          {visible.length > 0 && visible.length < draft.transitions.length ? (
            <p className="type-caption text-muted-foreground">
              Showing {visible.length} of {draft.transitions.length} transitions
              {statusFilter ? ` touching ${statusFilter}` : ''}.{' '}
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setStatusFilter(null);
                }}
                className="underline hover:text-foreground"
              >
                Clear filter
              </button>
            </p>
          ) : null}
        </div>
      )}

      <ConfirmDialog
        open={pendingRemove !== null}
        title="Remove transition?"
        description={
          pendingRemove === null
            ? ''
            : `"${finalName(draft.transitions[pendingRemove])}" will be removed when you save. Transitions hold no records, so this is always allowed.`
        }
        confirmLabel="Remove"
        confirmVariant="destructive"
        onConfirm={() => {
          if (pendingRemove !== null) onChange(removeTransition(draft, pendingRemove));
          setPendingRemove(null);
        }}
        onCancel={() => setPendingRemove(null)}
      />
    </div>
  );
}

/**
 * The status pills on a card double as the filter: clicking one asks "what else
 * touches this status", which is the question the card in front of you usually
 * provokes.
 */
function StatusFilterPill({
  status,
  isInitial,
  isFinal,
  active,
  onToggle,
}: {
  status: string;
  isInitial: boolean;
  isFinal: boolean;
  active: boolean;
  onToggle: (status: string | null) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onToggle(active ? null : status)}
      aria-pressed={active}
      title={active ? `Stop filtering by ${status}` : `Show every transition touching ${status}`}
      className="rounded-full transition-transform hover:scale-[1.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <StatusPill
        name={status}
        isInitial={isInitial}
        isFinal={isFinal}
        className={active ? 'border-primary ring-1 ring-primary/40' : undefined}
      />
    </button>
  );
}
