/**
 * The authoring job, written down once.
 *
 * Three things used to number the same work three different ways: the section
 * tabs, a "Step 1 of 2" badge that restarted inside each tab, and the numbered
 * guide above it that did not agree with either. An author reading "Step 1 of
 * 2" in two different tabs has no way to tell how much of the job is left.
 *
 * So the steps are declared here, numbered across the whole screen, and every
 * surface that numbers, titles, links to or scrolls to a step reads it from
 * this list. Moving a step to another tab is a change to one `section` field.
 */

export type Section = 'overview' | 'configure' | 'routing';

export interface SectionDef {
  id: Section;
  label: string;
  /** What the tab is for, one line, for its tooltip. */
  blurb: string;
}

export const SECTIONS: SectionDef[] = [
  { id: 'overview', label: 'Overview', blurb: 'What this workflow is, and what is left before it can run.' },
  { id: 'configure', label: 'Configure', blurb: 'The states a record can be in, and the moves between them.' },
  { id: 'routing', label: 'Routing', blurb: 'The queues it puts work into, and the studies it runs on.' },
];

export type StepId = 'details' | 'statuses' | 'transitions' | 'studies' | 'worklists';

/**
 * How an edit made in a step reaches the server.
 *
 * `draft` edits accumulate in the local document and go in one signed `PUT`;
 * nothing has happened until Save. `immediate` ones are a resource of their
 * own and are live the moment the author confirms them. The two are
 * indistinguishable on screen today, which is the single most expensive thing
 * about the current layout — a released assignment cannot be taken back with
 * Discard, and nothing says so.
 */
export type CommitMode = 'draft' | 'immediate';

export interface Step {
  id: StepId;
  /** 1-based across the whole screen, not within the tab. */
  n: number;
  section: Section;
  title: string;
  commit: CommitMode;
}

export const STEPS: Step[] = [
  { id: 'details', n: 1, section: 'overview', title: 'Details', commit: 'draft' },
  { id: 'statuses', n: 2, section: 'configure', title: 'Statuses', commit: 'draft' },
  { id: 'transitions', n: 3, section: 'configure', title: 'Transitions', commit: 'draft' },
  // Studies before worklists: a worklist works with one status attribute and
  // covers the studies assigned with it, so the studies (and where each keeps
  // its status) come first and each worklist is made for some of them.
  { id: 'studies', n: 4, section: 'routing', title: 'Assigned studies', commit: 'immediate' },
  { id: 'worklists', n: 5, section: 'routing', title: 'Worklists', commit: 'draft' },
];

export const TOTAL_STEPS = STEPS.length;

const BY_ID = new Map(STEPS.map((s) => [s.id, s]));

/** The step, by id. Ids are a closed set, so a miss is a programming error. */
export function step(id: StepId): Step {
  const found = BY_ID.get(id);
  if (!found) throw new Error(`unknown workflow step '${id}'`);
  return found;
}

export const stepsIn = (section: Section): Step[] => STEPS.filter((s) => s.section === section);

/** The badge over a step's card: "Step 4 of 5". */
export const stepBadge = (id: StepId): string => `Step ${step(id).n} of ${TOTAL_STEPS}`;

/** DOM id of a step's card — the scroll target when a problem names the step. */
export const stepAnchor = (id: StepId): string => `wf-step-${id}`;

/**
 * DOM id of one row inside a step's list, so a problem can point at the status
 * or worklist it is actually about rather than at the card holding fifty of
 * them. Rows that do not render one of these fall back to the step's card.
 */
export const rowAnchor = (id: StepId, index: number): string => `wf-${id}-${index}`;

/**
 * The step a `stepAnchor` or `rowAnchor` id belongs to, or null for any other
 * id. A section that shows one step at a time needs this to put the right step
 * on screen before anything scrolls to the anchor.
 */
/** The row a `rowAnchor` id names within step `id`, or null for any other id. */
export function rowOfAnchor(id: StepId, anchor: string | undefined): number | null {
  const prefix = `wf-${id}-`;
  if (!anchor?.startsWith(prefix)) return null;
  const index = Number(anchor.slice(prefix.length));
  return Number.isInteger(index) && index >= 0 ? index : null;
}

export function stepOfAnchor(anchor: string | undefined): StepId | null {
  if (!anchor) return null;
  for (const s of STEPS) {
    if (anchor === stepAnchor(s.id) || anchor.startsWith(`wf-${s.id}-`)) return s.id;
  }
  return null;
}
