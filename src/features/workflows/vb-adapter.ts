/**
 * Projects the v2 authoring draft onto the visual builder's graph, and folds
 * the builder's edits back into it.
 *
 * The builder expects rows with surrogate ids; the v2 document is name-keyed
 * (design §2), so:
 *
 *  - a node/edge id is its index in `draft.statuses` / `draft.transitions`;
 *  - names are the draft's *final* names, so an unsaved rename shows on the
 *    canvas and edges keep pointing at the right node;
 *  - the lane is the status's `stage`, or one derived from its flags.
 *
 * Entry transitions (`fromStatus: null`) have no source node, so they are left
 * off the canvas; `entryTransitions` lists them for the caller. Edge ids stay
 * the draft index, so a click still addresses the right row.
 */

import {
  addStatus,
  addTransition,
  finalName,
  removeStatus,
  removeTransition,
  renameStatus,
  renameTransition,
  setInitialStatus,
  setTransitionEdge,
  type DraftDocument,
} from './document';
import type { Status, Transition } from './vb-types';

/** What the builder hands back when a status is added or edited. */
export interface StatusInput {
  name: string;
  stage: string;
  isInitial: boolean;
  isFinal: boolean;
}

/** What the builder hands back when a transition is added or edited. */
interface TransitionInput {
  from: number;
  to: number;
  name: string;
  requiresApproval: boolean;
}

/**
 * The swimlane a status is drawn in: its authored stage, or the lane its flags
 * imply. The fallback keeps a workflow written before stages existed looking
 * unchanged — initial in the first lane, the rest split Active and Final.
 */
const laneOf = (s: { stage: string | null; isInitial: boolean; isFinal: boolean }): string =>
  s.stage?.trim() || (s.isInitial ? '' : s.isFinal ? 'Final' : 'Active');

export function toGraphStatuses(draft: DraftDocument): Status[] {
  return draft.statuses.map((s, index) => ({
    id: index,
    name: finalName(s),
    seq: s.sequenceOrder,
    isInitial: s.isInitial,
    isFinal: s.isFinal,
    stage: laneOf(s),
    authoredStage: s.stage ?? '',
  }));
}

/** Status-to-status edges only; `id` stays the draft index. */
export function toGraphTransitions(draft: DraftDocument): Transition[] {
  const indexOfStatus = new Map(draft.statuses.map((s, i) => [finalName(s), i]));
  const out: Transition[] = [];
  draft.transitions.forEach((t, index) => {
    if (t.fromStatus === null) return;
    const from = indexOfStatus.get(t.fromStatus);
    const to = indexOfStatus.get(t.toStatus);
    // A dangling endpoint is a draft the validator already flags; drawing it
    // is impossible, so it is skipped rather than guessed at.
    if (from === undefined || to === undefined) return;
    out.push({ id: index, from, to, name: finalName(t), requiresApproval: t.requiresApproval });
  });
  return out;
}

/** The entry transitions the canvas cannot draw, with their draft indices. */
export function entryTransitions(draft: DraftDocument): Array<{ index: number; name: string; toStatus: string }> {
  return draft.transitions
    .map((t, index) => ({ index, name: finalName(t), toStatus: t.toStatus, fromStatus: t.fromStatus }))
    .filter((t) => t.fromStatus === null)
    .map(({ index, name, toStatus }) => ({ index, name, toStatus }));
}

/* ------------------------------------------------------------------ */
/* Edits                                                              */
/* ------------------------------------------------------------------ */

/** Appends a status, then applies the name and flags the popover collected. */
export function applyAddStatus(draft: DraftDocument, input: StatusInput): DraftDocument {
  const added = addStatus(draft);
  const index = added.statuses.length - 1;
  return applyStatusFields(renameStatus(added, index, input.name), index, input);
}

export function applyUpdateStatus(draft: DraftDocument, index: number, input: StatusInput): DraftDocument {
  if (!draft.statuses[index]) return draft;
  return applyStatusFields(renameStatus(draft, index, input.name), index, input);
}

/**
 * `isInitial` goes through `setInitialStatus`, which clears the flag elsewhere
 * — the server takes exactly one. Turning it *off* is left to the status list,
 * since doing it here would leave the document with none. An empty stage is
 * stored as null, not "": the field is cleared, not blank-named.
 */
function applyStatusFields(draft: DraftDocument, index: number, input: StatusInput): DraftDocument {
  const stage = input.stage.trim() || null;
  const withFields = {
    ...draft,
    statuses: draft.statuses.map((s, i) => (i === index ? { ...s, stage, isFinal: input.isFinal } : s)),
  };
  return input.isInitial ? setInitialStatus(withFields, index) : withFields;
}

export const applyDeleteStatus = (draft: DraftDocument, index: number): DraftDocument =>
  draft.statuses[index] ? removeStatus(draft, index) : draft;

export function applyAddTransition(draft: DraftDocument, input: TransitionInput): DraftDocument {
  const from = draft.statuses[input.from];
  const to = draft.statuses[input.to];
  if (!from || !to) return draft;
  const added = addTransition(draft);
  const index = added.transitions.length - 1;
  const edged = setTransitionEdge(added, index, {
    fromStatus: finalName(from),
    toStatus: finalName(to),
  });
  // `addTransition` names the edge after its endpoints and keeps following
  // them; the builder's generated "A → B" would freeze that, so it is only
  // applied when the author actually typed something else.
  return edged;
}

export function applyUpdateTransition(
  draft: DraftDocument,
  index: number,
  input: TransitionInput,
): DraftDocument {
  const current = draft.transitions[index];
  if (!current) return draft;
  const named = input.name.trim() && input.name.trim() !== finalName(current)
    ? renameTransition(draft, index, input.name.trim())
    : draft;
  return {
    ...named,
    transitions: named.transitions.map((t, i) =>
      i === index ? { ...t, requiresApproval: input.requiresApproval } : t,
    ),
  };
}

export const applyDeleteTransition = (draft: DraftDocument, index: number): DraftDocument =>
  draft.transitions[index] ? removeTransition(draft, index) : draft;
