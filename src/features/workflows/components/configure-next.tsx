import { ArrowRight } from 'lucide-react';

import { Button } from '@/components/ui/button';

import type { DescribedProblem } from '../problem-copy';
import type { ReadinessRow } from '../readiness';
import type { StepId } from '../steps';
import { NextBar } from './next-step-bar';

export type ConfigureNext =
  /** A Configure step with nothing in it yet. */
  | { kind: 'start'; step: 'statuses' | 'transitions' }
  /** A Configure step with something wrong in it: the first problem, to fix. */
  | { kind: 'fix'; step: 'statuses' | 'transitions'; problem: DescribedProblem; more: number }
  /** Configure is settled; Routing still has work in it. */
  | { kind: 'routing' }
  /** Every step is settled. */
  | { kind: 'done' };

/**
 * The one thing to do next on Configure, read off the same readiness rows the
 * Overview lists — so the two can never disagree. Statuses before
 * transitions, then on to Routing: the order the steps are numbered in.
 */
export function configureNext(rows: ReadinessRow[]): ConfigureNext {
  for (const id of ['statuses', 'transitions'] as const) {
    const row = rows.find((r) => r.step.id === id);
    if (!row || row.state === 'ok') continue;
    if (row.state === 'empty') return { kind: 'start', step: id };
    return { kind: 'fix', step: id, problem: row.problems[0], more: row.problems.length - 1 };
  }
  const routingLeft = rows.some((r) => r.step.section === 'routing' && r.state !== 'ok');
  return routingLeft ? { kind: 'routing' } : { kind: 'done' };
}

const START: Record<'statuses' | 'transitions', string> = {
  statuses: 'Start with the statuses: name the states a record can be in, and mark the one records start in.',
  transitions: 'Connect the statuses: add the moves a record can make, and the roles that may make them.',
};

const STEP_TITLE: Record<'statuses' | 'transitions', string> = {
  statuses: 'Statuses',
  transitions: 'Transitions',
};

export function ConfigureNextBar({
  next,
  dirty,
  onOpenStep,
  onFix,
  onGoToRouting,
  onGoToOverview,
}: {
  next: ConfigureNext;
  dirty: boolean;
  /** Shows a Configure step and puts the cursor in it. */
  onOpenStep: (step: StepId) => void;
  onFix: (problem: DescribedProblem) => void;
  onGoToRouting: () => void;
  onGoToOverview: () => void;
}) {
  switch (next.kind) {
    case 'start':
      return (
        <NextBar
          done={false}
          action={
            <Button size="sm" onClick={() => onOpenStep(next.step)}>
              Open {STEP_TITLE[next.step]}
              <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
            </Button>
          }
        >
          {START[next.step]}
        </NextBar>
      );
    case 'fix':
      return (
        <NextBar
          done={false}
          action={
            <Button size="sm" onClick={() => onFix(next.problem)}>
              Fix it
              <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
            </Button>
          }
        >
          In <b className="font-semibold">{STEP_TITLE[next.step]}</b>: {next.problem.message}
          {next.more > 0 ? (
            <span className="text-muted-foreground"> ({next.more} more after this)</span>
          ) : null}
        </NextBar>
      );
    case 'routing':
      return (
        <NextBar
          done={false}
          action={
            <Button size="sm" onClick={onGoToRouting}>
              Go to Routing
              <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
            </Button>
          }
        >
          Statuses and transitions are in place. Now route the work: assign the studies, then give
          them worklists.
        </NextBar>
      );
    case 'done':
      return (
        <NextBar
          done
          action={
            <Button size="sm" variant="outline" onClick={onGoToOverview}>
              Go to Overview
              <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
            </Button>
          }
        >
          {dirty
            ? 'Every step is settled. Save your changes, then activate from Overview.'
            : 'Every step is settled. Activate from Overview when you are ready.'}
        </NextBar>
      );
  }
}
