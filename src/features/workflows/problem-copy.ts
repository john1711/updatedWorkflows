/**
 * A validation problem in the author's own words.
 *
 * `validateDraft` mirrors the server, so its messages are written against the
 * document: `worklists[0].roles[1] — unknown role 'QC_LEED'`. Two things are
 * missing from that for a reader — *which* worklist, named the way they named
 * it, and a sentence rather than a field assertion.
 *
 * The subject is resolved from the draft, which is the half the author cannot
 * work out for themselves. The message is rewritten only where the validator's
 * wording is machine-ish: anything without a rewrite passes through unchanged,
 * so a rule added later still reads, just without the polish. Mirroring the
 * validator's whole vocabulary here would be a second copy of it to keep in
 * step, which is a worse trade than the occasional terse line.
 */

import { finalName, type DraftDocument } from './document';
import { parsePath, type LocatedProblem } from './problem-locate';

export interface DescribedProblem extends LocatedProblem {
  /** What the problem is about. Null when the step's own title says it. */
  subject: string | null;
  message: string;
}

/** The item's name as the author sees it, or a positional stand-in if it has none. */
function nameAt(
  items: Array<{ name: string; newName?: string }> | undefined,
  index: number,
  fallback: string,
): string {
  const item = items?.[index];
  return (item ? finalName(item) : '') || `${fallback} ${index + 1}`;
}

function subjectOf(path: string, draft: DraftDocument): string | null {
  const [root, ...rest] = parsePath(path);
  if (!root) return null;

  switch (root.key) {
    case 'workflowName':
      return 'The workflow name';
    case 'entityName':
      return 'The anchor entity';
    case 'description':
      return 'The description';
    case 'statuses':
      return root.index === null ? null : nameAt(draft.statuses, root.index, 'Status');
    case 'transitions':
      return root.index === null ? null : nameAt(draft.transitions, root.index, 'Transition');
    case 'worklists': {
      if (root.index === null) return null;
      const worklist = draft.worklists[root.index];
      const base = nameAt(draft.worklists, root.index, 'Worklist');
      const [sub] = rest;
      if (!sub) return base;
      if (sub.key === 'fields' && sub.index !== null) {
        const field = worklist?.fields[sub.index];
        return `${base} · column ${field?.fieldName || sub.index + 1}`;
      }
      if (sub.key === 'filters' && sub.index !== null) {
        const filter = worklist?.filters?.[sub.index];
        return filter ? `${base} · row filter on ${filter.fieldName}` : `${base} · row filter ${sub.index + 1}`;
      }
      if (sub.key === 'roles') return `${base} · roles`;
      if (sub.key === 'statuses') return `${base} · statuses`;
      if (sub.key === 'statusAttributeName') return `${base} · status attribute`;
      return base;
    }
    // `assignments` and the bare list paths are already named by their step.
    default:
      return null;
  }
}

/** Matched in order; the first hit wins and the rest are never tried. */
const REWRITES: Array<[RegExp, (m: RegExpExecArray) => string]> = [
  [/^name is required$/, () => 'It needs a name.'],
  [/^workflowName is required$/, () => 'The workflow needs a name.'],
  [/^entityName \(anchor entity\) is required$/, () => 'No entity is chosen.'],
  [/^entity '(.+)' is not supported$/, (m) => `"${m[1]}" is not an entity this environment offers.`],
  [
    /^exactly one status must be initial \(found (\d+)\)$/,
    (m) =>
      m[1] === '0'
        ? 'No status is marked as the one records start in.'
        : `${m[1]} statuses are marked as the start. Exactly one can be.`,
  ],
  [/^duplicate status(?: name)? '(.+)'$/, (m) => `Another status is already called "${m[1]}".`],
  [/^duplicate transition(?: name)? '(.+)'$/, (m) => `Another transition is already called "${m[1]}".`],
  [/^duplicate worklist(?: name)? '(.+)'$/, (m) => `Another worklist is already called "${m[1]}".`],
  [/^unknown status '(.*)'$/, (m) => (m[1] ? `There is no status called "${m[1]}".` : 'No status is chosen.')],
  [/^unknown role '(.+)'$/, (m) => `No role called "${m[1]}" exists.`],
  [/^duplicate role '(.+)'$/, (m) => `"${m[1]}" is listed twice.`],
  [/^role name must be a non-empty string$/, () => 'One of the roles is blank.'],
  [/^fromStatus and toStatus must differ$/, () => 'It starts and ends at the same status.'],
  [/^at least one status is required$/, () => 'The workflow has no statuses, so there is nothing to activate.'],
  [
    /^at least one study assignment is required$/,
    () => 'No study is assigned, so the workflow has no records to run on.',
  ],
  [/^worklist '.+' needs at least one status$/, () => 'It names no statuses, so its queue would always be empty.'],
  [/^worklist '.+' needs at least one role$/, () => 'No role can open it.'],
  [/^'(.+)' is not an allowed column of '(.+)'$/, (m) => `"${m[1]}" is not a column of ${m[2]}.`],
  [/^fieldName is required$/, () => 'No field is chosen.'],
  [
    /^attribute '(.+)' is not defined in assigned stud(?:y|ies) (.+)$/,
    (m) => `"${m[1]}" is not defined in ${m[2]}, so the worklists could not apply there. Define it for the study, or remove it.`,
  ],
  [/^duplicate field '(.+)'$/, (m) => `"${m[1]}" is already a column of this worklist.`],
  [
    /^this worklist works with status attribute '(.+)', so it cannot read the status attribute '(.+)'$/,
    (m) => `This worklist works with "${m[1]}", so "${m[2]}" — another status attribute — cannot be used here.`,
  ],
  [
    /^'(.+)' is the status attribute of some studies only \(not (.+)\); pick it as this worklist's status attribute$/,
    (m) => `"${m[1]}" is not the status attribute of every study (${m[2]}). Pick "${m[1]}" as this worklist's status attribute on its Studies tab.`,
  ],
  [
    /^a literal predicate needs a value to compare against$/,
    () => 'It compares against a fixed value, but no value is set.',
  ],
];

export function plainMessage(message: string): string {
  for (const [pattern, rewrite] of REWRITES) {
    const match = pattern.exec(message);
    if (match) return rewrite(match);
  }
  return message;
}

export function describeProblem(problem: LocatedProblem, draft: DraftDocument): DescribedProblem {
  return {
    ...problem,
    subject: subjectOf(problem.error.path, draft),
    message: plainMessage(problem.error.message),
  };
}

export const describeProblems = (
  problems: LocatedProblem[],
  draft: DraftDocument,
): DescribedProblem[] => problems.map((p) => describeProblem(p, draft));
