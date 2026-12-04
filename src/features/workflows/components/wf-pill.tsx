import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { WorkflowState } from '../types';

/**
 * Inactive is a warning rather than a success or a mute: it is running work
 * that has been stopped on purpose, and the one state a reader may need to act
 * on.
 */
const STATE_VARIANT: Record<WorkflowState, 'secondary' | 'success' | 'warning' | 'outline'> = {
  Draft: 'secondary',
  Active: 'success',
  Inactive: 'warning',
  Retired: 'outline',
};

/**
 * Dot form of the lifecycle badge, for the studio's workflow rail where the
 * name carries the row and a full pill would crowd it. Same colours as
 * `WorkflowStatePill`, mapped onto the v2 lifecycle: an Active workflow is
 * live (green), a Draft is still being authored (gold), a paused one is amber
 * — the same family as Draft but stronger, since it is stopped work rather
 * than unfinished work — and a Retired one is done.
 */
const STATE_DOT: Record<WorkflowState, string> = {
  Draft: 'bg-chart-4',
  Active: 'bg-chart-3',
  Inactive: 'bg-warning',
  Retired: 'bg-muted-foreground/60',
};

export function WfDot({ state, className }: { state: WorkflowState; className?: string }) {
  return (
    <span
      className={cn('size-2 shrink-0 rounded-full', STATE_DOT[state] ?? STATE_DOT.Draft, className)}
      aria-hidden="true"
    />
  );
}

/** Lifecycle badge. Retired reads as muted, not as an error — it is a normal end state. */
export function WorkflowStatePill({ state, className }: { state: WorkflowState; className?: string }) {
  return (
    <Badge
      variant={STATE_VARIANT[state] ?? 'secondary'}
      className={cn(state === 'Retired' && 'text-muted-foreground', className)}
    >
      {state}
    </Badge>
  );
}

/**
 * A status name as it appears in the graph. Initial and final statuses are
 * marked, because exactly one initial status is required and the pair drives
 * which transitions are legal.
 */
export function StatusPill({
  name,
  isInitial,
  isFinal,
  count,
  className,
}: {
  name: string;
  isInitial?: boolean;
  isFinal?: boolean;
  count?: number;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex w-fit items-center gap-1.5 rounded-full border border-border bg-card px-2 py-0.5 text-xs font-medium',
        isInitial && 'border-info/40 bg-info/10 text-info',
        isFinal && 'border-success/40 bg-success/10 text-success',
        className,
      )}
    >
      {name}
      {isInitial ? <span className="type-caption opacity-70">initial</span> : null}
      {isFinal ? <span className="type-caption opacity-70">final</span> : null}
      {count !== undefined && count > 0 ? (
        <span className="rounded-full bg-foreground/10 px-1.5 text-[10px] font-semibold tabular-nums">{count}</span>
      ) : null}
    </span>
  );
}

/** Entity name, shown wherever the anchor entity matters (worklist row grain). */
export function EntityPill({ entityName, className }: { entityName: string; className?: string }) {
  return (
    <Badge variant="outline" className={cn('font-mono text-[11px]', className)}>
      {entityName}
    </Badge>
  );
}
