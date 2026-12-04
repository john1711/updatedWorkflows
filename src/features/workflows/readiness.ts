/**
 * What is left before this workflow can run, step by step.
 *
 * The screen used to answer that with a stack of banners: a list of document
 * paths that said what was wrong but not where, and a second list that only
 * appeared once the first was empty. Neither said anything about the steps
 * that were simply not started — an author with no statuses and no studies saw
 * one line about assignments and nothing else.
 *
 * So readiness is computed per step instead: every step reports what it holds,
 * whether anything is wrong with it, and the problems that belong to it. Kept
 * out of the component so it can be tested as a table of facts.
 */

import { finalName, initialStatus, type DraftDocument } from './document';
import type { DescribedProblem } from './problem-copy';
import { STEPS, type Step } from './steps';
import type { WorkflowState } from './types';

/**
 * `ok` — settled. `problem` — something in it is wrong. `empty` — nothing has
 * been put here yet, which is not an error but is the reason the workflow
 * cannot run.
 */
export type StepState = 'ok' | 'problem' | 'empty';

export interface ReadinessRow {
  step: Step;
  state: StepState;
  /** What the step currently holds, in one line. */
  summary: string;
  /** The problems located to this step, already described. */
  problems: DescribedProblem[];
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function summarise(step: Step, draft: DraftDocument, assignmentCount: number): { summary: string; empty: boolean } {
  switch (step.id) {
    case 'details': {
      const entity = draft.entityName.trim();
      return {
        summary: entity ? `Anchored to ${entity}` : 'No entity chosen',
        empty: !entity || !draft.workflowName.trim(),
      };
    }
    case 'statuses': {
      const n = draft.statuses.length;
      if (n === 0) return { summary: 'None yet', empty: true };
      const initial = initialStatus(draft);
      return {
        summary: initial
          ? `${plural(n, 'status', 'statuses')}, starting at ${finalName(initial)}`
          : `${plural(n, 'status', 'statuses')}, no start marked`,
        empty: false,
      };
    }
    case 'transitions': {
      const n = draft.transitions.length;
      if (n === 0) return { summary: 'None yet — nothing could move a record', empty: true };
      const entries = draft.transitions.filter((t) => t.fromStatus === null).length;
      return {
        summary: entries > 0 ? `${plural(n, 'move')}, ${entries} of them entry` : plural(n, 'move'),
        empty: false,
      };
    }
    case 'studies':
      return {
        // The one step that is live the moment it is confirmed; Discard cannot
        // take an assignment back, so the row says so every time it is read.
        summary:
          assignmentCount === 0
            ? 'None yet · changes here apply immediately'
            : `${plural(assignmentCount, 'study', 'studies')} assigned · changes here apply immediately`,
        empty: assignmentCount === 0,
      };
    case 'worklists': {
      const n = draft.worklists.length;
      if (n === 0) return { summary: 'None yet — no queue would show this work', empty: true };
      const roles = new Set(draft.worklists.flatMap((w) => w.roles));
      return { summary: `${plural(n, 'queue')} for ${plural(roles.size, 'role')}`, empty: false };
    }
  }
}

export function readinessRows(
  draft: DraftDocument,
  assignmentCount: number,
  problems: DescribedProblem[],
): ReadinessRow[] {
  return STEPS.map((step) => {
    const mine = problems.filter((p) => p.location?.step.id === step.id);
    const { summary, empty } = summarise(step, draft, assignmentCount);
    return {
      step,
      /*
       * Empty beats problem. A step with nothing in it reports a blocker ("at
       * least one status is required"), but a brand-new workflow is not
       * broken — it is unstarted, and five warning triangles on first open
       * would say otherwise. The blocker is still listed under the row.
       */
      state: empty ? 'empty' : mine.length > 0 ? 'problem' : 'ok',
      summary,
      problems: mine,
    };
  });
}

export interface Headline {
  tone: 'ok' | 'warn' | 'muted';
  text: string;
}

/** The one sentence at the top of the panel, read before anything else. */
export function readinessHeadline(
  workflowState: WorkflowState,
  rows: ReadinessRow[],
  dirty: boolean,
): Headline {
  if (workflowState === 'Retired') {
    return { tone: 'muted', text: 'Retired. The document is read-only and takes no new work.' };
  }

  const unsettled = rows.filter((r) => r.state !== 'ok');
  const problemCount = rows.reduce((n, r) => n + r.problems.length, 0);

  if (workflowState === 'Active') {
    return problemCount > 0
      ? { tone: 'warn', text: `Live, with ${plural(problemCount, 'problem')} in its configuration.` }
      : { tone: 'ok', text: 'Live. Its queues are serving the assigned studies.' };
  }

  // Paused is a state to act on, not a fault: say what it means for the work
  // rather than counting configuration problems at someone.
  if (workflowState === 'Inactive') {
    return problemCount > 0
      ? { tone: 'warn', text: `Paused, with ${plural(problemCount, 'problem')} to fix before it can resume.` }
      : { tone: 'warn', text: 'Paused. Its queues are closed and nothing moves until it resumes.' };
  }

  if (unsettled.length === 0) {
    return dirty
      ? { tone: 'warn', text: 'Everything is settled. Save the draft, then activate.' }
      : { tone: 'ok', text: 'Ready to activate.' };
  }
  return {
    tone: 'warn',
    text: `${plural(unsettled.length, 'step')} still to settle before this can be activated.`,
  };
}
