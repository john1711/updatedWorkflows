import * as React from 'react';

import { ApiErrorInline } from '@/components/shared/ApiErrorAlert';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { SearchInput } from '@/components/ui/search-input';
import { Switch } from '@/components/ui/switch';
import { useAsync } from '@/hooks/use-async';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { cn } from '@/lib/utils';

import { workflowApi } from '../api';
import type { CandidateStudy } from '../types';

/**
 * Searchable study list for the assignment dialog. Selects many: one workflow
 * binds to many studies (`workflow_assignment` is a join table keyed on
 * `(workflow_id, study_id)`), and binding them one dialog at a time was the
 * tedious part of setting a workflow up.
 *
 * Lists only the studies the workflow's entity reaches
 * (`GET /workflows/:id/candidate-studies`) — assigning one it cannot reach
 * produces a queue that can never have a row. The server answers that, since
 * it is a question about the entity's study join graph.
 *
 * "Show all studies" (`includeAll`) lifts the filter: a study is routinely
 * configured before its records land. Those rows stay marked via
 * `reachesEntity` rather than blended in.
 *
 * Search and the toggle are both server round-trips — the studies they reveal
 * were never in the page. `allCandidateStudies` walks every page, so the
 * result is one scroll rather than something to page through.
 *
 * If the endpoint fails, the picker falls back to entering an id directly: the
 * assignment only needs the id, and the API validates it anyway.
 */

export const studyLabel = (study: CandidateStudy): string =>
  study.studyName || study.studyIdentifier || `Study ${study.studyId}`;

/**
 * One template for the header and every row, so the columns line up without a
 * table — the rows have to stay <button>s to keep the keyboard behaviour the
 * picker already had. The attribute-count column is fixed so the study name
 * takes whatever is left.
 */
const GRID = 'grid grid-cols-[1.25rem_minmax(0,1fr)_5rem] items-center gap-3';

