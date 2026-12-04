import type { Assignment, DocWorklist, StatusAttributeUsage } from '../types';

/**
 * What to call a study on screen. The id is the wire value and is never shown
 * on its own; it is the last resort for a study carrying neither a name nor an
 * identifier, where there is nothing else to say. The same rule as the study
 * picker's, so a study reads the same in both places.
 */
export const studyLabel = (study: { studyName: string | null; studyIdentifier: string | null; studyId: number }): string =>
  study.studyName || study.studyIdentifier || `Study ${study.studyId}`;

/* ------------------------------------------------------------------ */
/* What a study must define                                           */
/* ------------------------------------------------------------------ */

/** An attribute the worklists read, and which of them read it. */
export interface RequiredAttribute {
  attributeName: string;
  worklists: string[];
}

/**
 * Every ENTITY_ATTRIBUTE the worklists read, as a field or in a SYSTEM
 * worklist's row filter. A study must define all of them to be assigned
 * (`ATTRIBUTES_MISSING`), so this is taken from the saved document — the one
 * the server checks — not the draft.
 */
export function requiredAttributes(worklists: Array<Pick<DocWorklist, 'name' | 'worklistType' | 'fields' | 'filters'>>): RequiredAttribute[] {
  const byName = new Map<string, Set<string>>();
  const use = (attributeName: string, worklist: string) =>
    byName.set(attributeName, (byName.get(attributeName) ?? new Set()).add(worklist));
  for (const wl of worklists) {
    for (const f of wl.fields) if (f.fieldSource === 'ENTITY_ATTRIBUTE') use(f.fieldName, wl.name);
    if (wl.worklistType !== 'SYSTEM') continue;
    for (const f of wl.filters ?? []) if (f.fieldSource === 'ENTITY_ATTRIBUTE') use(f.fieldName, wl.name);
  }
  return [...byName.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([attributeName, names]) => ({ attributeName, worklists: [...names].sort() }));
}

/* ------------------------------------------------------------------ */
/* Sorting                                                            */
/* ------------------------------------------------------------------ */

export type SortKey = 'study' | 'attribute' | 'records' | 'created';

export function compareAssignments(by: SortKey, a: Assignment, b: Assignment): number {
  switch (by) {
    case 'records':
      // Sorts by the number the column shows, not by the stored-status half.
      return ((a.recordCount ?? 0) + (a.autoEnteredCount ?? 0))
        - ((b.recordCount ?? 0) + (b.autoEnteredCount ?? 0));
    case 'attribute':
      return a.statusAttributeName.localeCompare(b.statusAttributeName);
    case 'created':
      return (a.dateCreated ?? '').localeCompare(b.dateCreated ?? '');
    case 'study':
    default:
      // Sorted on the label the row actually shows, so the order matches what
      // the eye reads down the column; the id only breaks ties.
      return studyLabel(a).localeCompare(studyLabel(b)) || a.studyId - b.studyId;
  }
}

/* ------------------------------------------------------------------ */
/* Which attributes can hold a status                                 */
/* ------------------------------------------------------------------ */

/**
 * Whether an attribute may become a status attribute: one that is new, empty,
 * or already tracks a workflow status. An attribute holding data is refused by
 * the API (ATTRIBUTE_HOLDS_DATA) — the status guard matches on entity and
 * attribute name, so taking it would lock its values in every study.
 */
export const canHoldStatus = (c: { usage?: StatusAttributeUsage }): boolean => c.usage !== 'DATA';

/**
 * Status attributes first (reusing one costs nothing), then the empty ones,
 * each alphabetical. Data attributes are left out.
 */
export function statusAttributeOptions<T extends { attributeName: string; usage?: StatusAttributeUsage }>(candidates: T[]): T[] {
  const rank = (c: T) => (c.usage === 'STATUS' ? 0 : 1);
  return candidates
    .filter(canHoldStatus)
    .sort((a, b) => rank(a) - rank(b) || a.attributeName.localeCompare(b.attributeName));
}

/**
 * The attributes that cannot hold a status, alphabetical. Listed after the
 * options, disabled, so the author sees why a familiar name is not a choice
 * instead of wondering where it went.
 */
export function dataAttributes<T extends { attributeName: string; usage?: StatusAttributeUsage }>(candidates: T[]): T[] {
  return candidates
    .filter((c) => !canHoldStatus(c))
    .sort((a, b) => a.attributeName.localeCompare(b.attributeName));
}
