import { AlertTriangle, ArrowRight, Check, Circle } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

import type { DescribedProblem } from '../problem-copy';
import { readinessHeadline, readinessRows, type ReadinessRow, type StepState } from '../readiness';
import type { DraftDocument } from '../document';
import { stepAnchor, stepBadge, TOTAL_STEPS } from '../steps';
import type { NavTarget } from '../use-section-nav';
import type { WorkflowState } from '../types';

/**
 * "What is this, and what is left?" — the whole of it, on one card.
 *
 * This is what the Overview tab is for. Every row is a step of the authoring
 * job: what it holds, whether anything is wrong with it, and a way straight
 * into it. The problems that used to sit in a banner stack above every tab now
 * sit under the step that owns them, so "2 problems" is never a thing you have
 * to go looking for.
 */

const ANCHOR = 'wf-readiness';
export const READINESS_ANCHOR = ANCHOR;

const ICON: Record<StepState, typeof Check> = {
  ok: Check,
  problem: AlertTriangle,
  empty: Circle,
};

const ICON_CLASS: Record<StepState, string> = {
  ok: 'text-success',
  problem: 'text-warning',
  empty: 'text-muted-foreground/60',
};

const HEADLINE_CLASS = {
  ok: 'border-success/30 bg-success-50 text-success-700 dark:bg-success/10 dark:text-success',
  warn: 'border-warning/40 bg-warning-50 text-warning-700 dark:bg-warning/10 dark:text-warning',
  muted: 'border-border bg-muted/50 text-muted-foreground',
} as const;

export function ReadinessPanel({
  draft,
  workflowState,
  assignmentCount,
  problems,
  dirty,
  onGoTo,
}: {
  draft: DraftDocument;
  workflowState: WorkflowState;
  assignmentCount: number;
  /** Everything that blocks a save or an activation, located and described. */
  problems: DescribedProblem[];
  dirty: boolean;
  onGoTo: (target: NavTarget) => void;
}) {
  const rows = readinessRows(draft, assignmentCount, problems);
  const headline = readinessHeadline(workflowState, rows, dirty);
  const unplaced = problems.filter((p) => !p.location);

  return (
    <section
      id={ANCHOR}
      aria-labelledby={`${ANCHOR}-title`}
      className="mb-5 scroll-mt-4 rounded-xl border border-border bg-card p-5"
    >
      <h2 id={`${ANCHOR}-title`} className="text-base font-semibold text-foreground">
        Readiness
      </h2>
      <p
        className={cn(
          'type-body-sm mt-2 rounded-lg border px-3 py-2 font-medium',
          HEADLINE_CLASS[headline.tone],
        )}
      >
        {headline.text}
      </p>

      <ol className="mt-4 divide-y divide-border border-t border-border">
        {rows.map((row) => (
          <Row key={row.step.id} row={row} onGoTo={onGoTo} />
        ))}
      </ol>

      {/*
        A path no step claims. Rare, and the message still stands on its own —
        dropping it to keep the list tidy would hide a real refusal.
      */}
      {unplaced.length > 0 ? (
        <div className="mt-3 rounded-lg border border-warning/40 bg-warning-50 p-3 dark:bg-warning/10">
          <p className="type-label mb-1 text-warning-700 dark:text-warning">
            Reported against part of the document the studio does not show
          </p>
          <ul className="space-y-1">
            {unplaced.map((p, i) => (
              <li key={`${p.error.path}-${i}`} className="type-caption text-muted-foreground">
                <code className="font-mono">{p.error.path}</code> — {p.message}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function Row({ row, onGoTo }: { row: ReadinessRow; onGoTo: (target: NavTarget) => void }) {
  const Icon = ICON[row.state];
  const open = () =>
    onGoTo({ section: row.step.section, anchor: stepAnchor(row.step.id) });

  return (
    <li className="flex items-start gap-3 py-2.5">
      <Icon className={cn('mt-0.5 size-4 shrink-0', ICON_CLASS[row.state])} aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-sm font-semibold text-foreground">{row.step.title}</span>
          <span className="type-caption text-muted-foreground">
            Step {row.step.n} of {TOTAL_STEPS}
          </span>
        </div>
        <p className="type-caption mt-0.5 text-muted-foreground">{row.summary}</p>

        {row.problems.length > 0 ? (
          <ul className="mt-1.5 space-y-1">
            {row.problems.map((p, i) => (
              <li key={`${p.error.path}-${i}`} className="type-caption text-foreground">
                <button
                  type="button"
                  className="text-left hover:underline"
                  onClick={() =>
                    onGoTo({
                      section: row.step.section,
                      anchor: p.location?.anchor,
                      fallbackAnchor: p.location?.fallbackAnchor,
                    })
                  }
                >
                  {p.subject ? <span className="font-medium">{p.subject} — </span> : null}
                  {p.message}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      <Button
        variant="ghost"
        size="sm"
        className="shrink-0"
        onClick={open}
        aria-label={`Open ${stepBadge(row.step.id)}: ${row.step.title}`}
      >
        Open <ArrowRight className="size-3.5" />
      </Button>
    </li>
  );
}