export function StudyPicker({
  workflowId,
  entityName,
  value,
  onChange,
  disabled,
}: {
  workflowId: number;
  /** The workflow's anchor entity, named in the empty state. */
  entityName: string;
  /** Selected study ids. Empty until something is picked. */
  value: number[];
  /** The ids, and the rows behind them where the picker has one. */
  onChange: (studyIds: number[], studies: CandidateStudy[]) => void;
  disabled?: boolean;
}) {
  const [query, setQuery] = React.useState('');
  const debounced = useDebouncedValue(query, 300);
  const [manualId, setManualId] = React.useState('');
  const [includeAll, setIncludeAll] = React.useState(false);
  const toggleId = React.useId();

  const studies = useAsync(
    () =>
      workflowApi.allCandidateStudies(workflowId, {
        searchTerm: debounced || undefined,
        includeAll: includeAll || undefined,
      }),
    [workflowId, debounced, includeAll],
    { enabled: !disabled },
  );

  const unavailable = !!studies.error;
  const rows = studies.data?.data ?? [];
  /*
   * Every row ever picked, kept so a selection can still describe itself once
   * it leaves the list — which it does the moment "show all" is switched back
   * off over an out-of-reach study, or a search narrows past it. Rows in the
   * current page are the fresher answer and win.
   */
  const [picked, setPicked] = React.useState<Record<number, CandidateStudy>>({});
  const known: Record<number, CandidateStudy> = { ...picked };
  for (const row of rows) known[row.studyId] = row;

  const selectedSet = new Set(value);
  const selected = value.map((id) => known[id]).filter(Boolean);
  const unreachedSelected = selected.filter((s) => !s.reachesEntity);

  const emit = (ids: number[], next: Record<number, CandidateStudy>) =>
    onChange(ids, ids.map((id) => next[id]).filter(Boolean));

  const toggle = (study: CandidateStudy) => {
    const next = { ...picked, [study.studyId]: study };
    setPicked(next);
    const ids = selectedSet.has(study.studyId)
      ? value.filter((id) => id !== study.studyId)
      : [...value, study.studyId];
    emit(ids, { ...next, ...Object.fromEntries(rows.map((r) => [r.studyId, r])) });
  };

  /** The rows this page could add — already-assigned ones are never offered. */
  const selectable = rows.filter((s) => s.assignedStatusAttributeName === null);
  const allShownSelected = selectable.length > 0 && selectable.every((s) => selectedSet.has(s.studyId));

  const toggleAllShown = () => {
    const next = { ...picked, ...Object.fromEntries(rows.map((r) => [r.studyId, r])) };
    setPicked(next);
    const shown = new Set(selectable.map((s) => s.studyId));
    // Only ever acts on what is on screen: a search is a statement about what
    // the user means, so "select all" under one must not reach past it.
    const ids = allShownSelected
      ? value.filter((id) => !shown.has(id))
      : [...value, ...selectable.filter((s) => !selectedSet.has(s.studyId)).map((s) => s.studyId)];
    emit(ids, next);
  };

  return (
    <div className="space-y-2">
      <SearchInput
        value={query}
        onValueChange={setQuery}
        placeholder="Search studies by name or identifier…"
        disabled={disabled || unavailable}
        aria-label="Search studies"
      />

      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={toggleId} className="font-normal">
          Show all studies
          <span className="type-caption block text-muted-foreground">
            {includeAll
              ? `Including studies ${entityName} does not reach.`
              : `Only studies that hold or declare ${entityName}.`}
          </span>
        </Label>
        <Switch
          id={toggleId}
          checked={includeAll}
          onCheckedChange={setIncludeAll}
          disabled={disabled || unavailable}
          aria-label="Show all studies"
        />
      </div>

      {unavailable ? (
        <div className="space-y-2">
          <ApiErrorInline error={studies.error!} />
          <p className="type-caption text-muted-foreground">
            The study list could not be loaded. Enter the id directly — the API validates it either way:
          </p>
          <input
            aria-label="Study id"
            className="h-8 w-40 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring"
            value={manualId}
            inputMode="numeric"
            placeholder="Study id"
            onChange={(e) => {
              const next = e.target.value.replace(/[^\d]/g, '');
              setManualId(next);
              // A typed id describes nothing about the study, so drop the rows
              // the summary below would otherwise still be reading. One id at a
              // time here: without the list there is nothing to multi-select.
              setPicked({});
              onChange(next ? [Number(next)] : [], []);
            }}
          />
        </div>
      ) : (
        <>
          <div className="table-scroll max-h-56 overflow-y-auto rounded-lg border border-border">
            {/* Pinned so the count column stays labelled through a long list. */}
            <div
              className={cn(
                GRID,
                'sticky top-0 z-10 border-b border-border bg-muted px-3 py-1.5',
                'type-caption font-medium text-muted-foreground',
              )}
            >
              <Checkbox
                checked={allShownSelected}
                onCheckedChange={toggleAllShown}
                disabled={disabled || selectable.length === 0}
                aria-label={allShownSelected ? 'Clear the studies shown' : 'Select the studies shown'}
              />
              <span>Study</span>
              <span className="text-right" title={`Attributes declared on ${entityName}`}>
                Attributes
              </span>
            </div>

            {studies.loading && rows.length === 0 ? (
              <p className="type-caption px-3 py-2 text-muted-foreground">Loading studies…</p>
            ) : rows.length === 0 ? (
              <p className="type-caption px-3 py-2 text-muted-foreground">
                {debounced
                  ? `No ${includeAll ? '' : `${entityName} `}study matches "${debounced}".`
                  : includeAll
                    ? 'There are no studies in this environment.'
                    : `No study holds ${entityName} records, or declares attributes on it, in this environment.`}
              </p>
            ) : (
              rows.map((study) => {
                const assigned = study.assignedStatusAttributeName !== null;
                // Only ever false under the toggle: assignable, but the
                // workflow's entity does not reach it, so its queues stay
                // empty until the study is loaded or configured for it.
                const unreached = !study.reachesEntity;
                const countTone = unreached
                  ? 'text-warning-700 dark:text-warning'
                  : 'text-muted-foreground';
                const isSelected = selectedSet.has(study.studyId);
                return (
                  <button
                    key={study.studyId}
                    type="button"
                    role="checkbox"
                    aria-checked={isSelected}
                    // Already assigned: the server refuses a second assignment
                    // for the same study (ASSIGNMENT_CONFLICT), so it is shown
                    // as taken rather than hidden or offered.
                    disabled={disabled || assigned}
                    onClick={() => toggle(study)}
                    title={
                      assigned
                        ? `Already assigned, tracking status in ${study.assignedStatusAttributeName}`
                        : unreached
                          ? `This study holds no ${entityName} records and declares no ${entityName} attributes. Assigning it is allowed; its queues stay empty until that changes.`
                          : undefined
                    }
                    className={cn(
                      GRID,
                      'w-full border-b border-border/60 px-3 py-2 text-left last:border-b-0',
                      'hover:bg-accent hover:text-accent-foreground',
                      'disabled:pointer-events-none disabled:opacity-55',
                      isSelected && 'bg-accent text-accent-foreground',
                    )}
                  >
                    {/* Presentational: the row itself carries the checkbox role,
                        so the control must not be a second tab stop. */}
                    <Checkbox checked={isSelected} tabIndex={-1} aria-hidden className="pointer-events-none" />

                    <span className="flex min-w-0 flex-col">
                      <span className="type-label truncate">{studyLabel(study)}</span>
                      <span className="type-caption truncate text-muted-foreground">
                        {study.studyName && study.studyIdentifier ? study.studyIdentifier : null}
                        {assigned ? (
                          <>
                            {study.studyName && study.studyIdentifier ? ' · ' : ''}
                            assigned, status in {study.assignedStatusAttributeName}
                          </>
                        ) : null}
                      </span>
                    </span>

                    {/* Attributes the study declares on the entity: how
                        configured it is for this workflow, which is what
                        decides whether the worklist's columns resolve there.
                        0 on a study the entity does reach is the ordinary
                        has-records-but-nothing-declared case — assignable, so
                        the number is the fact and the colour is the verdict. */}
                    <span className={cn('type-caption text-right tabular-nums', countTone)}>
                      {study.attributeCount}
                    </span>
                  </button>
                );
              })
            )}
          </div>

          {/* The whole set is loaded, so this is a count, not a truncation
              notice — there is nothing left behind to warn about. */}
          {rows.length > 0 ? (
            <p className="type-caption text-muted-foreground">
              {rows.length} {studies.data?.includeAll ? 'studies' : `${entityName} studies`}
              {debounced ? ` matching "${debounced}"` : ''}.
            </p>
          ) : null}
        </>
      )}

      {value.length > 0 ? (
        <div className="type-caption space-y-1">
          {/* The id is the wire value, never shown: the label is what was
              picked. `Study <id>` survives only as the last resort for a
              selection with no row behind it — a typed id when the list could
              not be loaded — where there is nothing else to call it. */}
          <p>
            <span className="font-semibold">{value.length} selected</span>
            <span className="text-muted-foreground">
              {' — '}
              {value
                .map((id) => (known[id] ? studyLabel(known[id]) : `Study ${id}`))
                .join(', ')}
            </span>
          </p>
          {/* The selection survives the toggle, so the warning has to as well:
              turning "show all" back off takes the rows out of the list without
              clearing what they chose. */}
          {unreachedSelected.length > 0 ? (
            <p className="text-warning-700 dark:text-warning">
              {unreachedSelected.length === 1
                ? `${studyLabel(unreachedSelected[0])} holds no ${entityName} records and declares no ${entityName} attributes. The assignment is allowed; its queues stay empty until that changes.`
                : `${unreachedSelected.length} of them hold no ${entityName} records and declare no ${entityName} attributes. The assignments are allowed; their queues stay empty until that changes.`}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
