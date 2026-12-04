import * as React from 'react';
import { Plus } from 'lucide-react';

import { SearchInput } from '@/components/ui/search-input';
import { cn } from '@/lib/utils';

import type { AvailableField } from '../types';
import { FieldSourceIcon } from './worklist-field-source-icon';

/**
 * How many candidates are drawn at once. The attribute universe is every name
 * any study declares on the entity — on a real instance over a hundred for
 * one entity — and past a point nobody scrolls; they type.
 */
const SHOWN_LIMIT = 200;

/**
 * Search, then click a result to add it. Shared by the field table and the
 * row-filter table: same act, same field universe.
 */
export function FieldPicker({
  fields,
  query,
  onQueryChange,
  onPick,
  placeholder,
  empty,
  loading,
  actionLabel,
  shownAsStatus,
  disabledReason,
}: {
  fields: AvailableField[];
  query: string;
  onQueryChange: (q: string) => void;
  onPick: (field: AvailableField) => void;
  placeholder: string;
  empty: React.ReactNode;
  loading?: boolean;
  actionLabel: string;
  /** Attribute names the queue already shows as its status column. */
  shownAsStatus?: Set<string>;
  /** Why a candidate cannot be picked here, or null when it can. Shown, not hidden. */
  disabledReason?: (candidate: AvailableField) => string | null;
}) {
  /*
   * The two kinds of field are looked for separately — "what does the entity
   * give me" and "what has this study declared" are different questions — and
   * on a real entity the attributes bury the handful of columns. Narrowing by
   * source is a client-side cut of a list already in hand, unlike the search
   * box, so it stays instant.
   */
  const [source, setSource] = React.useState<'all' | AvailableField['fieldSource']>('all');
  const counts = {
    all: fields.length,
    ENTITY_COLUMN: fields.filter((f) => f.fieldSource === 'ENTITY_COLUMN').length,
    ENTITY_ATTRIBUTE: fields.filter((f) => f.fieldSource === 'ENTITY_ATTRIBUTE').length,
  };
  const shown = source === 'all' ? fields : fields.filter((f) => f.fieldSource === source);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput
          value={query}
          onValueChange={onQueryChange}
          placeholder={placeholder}
          containerClassName="max-w-md flex-1"
        />
        {/* Hidden when there is nothing to choose between: a filter offering
            one answer is furniture. */}
        {counts.ENTITY_COLUMN > 0 && counts.ENTITY_ATTRIBUTE > 0 ? (
          <div role="group" aria-label="Filter fields by source" className="flex items-center rounded-lg border border-border p-0.5">
            {/* Icon-only but not nameless: an icon the eye reads instantly is
                still nothing to a screen reader or a hover, so each carries
                its own label rather than leaning on the glyph. */}
            {([
              ['all', 'All', null, 'All fields'],
              ['ENTITY_COLUMN', '', 'ENTITY_COLUMN', 'Columns only'],
              ['ENTITY_ATTRIBUTE', '', 'ENTITY_ATTRIBUTE', 'Attributes only'],
            ] as const).map(([key, label, iconSource, name]) => (
              <button
                key={key}
                type="button"
                onClick={() => setSource(key)}
                aria-pressed={source === key}
                aria-label={name}
                title={name}
                className={cn(
                  'type-caption inline-flex items-center gap-1 rounded-[min(var(--radius-md),8px)] px-2 py-1 transition-colors',
                  source === key
                    ? 'bg-accent text-accent-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {iconSource ? <FieldSourceIcon fieldSource={iconSource} /> : null}
                {label}
                <span className="tabular-nums opacity-70">{counts[key]}</span>
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {loading ? (
        <p className="type-caption text-muted-foreground">Loading fields…</p>
      ) : fields.length === 0 ? (
        <p className="type-caption text-muted-foreground">{empty}</p>
      ) : shown.length === 0 ? (
        // The list is not empty, the cut is: say which one, not "no match".
        <p className="type-caption text-muted-foreground">
          No {source === 'ENTITY_COLUMN' ? 'column' : 'attribute'} matches
          {query ? ` "${query}"` : ' yet'}.{' '}
          <button type="button" onClick={() => setSource('all')} className="underline hover:text-foreground">
            Show all {counts.all}
          </button>
        </p>
      ) : (
        <div className="table-scroll max-h-52 divide-y divide-border overflow-y-auto rounded-lg border border-border">
          {shown.slice(0, SHOWN_LIMIT).map((candidate) => {
            const isAttr = candidate.fieldSource === 'ENTITY_ATTRIBUTE';
            const partial =
              isAttr && candidate.totalStudies > 0 && candidate.availableInStudies < candidate.totalStudies;
            // Still addable — the author may want it twice — but worth saying.
            const isOwnStatus = isAttr && !!shownAsStatus?.has(candidate.fieldName);
            // Another status attribute than the worklist's own: shown, so the
            // author sees why it is not on offer, but not pickable.
            const disabled = disabledReason?.(candidate) ?? null;
            return (
              <button
                key={`${candidate.fieldSource}-${candidate.fieldName}`}
                type="button"
                onClick={() => { if (!disabled) onPick(candidate); }}
                disabled={!!disabled}
                aria-disabled={!!disabled}
                title={
                  disabled
                    ?? (isOwnStatus
                      ? `${candidate.fieldName} is already the queue's status column for its study`
                      : `Add ${candidate.fieldName} ${actionLabel}`)
                }
                className={cn(
                  'group/candidate flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left transition-colors',
                  disabled ? 'cursor-not-allowed opacity-60' : 'hover:bg-accent hover:text-accent-foreground',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Plus className={cn(
                    'h-3 w-3 shrink-0 text-muted-foreground transition-colors group-hover/candidate:text-accent-foreground',
                    disabled && 'invisible',
                  )} />
                  <code className="truncate font-mono text-xs">{candidate.fieldName}</code>
                  {candidate.displayName ? (
                    <span className="type-caption truncate text-muted-foreground">{candidate.displayName}</span>
                  ) : null}
                </span>
                <span className="flex shrink-0 items-center gap-1.5">
                  {disabled ? (
                    <span className="type-caption text-muted-foreground">another worklist's status attribute</span>
                  ) : isOwnStatus ? (
                    <span className="type-caption text-muted-foreground">status attribute</span>
                  ) : null}
                  {candidate.dataType ? (
                    <span className="type-caption text-muted-foreground">{candidate.dataType}</span>
                  ) : null}
                  {isAttr && candidate.totalStudies > 0 ? (
                    <span
                      className={cn(
                        'type-caption tabular-nums',
                        partial ? 'text-warning-700 dark:text-warning' : 'text-muted-foreground',
                      )}
                    >
                      {candidate.availableInStudies}/{candidate.totalStudies} studies
                    </span>
                  ) : null}
                  <FieldSourceIcon fieldSource={candidate.fieldSource} />
                </span>
              </button>
            );
          })}
          {shown.length > SHOWN_LIMIT ? (
            <p className="type-caption px-3 py-2 text-muted-foreground">
              Showing the first {SHOWN_LIMIT} of {shown.length}. Type to narrow the list.
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}
