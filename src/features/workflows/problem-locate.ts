/**
 * Turns a `DraftError.path` into somewhere the author can be sent.
 *
 * `validateDraft` reports in the document's own language — `worklists[0].
 * filters[2].valueLiteral` — which is precise and useless as directions. The
 * problem list used to print the path as code and leave the author to find the
 * control themselves. This maps the path onto a step and, where the path names
 * a row, onto that row's anchor.
 *
 * Only the head of the path is read: the step and the row are all a reader
 * needs to get there, and the rest of the path is already in the message.
 */

import type { DraftError } from './document';
import { rowAnchor, step, stepAnchor, type Section, type Step, type StepId } from './steps';

export interface ProblemLocation {
  step: Step;
  /** Index within the step's list, when the path names a row. */
  index: number | null;
  /** The row's DOM id when the path names one, the step's card otherwise. */
  anchor: string;
  /** The step's card. Always rendered, so it is the fallback when the row is not. */
  fallbackAnchor: string;
}

/** Every root `validateDraft` and `validateForDeploy` can report under. */
const ROOTS: Record<string, StepId> = {
  workflowName: 'details',
  entityName: 'details',
  description: 'details',
  statuses: 'statuses',
  transitions: 'transitions',
  // Not part of the document: `validateForDeploy` reports a missing assignment
  // against the resource that holds them.
  assignments: 'studies',
  worklists: 'worklists',
};

export interface PathSegment {
  key: string;
  /** The subscript, when the segment names a row: `fields[3]` → 3. */
  index: number | null;
}

const SEGMENT = /([A-Za-z_]\w*)(?:\[(\d+)\])?/g;

/**
 * `worklists[0].filters[2].role` → three segments. Navigation only needs the
 * first; naming the thing the problem is about needs the rest, so the split
 * lives here rather than being done twice.
 */
export function parsePath(path: string): PathSegment[] {
  return [...path.trim().matchAll(SEGMENT)].map((m) => ({
    key: m[1],
    index: m[2] === undefined ? null : Number(m[2]),
  }));
}

/** Null for a path no step owns — an unknown root is reported, never guessed at. */
export function locate(path: string): ProblemLocation | null {
  const [root] = parsePath(path);
  if (!root) return null;

  const id = ROOTS[root.key];
  if (!id) return null;

  const fallbackAnchor = stepAnchor(id);
  return {
    step: step(id),
    index: root.index,
    anchor: root.index === null ? fallbackAnchor : rowAnchor(id, root.index),
    fallbackAnchor,
  };
}

export interface LocatedProblem {
  error: DraftError;
  /** Null when nothing on screen owns the path; the message still stands. */
  location: ProblemLocation | null;
}

export const locateAll = (errors: DraftError[]): LocatedProblem[] =>
  errors.map((error) => ({ error, location: locate(error.path) }));

/**
 * How many problems each tab owns, for the dot on its trigger. Problems
 * nothing claims are left out rather than being parked on a tab that cannot
 * fix them.
 */
export function countBySection(located: LocatedProblem[]): Record<Section, number> {
  const counts: Record<Section, number> = { overview: 0, configure: 0, routing: 0 };
  for (const p of located) {
    if (p.location) counts[p.location.step.section] += 1;
  }
  return counts;
}
