import * as React from 'react';
import {
  Building2, ChevronDown, ChevronUp, CircleDot, Columns3, Filter, Inbox, Link2, MoreHorizontal, Plus,
  ShieldCheck, Trash2, TriangleAlert, Users,
} from 'lucide-react';

import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { DragHandle } from '@/components/shared/DragHandle';
import { EmptyState } from '@/components/shared/EmptyState';
import { TokenPicker } from '@/components/shared/TokenPicker';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useDragList } from '@/hooks/use-drag-list';
import { cn } from '@/lib/utils';
import { useRoles } from '@/store/referenceStore';

import {
  addWorklist, coveredStudies, draftName, finalName, isRenamed, move, removeWorklist, renameWorklist,
  setWorklistRoles, setWorklistStatusAttribute, statusAttributeMismatches, statusAttributesInUse,
  assignedStatusAttributes, statusAttributeForNewWorklist,
  unfilteredRoles,
  type DraftDocument, type DraftWorklist, type ScopeStudy,
} from '../document';
import { rowAnchor } from '../steps';
import type { AvailableField, AvailableFieldsResponse } from '../types';
import { EntityPill } from './wf-pill';
import { FieldEditor } from './worklist-field-editor';
import { FilterEditor } from './worklist-filter-editor';
import type { QueuePreviewContext } from './worklist-queue-preview';

/**
 * What a row filter may be on: the fields already added to this worklist, in
 * their order. Each carries its entry from the field universe when there is
 * one, so the picker still shows type and coverage; a field the universe no
 * longer lists is offered as authored.
 */
function worklistFieldsAsCandidates(worklist: DraftWorklist, entityFields: AvailableField[]): AvailableField[] {
  return worklist.fields.map((f) =>
    entityFields.find((e) => e.fieldSource === f.fieldSource && e.fieldName === f.fieldName) ?? {
      fieldSource: f.fieldSource,
      fieldName: f.fieldName,
      displayName: f.displayName,
      dataType: null,
      availableInStudies: 0,
      totalStudies: 0,
      studyIds: [],
    });
}

/** The Select's value for "no status attribute": Select items cannot carry an empty value. */
const NO_STATUS_ATTRIBUTE = '__none__';

/**
 * The field universe as a worklist with a status attribute sees it: coverage
 * counted over the studies using that attribute only, since those are the
 * only ones it has to work in. A worklist naming none sees it as it is.
 */
function scopeEntityFields(
  worklist: DraftWorklist,
  entityFields: AvailableField[],
  covered: ScopeStudy[],
): AvailableField[] {
  if (!worklist.statusAttributeName) return entityFields;
  const ids = new Set(covered.map((s) => s.studyId));
  return entityFields.map((f) => {
    if (f.fieldSource !== 'ENTITY_ATTRIBUTE') {
      return { ...f, availableInStudies: covered.length, totalStudies: covered.length };
    }
    const studyIds = (f.studyIds ?? []).filter((id) => ids.has(id));
    return { ...f, studyIds, availableInStudies: studyIds.length, totalStudies: covered.length };
  });
}

/**
 * Worklists tab. A worklist is a queue over the workflow's entity: the
 * statuses whose records belong in it (`worklist_status`), the roles that may
 * open it (`worklist_role`), the fields it renders (`worklist_field`) and the
 * identity-bound predicates the server always applies (`worklist_filter`).
 *
 * There is no per-worklist entity: every row is one record of
 * `workflow.entity_name`, so the anchor is shown, not chosen.
 *
 * Fields come from `GET /available-fields`. One field list serves every study;
 * a study lacking an attribute resolves it unavailable at query time, so the
 * picker shows the coverage rather than hiding it.
 */
