import * as React from 'react';
import { ArrowRight, ChevronDown, CircleDot, Flag, LogIn, ShieldCheck, TriangleAlert, Users } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

import { draftName, finalName, type DraftDocument } from '../document';

/**
 * The graph the transition list adds up to, drawn as one lane per status.
 *
 * It exists because a workflow is a graph and a list of cards is not: "can a
 * record ever leave QC Failed", "is anything pointing at Archived", "which
 * status is a dead end" are all one glance here and a careful read there.
 *
 * Everything on it is a control. A status node filters the list to the edges
 * that touch it; an edge chip jumps to that transition's card and flashes it.
 * Nothing here edits the document — it is the map, not the form.
 */
export function TransitionFlow({
  draft,
  statusFilter,
  onStatusFilter,
  onFocusTransition,
}: {
  draft: DraftDocument;
  /** Status currently narrowing the list, or null. */
  statusFilter: string | null;
  onStatusFilter: (status: string | null) => void;
  onFocusTransition: (uid: string) => void;
}) {
  const entryTransitions = draft.transitions.filter((t) => t.fromStatus === null);

  const lanes = draft.statuses.map((status) => {
    const name = finalName(status);
    return {
      status,
      name,
      outgoing: draft.transitions.filter((t) => t.fromStatus === name),
      incoming: draft.transitions.filter((t) => t.toStatus === name),
    };
  });

  const [open, setOpen] = React.useState(readFlowOpen);
  const toggle = () => {
    writeFlowOpen(!open);
    setOpen(!open);
  };

  /*
   * What the map would warn about, counted, so closing it hides the drawing but
   * not the news. These are the same conditions the nodes flag below.
   */
  const deadEnds = lanes.filter((l) => l.outgoing.length === 0 && !l.status.isFinal).length;
  const unreachable = lanes.filter((l) => l.incoming.length === 0 && !l.status.isInitial).length;
  const warnings = [
    entryTransitions.length === 0 ? 'no way in' : null,
    deadEnds > 0 ? `${deadEnds} dead end${deadEnds === 1 ? '' : 's'}` : null,
    unreachable > 0 ? `${unreachable} unreachable` : null,
  ].filter((w): w is string => w !== null);

  return (
    <div className={cn('rounded-xl border border-border bg-card', open ? 'space-y-2 p-4' : 'px-4 py-2')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {/* Closed by default: it is a map of the list below, useful when you
              want it and a screenful of lanes when you do not. The choice is
              kept per browser. */}
          <button
            type="button"
            onClick={toggle}
            aria-expanded={open}
            className="type-overline -ml-1 flex items-center gap-1 rounded-md px-1 py-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <ChevronDown className={cn('h-3.5 w-3.5 transition-transform duration-200', !open && '-rotate-90')} />
            {open ? 'Hide flow' : 'Show flow'}
          </button>
          {warnings.length > 0 ? (
            <span className="type-caption inline-flex items-center gap-1 text-warning-700 dark:text-warning">
              <TriangleAlert className="h-3 w-3 shrink-0" />
              {warnings.join(' · ')}
            </span>
          ) : null}
        </div>
        {statusFilter ? (
          <button
            type="button"
            onClick={() => onStatusFilter(null)}
            className="type-caption rounded-full border border-primary/40 bg-accent px-2 py-0.5 text-accent-foreground hover:bg-accent/70"
          >
            showing {statusFilter} ×
          </button>
        ) : open ? (
          <p className="type-caption text-muted-foreground">
            Click a status to filter the list, or an arrow to open that transition.
          </p>
        ) : null}
      </div>

      {open ? (
        <div className="table-scroll flex items-stretch gap-3 overflow-x-auto pb-2">
          {entryTransitions.length > 0 ? (
            <FlowNode
              title="entry"
              icon={<LogIn className="h-3.5 w-3.5" />}
              tone="info"
              subtitle={`${entryTransitions.length} way${entryTransitions.length === 1 ? '' : 's'} in`}
              edges={entryTransitions}
              onFocusTransition={onFocusTransition}
            />
          ) : (
            <FlowNode
              title="entry"
              icon={<TriangleAlert className="h-3.5 w-3.5" />}
              tone="warning"
              subtitle="no way in"
              edges={[]}
              onFocusTransition={onFocusTransition}
              hint="Without an entry transition no record can join the workflow."
            />
          )}

          {lanes.map(({ status, name, outgoing, incoming }) => {
            const deadEnd = outgoing.length === 0 && !status.isFinal;
            const unreachable = incoming.length === 0 && !status.isInitial;
            return (
              <FlowNode
                key={status.uid}
                title={name}
                icon={
                  status.isFinal ? (
                    <Flag className="h-3.5 w-3.5" />
                  ) : (
                    <CircleDot className="h-3.5 w-3.5" />
                  )
                }
                tone={status.isInitial ? 'info' : status.isFinal ? 'success' : 'default'}
                subtitle={`${incoming.length} in · ${outgoing.length} out`}
                marker={status.isInitial ? 'initial' : status.isFinal ? 'final' : undefined}
                selected={statusFilter === name}
                onSelect={() => onStatusFilter(statusFilter === name ? null : name)}
                edges={outgoing}
                onFocusTransition={onFocusTransition}
                hint={
                  deadEnd
                    ? 'Nothing leaves this status and it is not marked final.'
                    : unreachable
                      ? 'No transition points at this status.'
                      : undefined
                }
              />
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

const FLOW_OPEN_KEY = 'workflows.transitionFlow.open';

/** Storage can be missing or throw (private windows, blocked site data); closed is the fallback. */
function readFlowOpen(): boolean {
  try {
    return window.localStorage.getItem(FLOW_OPEN_KEY) === 'true';
  } catch {
    return false;
  }
}

function writeFlowOpen(open: boolean): void {
  try {
    window.localStorage.setItem(FLOW_OPEN_KEY, String(open));
  } catch {
    /* best effort: the map still toggles, it just is not remembered */
  }
}

const TONE = {
  default: 'border-border',
  info: 'border-info/40 bg-info/5',
  success: 'border-success/40 bg-success/5',
  warning: 'border-warning/40 bg-warning/5',
} as const;

function FlowNode({
  title,
  icon,
  tone,
  subtitle,
  marker,
  selected,
  onSelect,
  edges,
  onFocusTransition,
  hint,
}: {
  title: string;
  icon: React.ReactNode;
  tone: keyof typeof TONE;
  subtitle: string;
  marker?: string;
  selected?: boolean;
  onSelect?: () => void;
  edges: DraftDocument['transitions'];
  onFocusTransition: (uid: string) => void;
  hint?: string;
}) {
  const Node = onSelect ? 'button' : 'div';
  return (
    <div className="flex w-52 shrink-0 flex-col gap-1.5">
      <Node
        {...(onSelect ? { type: 'button' as const, onClick: onSelect, 'aria-pressed': !!selected } : {})}
        title={hint}
        className={cn(
          'flex w-full items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition-all',
          TONE[tone],
          onSelect && 'hover:border-primary/50 hover:shadow-1',
          selected && 'border-primary bg-accent text-accent-foreground shadow-1',
        )}
      >
        <span className="shrink-0 text-muted-foreground">{icon}</span>
        <span className="min-w-0 flex-1">
          <span className="type-label block truncate">{title}</span>
          <span className="type-caption block text-muted-foreground">{subtitle}</span>
        </span>
        {marker ? (
          <Badge variant={marker === 'initial' ? 'info' : 'success'} className="shrink-0 text-[10px]">
            {marker}
          </Badge>
        ) : null}
      </Node>

      {hint ? (
        <p className="type-caption flex items-start gap-1 text-warning-700 dark:text-warning">
          <TriangleAlert className="mt-px h-3 w-3 shrink-0" />
          <span className="min-w-0">{hint}</span>
        </p>
      ) : null}

      {edges.map((edge) => (
        <button
          key={edge.uid}
          type="button"
          onClick={() => onFocusTransition(edge.uid)}
          title={`Edit ${draftName(edge)}`}
          className={cn(
            'group/edge flex w-full items-center gap-1.5 rounded-md border border-dashed border-border px-2 py-1 text-left',
            'transition-colors hover:border-primary/50 hover:bg-accent/50',
          )}
        >
          <ArrowRight className="h-3 w-3 shrink-0 text-muted-foreground transition-transform duration-200 group-hover/edge:translate-x-0.5 group-hover/edge:text-primary" />
          <span className="type-caption min-w-0 flex-1 truncate">
            {edge.toStatus || <span className="text-destructive">no target</span>}
          </span>
          {edge.requiresApproval ? (
            <ShieldCheck className="h-3 w-3 shrink-0 text-warning" />
          ) : null}
          {edge.roles.length === 0 ? (
            <Users className="h-3 w-3 shrink-0 text-warning" />
          ) : null}
        </button>
      ))}
    </div>
  );
}