export function WorklistEditor({
  draft,
  onChange,
  inUseCounts,
  availableFields,
  statusAttributeNames = [],
  assignedStudies = [],
  fieldsLoading,
  assignmentCount,
  preview,
  readOnly,
  openUid,
  onOpenChange,
  onGoToAssignments,
}: {
  draft: DraftDocument;
  onChange: (draft: DraftDocument) => void;
  inUseCounts: Record<string, number>;
  availableFields: AvailableFieldsResponse | undefined;
  /**
   * The status attributes this workflow's assignments claim. Each is already
   * the queue's status column for its own study, so adding one as a field
   * would repeat it — and only for that study, reading "not defined for this
   * study" in every other.
   */
  statusAttributeNames?: string[];
  /**
   * The assigned studies, each with where it keeps its status: what a
   * worklist's Studies tab chooses from, and what the status-attribute rule
   * checks a worklist's fields against.
   */
  assignedStudies?: ScopeStudy[];
  fieldsLoading: boolean;
  assignmentCount: number;
  /**
   * The study the queue preview is drawn against. Separate from
   * `availableFields`, which stays unscoped: the picker's "defined in 2 of 3
   * studies" coverage is a question about every assigned study at once.
   */
  preview: QueuePreviewContext;
  readOnly: boolean;
  /**
   * The one worklist that is open, by uid; null for none. Held by the pane so
   * the routing map can open the worklist it creates or points at, and so it
   * survives Routing switching to its other step and back.
   */
  openUid: string | null;
  onOpenChange: (uid: string | null) => void;
  /** Switches to the Assignments tab; attribute fields are unpickable without one. */
  onGoToAssignments: () => void;
}) {
  const { roles: knownRoles } = useRoles();
  const [pendingRemove, setPendingRemove] = React.useState<number | null>(null);
  /*
   * One card open at a time, and none to start with: each header already
   * reads as the whole queue (name, studies, type, statuses, roles, columns),
   * so the list scans, and opening one is how you say which you are editing.
   * Opening another closes it. Tracked by uid, so reordering does not open the
   * wrong card.
   */
  const toggleOpen = (w: DraftWorklist) => onOpenChange(openUid === w.uid ? null : w.uid);
  // Which tab each card is on, by uid for the same reason.
  const [tab, setTab] = React.useState<Record<string, string>>({});

  /**
   * Open on the tab that needs work rather than always the same one: a queue
   * with no status or no role is not running whatever its fields say, and a
   * CUSTOM worklist with no handler cannot be saved.
   */
  const activeTab = (w: DraftWorklist) => {
    const chosen = tab[w.uid];
    if (chosen) return chosen;
    if (w.statuses.length === 0 || w.roles.length === 0) return 'access';
    if (w.worklistType === 'CUSTOM') return 'handler';
    return 'fields';
  };

  const statusNames = draft.statuses.map(finalName);
  const entityFields = availableFields?.data ?? [];
  // Every status attribute in play: the assignments' and the worklists' own.
  const ownStatusAttributes = React.useMemo(
    () => new Set([...statusAttributeNames, ...statusAttributesInUse(draft.worklists, assignedStudies)]),
    [statusAttributeNames, draft.worklists, assignedStudies],
  );
  // Studies come first: a worklist picks from the attributes they are assigned with.
  const statusAttributeOptions = assignedStatusAttributes(assignedStudies);
  // Worklists are made for assigned studies, so none can be added before one is.
  const canAdd = !readOnly && assignedStudies.length > 0;
  const add = (name?: string | null) => {
    const next = addWorklist(draft, name === undefined ? statusAttributeForNewWorklist(draft.worklists, assignedStudies) : name);
    onChange(next);
    // It was created to be filled in, so it opens.
    onOpenChange(next.worklists[next.worklists.length - 1]?.uid ?? null);
  };

  /*
   * With several groups of studies, "Add worklist" asks which one it is for
   * rather than guessing: that choice is the worklist's status attribute.
   */
  const addButton = () =>
    statusAttributeOptions.length > 1 ? (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" disabled={!canAdd}>
            <Plus className="mr-1.5 h-3.5 w-3.5" />
            Add worklist
            <ChevronDown className="ml-1 h-3.5 w-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          <DropdownMenuLabel className="type-caption font-normal text-muted-foreground">
            Which studies is it for?
          </DropdownMenuLabel>
          {statusAttributeOptions.map((name) => {
            const studies = coveredStudies({ statusAttributeName: name }, assignedStudies);
            const has = draft.worklists.some((w) => w.statusAttributeName === name);
            return (
              <DropdownMenuItem key={name} onSelect={() => add(name)} className="flex-col items-start gap-0.5">
                <span className="text-sm">{studiesLabel(studies)}</span>
                <span className="type-caption text-muted-foreground">
                  status attribute <code className="font-mono">{name}</code>
                  {has ? ' · already has a worklist' : ''}
                </span>
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    ) : (
      <Button
        size="sm"
        onClick={() => add()}
        disabled={!canAdd}
        title={canAdd ? undefined : 'Assign a study first: a worklist is made for the assigned studies.'}
      >
        <Plus className="mr-1.5 h-3.5 w-3.5" />
        Add worklist
      </Button>
    );
  const studiesLabel = (studies: ScopeStudy[]) =>
    studies.length === 0 ? 'no assigned study yet' : studies.map((s) => s.label).join(', ');

  const update = (index: number, patch: Partial<DraftWorklist>) =>
    onChange({ ...draft, worklists: draft.worklists.map((w, i) => (i === index ? { ...w, ...patch } : w)) });

  const drag = useDragList({
    disabled: readOnly,
    count: draft.worklists.length,
    onReorder: (from, to) => onChange({ ...draft, worklists: move(draft.worklists, from, to) }),
  });

  const activeCount = draft.worklists.filter((w) => w.isActive).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="max-w-2xl space-y-2">
          {/* What a worklist is, and where its statuses, roles and columns are
              set, is in the card heading above; this row is the counts. */}
          {draft.worklists.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="secondary">
                <Inbox className="mr-1 h-3 w-3" />
                {draft.worklists.length} worklist{draft.worklists.length === 1 ? '' : 's'}
              </Badge>
              <Badge variant={activeCount === 0 ? 'warning' : 'success'}>
                {activeCount} active
              </Badge>
              {draft.worklists.some((w) => w.roles.length === 0) ? (
                <Badge variant="warning">
                  <Users className="mr-1 h-3 w-3" />
                  {draft.worklists.filter((w) => w.roles.length === 0).length} nobody can open
                </Badge>
              ) : null}
            </div>
          ) : null}
        </div>
        {!readOnly ? addButton() : null}
      </div>

      {draft.worklists.length === 0 ? (
        <div className="rounded-xl border border-border bg-card">
          {assignedStudies.length === 0 ? (
            <EmptyState
              icon={Link2}
              title="Assign a study first"
              description="A worklist is made for the assigned studies: it works with the status attribute they keep their status in. Assign the studies above, then add their worklist here."
              action={
                !readOnly ? (
                  <Button size="sm" variant="outline" onClick={onGoToAssignments}>
                    <Link2 className="mr-1.5 h-3.5 w-3.5" />
                    Assigned studies
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <EmptyState
              icon={Inbox}
              title="No worklists"
              description="Studies are assigned. Now add a worklist for them — without one nobody can see or move their records."
              action={canAdd ? addButton() : undefined}
            />
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {draft.worklists.map((worklist, index) => {
            const held = inUseCounts[worklist.name] ?? 0;
            const renamed = isRenamed(worklist);
            const isOpen = openUid === worklist.uid;
            const visibleCount = worklist.fields.filter((f) => f.isVisible).length;
            const filterableCount = worklist.fields.filter((f) => f.isFilter).length;
            const unfiltered = unfilteredRoles(worklist);
            // Which assigned studies this queue covers, and what its pickers
            // and preview should be counted against as a result.
            const covered = coveredStudies(worklist, assignedStudies);
            const coveredIds = new Set(covered.map((s) => s.studyId));
            const scopedFields = scopeEntityFields(worklist, entityFields, covered);
            const scopedPreview: QueuePreviewContext =
              worklist.statusAttributeName
                ? {
                  ...preview,
                  studies: preview.studies.filter((s) => coveredIds.has(s.studyId)),
                  studyId: preview.studyId !== null && coveredIds.has(preview.studyId)
                    ? preview.studyId
                    : (covered[0]?.studyId ?? null),
                }
                : preview;
            // A status attribute it reads that it may not, or one nobody is assigned with.
            const mismatches = statusAttributeMismatches([worklist], assignedStudies);
            const studiesNeedAttention =
              mismatches.length > 0 || (!!worklist.statusAttributeName && assignmentCount > 0 && covered.length === 0);

            return (
              <div
                key={worklist.uid}
                id={rowAnchor('worklists', index)}
                {...drag.itemProps(index)}
                className={cn(
                  'group/worklist relative scroll-mt-4 overflow-hidden rounded-xl border border-border bg-card',
                  'transition-colors duration-200 hover:border-primary/30 focus-within:border-primary/40',
                  !worklist.isActive && 'bg-muted/30',
                  drag.itemClassName(index),
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    'absolute inset-y-0 left-0 w-1',
                    !worklist.isActive ? 'bg-border' : 'bg-primary/60',
                  )}
                />

                {/*
                  Header: identity and shape of the queue, in two lines — the
                  controls, then what the queue amounts to. The field labels are
                  for screen readers and tooltips; on screen the values say what
                  they are, and visible labels cost a line on every card.
                */}
                <div className="space-y-1.5 py-2 pl-5 pr-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {!readOnly ? (
                      <DragHandle
                        {...drag.handleProps(index)}
                        label={`Drag to reorder ${finalName(worklist)}`}
                        className="size-6"
                      />
                    ) : null}
                    <button
                      type="button"
                      onClick={() => toggleOpen(worklist)}
                      aria-expanded={isOpen}
                      aria-label={`${isOpen ? 'Collapse' : 'Expand'} ${finalName(worklist)}`}
                      className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      <ChevronDown className={cn('h-4 w-4 transition-transform duration-200', !isOpen && '-rotate-90')} />
                    </button>

                    <div className="min-w-[180px] flex-1">
                      <Label htmlFor={`wl-name-${index}`} className="sr-only">Name</Label>
                      <Input
                        id={`wl-name-${index}`}
                        value={draftName(worklist)}
                        onChange={(e) => onChange(renameWorklist(draft, index, e.target.value))}
                        disabled={readOnly}
                        className="h-8 font-medium"
                      />
                    </div>

                    {/* The link to the studies, so it is in the header rather
                        than in a tab: which group of studies this worklist is for. */}
                    <div className="w-[220px] min-w-0 shrink-0">
                      <Label htmlFor={`wl-status-attr-${index}`} className="sr-only">For studies with status attribute</Label>
                      <Select
                        value={worklist.statusAttributeName ?? NO_STATUS_ATTRIBUTE}
                        onValueChange={(v) =>
                          onChange(setWorklistStatusAttribute(draft, index, v === NO_STATUS_ATTRIBUTE ? null : v))
                        }
                        disabled={readOnly}
                      >
                        {/* The trigger is w-fit by default and would grow to the
                            selected item — attribute plus every study name —
                            over Type and Active. Fixed width, name only; the
                            studies are in the open list and the line below. */}
                        <SelectTrigger
                          id={`wl-status-attr-${index}`}
                          className={cn(
                            'h-8 w-full min-w-0 overflow-hidden font-mono text-xs *:data-[slot=select-value]:min-w-0',
                            studiesNeedAttention && 'border-warning',
                          )}
                          title={`For studies with status attribute: ${worklist.statusAttributeName ?? 'any — every assigned study'}`}
                        >
                          <SelectValue>
                            <span className="block min-w-0 truncate">
                              {worklist.statusAttributeName ?? 'Any — every assigned study'}
                            </span>
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent className="max-w-[min(26rem,90vw)]">
                          {statusAttributeOptions.map((name) => {
                            const studies = studiesLabel(coveredStudies({ statusAttributeName: name }, assignedStudies));
                            return (
                              <SelectItem key={name} value={name} title={`${name} — ${studies}`}>
                                <span className="flex min-w-0 flex-col">
                                  <span className="truncate font-mono text-xs">{name}</span>
                                  <span className="type-caption truncate text-muted-foreground">{studies}</span>
                                </span>
                              </SelectItem>
                            );
                          })}
                          <SelectItem value={NO_STATUS_ATTRIBUTE}>
                            <span className="text-xs">Any — every assigned study</span>
                          </SelectItem>
                          {/* Listed only so a stored value no study uses any more still shows. */}
                          {worklist.statusAttributeName && !statusAttributeOptions.includes(worklist.statusAttributeName) ? (
                            <SelectItem value={worklist.statusAttributeName} disabled>
                              <span className="font-mono text-xs">{worklist.statusAttributeName}</span>
                              <span className="type-caption ml-1.5 text-muted-foreground">no assigned study</span>
                            </SelectItem>
                          ) : null}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="w-[110px]">
                      <Label htmlFor={`wl-type-${index}`} className="sr-only">Type</Label>
                      <Select
                        value={worklist.worklistType}
                        onValueChange={(v) =>
                          update(index, {
                            worklistType: v as DraftWorklist['worklistType'],
                            // CUSTOM worklists carry no field or filter rows;
                            // SYSTEM ones carry no handler (ck on worklist).
                            fields: v === 'CUSTOM' ? [] : worklist.fields,
                            filters: v === 'CUSTOM' ? [] : worklist.filters,
                            handlerName: v === 'CUSTOM' ? worklist.handlerName : null,
                          })
                        }
                        disabled={readOnly}
                      >
                        <SelectTrigger id={`wl-type-${index}`} className="h-8" title="Type">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="SYSTEM">SYSTEM</SelectItem>
                          <SelectItem value="CUSTOM">CUSTOM</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <label
                      className={cn(
                        'flex h-8 cursor-pointer items-center gap-2 rounded-lg border px-2.5 transition-colors',
                        worklist.isActive
                          ? 'border-success/40 bg-success-50 dark:bg-success/10'
                          : 'border-border',
                        readOnly && 'cursor-default',
                      )}
                      title={
                        worklist.isActive
                          ? 'Visible to the roles below'
                          : 'Hidden from everyone until it is switched back on'
                      }
                    >
                      <Switch
                        checked={worklist.isActive}
                        onCheckedChange={(checked) => update(index, { isActive: checked })}
                        disabled={readOnly}
                      />
                      <span className="type-label">{worklist.isActive ? 'Active' : 'Inactive'}</span>
                    </label>

                    {!readOnly ? (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            className="opacity-60 transition-opacity group-hover/worklist:opacity-100 group-focus-within/worklist:opacity-100"
                            aria-label={`Actions for ${finalName(worklist)}`}
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem
                            disabled={index === 0}
                            onSelect={() => onChange({ ...draft, worklists: move(draft.worklists, index, index - 1) })}
                          >
                            <ChevronUp className="mr-2 h-3.5 w-3.5" />
                            Move up
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            disabled={index === draft.worklists.length - 1}
                            onSelect={() => onChange({ ...draft, worklists: move(draft.worklists, index, index + 1) })}
                          >
                            <ChevronDown className="mr-2 h-3.5 w-3.5" />
                            Move down
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            disabled={held > 0}
                            onSelect={() => setPendingRemove(index)}
                            className="text-destructive focus:text-destructive"
                          >
                            <Trash2 className="mr-2 h-3.5 w-3.5" />
                            {held > 0 ? `In use by ${held} record${held === 1 ? '' : 's'}` : 'Remove worklist'}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    ) : null}
                  </div>

                  {/* What the queue amounts to and who it serves, readable with the body folded. */}
                  <div className="flex flex-wrap items-center gap-1.5 pl-16">
                    <EntityPill entityName={draft.entityName} />
                    <Badge variant={worklist.statuses.length === 0 ? 'warning' : 'secondary'}>
                      <CircleDot className="mr-1 h-3 w-3" />
                      {worklist.statuses.length === 0
                        ? 'no statuses'
                        : `${worklist.statuses.length} status${worklist.statuses.length === 1 ? '' : 'es'}`}
                    </Badge>
                    <Badge variant={worklist.roles.length === 0 ? 'warning' : 'secondary'}>
                      <Users className="mr-1 h-3 w-3" />
                      {worklist.roles.length === 0
                        ? 'no roles'
                        : `${worklist.roles.length} role${worklist.roles.length === 1 ? '' : 's'}`}
                    </Badge>
                    {worklist.worklistType === 'SYSTEM' ? (
                      <>
                        <Badge variant="secondary">
                          <Columns3 className="mr-1 h-3 w-3" />
                          {visibleCount} column{visibleCount === 1 ? '' : 's'}
                        </Badge>
                        {filterableCount > 0 ? (
                          <Badge variant="secondary">
                            <Filter className="mr-1 h-3 w-3" />
                            {filterableCount} filterable
                          </Badge>
                        ) : null}
                        {worklist.filters.length > 0 ? (
                          <Badge variant="info">
                            <ShieldCheck className="mr-1 h-3 w-3" />
                            {worklist.filters.length} row filter{worklist.filters.length === 1 ? '' : 's'}
                          </Badge>
                        ) : null}
                      </>
                    ) : (
                      <Badge variant="gold">CUSTOM</Badge>
                    )}
                    {held > 0 ? <Badge variant="info">{held} in queue</Badge> : null}
                    <span className="type-caption ml-1 inline-flex min-w-0 items-center gap-1.5 text-muted-foreground">
                      <Building2 className="h-3 w-3 shrink-0" />
                      <span className={cn('min-w-0', studiesNeedAttention && 'text-warning-700 dark:text-warning')}>
                        Shows records of: {worklist.statusAttributeName ? studiesLabel(covered) : `every assigned study${covered.length ? ` (${studiesLabel(covered)})` : ''}`}
                      </span>
                    </span>
                  </div>
                  {worklist.statusAttributeName && assignedStudies.length > 0 && covered.length === 0 ? (
                    <p className="type-caption flex items-center gap-1.5 text-warning-700 dark:text-warning">
                      <TriangleAlert className="h-3.5 w-3.5 shrink-0" />
                      No assigned study uses {worklist.statusAttributeName}, so this queue is empty. Pick another status attribute above.
                    </p>
                  ) : null}
                  {mismatches.map((m) => (
                    <p key={m.attributeName} className="type-caption flex items-start gap-1.5 text-warning-700 dark:text-warning">
                      <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" />
                      <span>
                        {m.worklistStatusAttribute ? (
                          <>This worklist reads <code className="font-mono">{m.attributeName}</code>, which is another group&apos;s status attribute. Remove that field or row filter.</>
                        ) : (
                          <>
                            This worklist reads <code className="font-mono">{m.attributeName}</code> but also shows{' '}
                            {m.studies.map((x) => x.label).join(', ')}. Pick <code className="font-mono">{m.attributeName}</code> as
                            its status attribute above.
                          </>
                        )}
                      </span>
                    </p>
                  ))}

                  {renamed ? (
                    <p className="type-caption text-info">
                      Renaming from <code className="font-mono">{worklist.name}</code> on save.
                    </p>
                  ) : null}
                </div>

                {isOpen ? (
                  /*
                   * One concern at a time. The tabs mirror the tables a worklist
                   * writes to, so the card stays about one screen tall.
                   */
                  <Tabs
                    value={activeTab(worklist)}
                    onValueChange={(v) => setTab((t) => ({ ...t, [worklist.uid]: v }))}
                    className="border-t border-border"
                  >
                    <div className="px-4 pt-3 pl-5">
                      <TabsList>
                        <TabsTrigger value="access">
                          Access
                          {worklist.statuses.length === 0 || worklist.roles.length === 0 ? (
                            <span
                              aria-label="needs attention"
                              className="ml-1.5 inline-block size-1.5 rounded-full bg-warning"
                            />
                          ) : (
                            <span className="ml-1.5 text-muted-foreground">
                              {worklist.statuses.length}/{worklist.roles.length}
                            </span>
                          )}
                        </TabsTrigger>
                        {worklist.worklistType === 'SYSTEM' ? (
                          <>
                            <TabsTrigger value="fields">
                              Fields
                              <span className="ml-1.5 text-muted-foreground">{worklist.fields.length}</span>
                            </TabsTrigger>
                            <TabsTrigger value="filters">
                              Row filters
                              {unfiltered.length > 0 ? (
                                <span
                                  aria-label="needs attention"
                                  className="ml-1.5 inline-block size-1.5 rounded-full bg-warning"
                                />
                              ) : (
                                <span className="ml-1.5 text-muted-foreground">{worklist.filters.length}</span>
                              )}
                            </TabsTrigger>
                          </>
                        ) : (
                          <TabsTrigger value="handler">
                            Handler
                            {!worklist.handlerName ? (
                              <span
                                aria-label="needs attention"
                                className="ml-1.5 inline-block size-1.5 rounded-full bg-destructive"
                              />
                            ) : null}
                          </TabsTrigger>
                        )}
                      </TabsList>
                    </div>

                    <TabsContent value="access" className="grid gap-4 p-4 pl-5 md:grid-cols-2">
                      <div className="space-y-1.5 rounded-lg border border-border bg-muted/20 p-3">
                        <Label>
                          Statuses in this queue{' '}
                          {worklist.statuses.length === 0 ? (
                            <span className="type-caption font-normal text-warning-700 dark:text-warning">
                              — none, so the queue is empty
                            </span>
                          ) : null}
                        </Label>
                        <p className="type-caption text-muted-foreground">
                          Shape, not access: which records feed the queue.
                        </p>
                        <TokenPicker
                          value={worklist.statuses}
                          onChange={(statuses) => update(index, { statuses })}
                          options={statusNames}
                          disabled={readOnly}
                          placeholder="Search statuses…"
                          emptyHint="No statuses — this queue will always be empty."
                        />
                      </div>

                      <div className="space-y-1.5 rounded-lg border border-border bg-muted/20 p-3">
                        <Label>
                          Roles that may open it{' '}
                          {worklist.roles.length === 0 ? (
                            <span className="type-caption font-normal text-warning-700 dark:text-warning">
                              — none, so nobody sees it
                            </span>
                          ) : null}
                        </Label>
                        <p className="type-caption text-muted-foreground">
                          Access, not shape: a role sees the same columns as every other.
                        </p>
                        <TokenPicker
                          value={worklist.roles}
                          onChange={(roles) => onChange(setWorklistRoles(draft, index, roles))}
                          options={knownRoles}
                          allowCustom
                          disabled={readOnly}
                          placeholder="Search or type a role name…"
                          emptyHint="No roles — nobody will see this queue."
                        />
                      </div>
                    </TabsContent>

                    {worklist.worklistType === 'SYSTEM' ? (
                      <>
                        <TabsContent value="fields" className="p-4 pl-5">
                          <FieldEditor
                            fields={worklist.fields}
                            entityName={draft.entityName}
                            entityFields={scopedFields}
                            fieldsLoading={fieldsLoading}
                            assignmentCount={assignmentCount}
                            readOnly={readOnly}
                            ownStatusAttributes={ownStatusAttributes}
                            worklistStatusAttribute={worklist.statusAttributeName}
                            coveredStudies={covered}
                            onGoToStudies={() => window.document.getElementById(`wl-status-attr-${index}`)?.focus()}
                            preview={scopedPreview}
                            onGoToAssignments={onGoToAssignments}
                            onChange={(fields) => update(index, { fields })}
                          />
                        </TabsContent>
                        <TabsContent value="filters" className="p-4 pl-5">
                          <FilterEditor
                            filters={worklist.filters}
                            roles={worklist.roles}
                            unfilteredRoles={unfiltered}
                            entityName={draft.entityName}
                            entityFields={scopedFields}
                            pickable={worklistFieldsAsCandidates(worklist, scopedFields)}
                            readOnly={readOnly}
                            onChange={(filters) => update(index, { filters })}
                          />
                        </TabsContent>
                      </>
                    ) : (
                      <TabsContent value="handler" className="space-y-1.5 p-4 pl-5">
                        <Label htmlFor={`wl-handler-${index}`}>
                          Handler name <span className="text-destructive">*</span>
                        </Label>
                        <Input
                          id={`wl-handler-${index}`}
                          value={worklist.handlerName ?? ''}
                          onChange={(e) => update(index, { handlerName: e.target.value || null })}
                          disabled={readOnly}
                          className="h-8 max-w-sm font-mono text-xs"
                          placeholder="registered_handler_name"
                        />
                        <p className="type-caption text-muted-foreground">
                          A name in <code className="font-mono">utils/worklistHelper.js</code>, never code. The
                          handler supplies rows and declares its own columns; the engine still intersects
                          its IDs with access, scope and queue, and owns every write.
                        </p>
                        <p className="type-caption text-warning-700 dark:text-warning">
                          The handler registry ships empty, so no CUSTOM worklist can be deployed yet.
                        </p>
                      </TabsContent>
                    )}
                  </Tabs>
                ) : null}
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={pendingRemove !== null}
        title="Remove worklist?"
        description={
          pendingRemove === null
            ? ''
            : `"${finalName(draft.worklists[pendingRemove])}" and its fields and row filters will be removed when you save.`
        }
        confirmLabel="Remove"
        confirmVariant="destructive"
        onConfirm={() => {
          if (pendingRemove !== null) onChange(removeWorklist(draft, pendingRemove));
          setPendingRemove(null);
        }}
        onCancel={() => setPendingRemove(null)}
      />
    </div>
  );
}
