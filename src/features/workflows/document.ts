import { deepCopy } from '@/lib/utils.helpers';
import type {
  DocStatus,
  DocTransition,
  DocWorklist,
  DocWorklistField,
  DocWorklistFilter,
  WorkflowDocument,
  WorkflowDocumentPayload,
} from './types';

/**
 * Client-side mirror of the `PUT /workflows/:id` validator (design §6.2).
 *
 * The document is name-keyed: an item's identity is the `name` the server
 * stored, so a rename means "keep `name`, set `newName`" and every reference to
 * it must already use the new name. Always rename via `renameStatus` /
 * `renameTransition` / `renameWorklist` — doing it by hand silently drops rows.
 *
 * Items added in this session have no stored name, so they rename in place and
 * carry `isNew` (stripped before sending).
 */

const FIELD_SOURCES = ['ENTITY_COLUMN', 'ENTITY_ATTRIBUTE'] as const;
const WORKLIST_TYPES = ['SYSTEM', 'CUSTOM'] as const;
const FILTER_TYPES = ['text', 'number', 'date'] as const;
const FILTER_OPERATORS = ['EQ', 'NOT_EQ', 'IN', 'IS_NOT_EMPTY'] as const;
const FILTER_VALUE_SOURCES = ['CURRENT_USER_NAME', 'CURRENT_USER_ID', 'CURRENT_USER_FULLNAME', 'LITERAL'] as const;
const PRESENCE_OPERATOR = 'IS_NOT_EMPTY';
const LITERAL_VALUE_SOURCE = 'LITERAL';

/**
 * Client-only stable React key for a draft row, stripped before sending.
 *
 * Rows cannot be keyed by name: renaming a new item rewrites `name` on every
 * keystroke, so the row remounts and the input loses focus after one letter.
 */
let uidCounter = 0;
const nextUid = () => `d${(uidCounter += 1)}`;

type DraftStatus = DocStatus & { uid: string; isNew?: boolean };
type DraftTransition = DocTransition & {
  uid: string;
  isNew?: boolean;
  /**
   * The name is still derived from the endpoints and follows them when they
   * change. Cleared the moment the author types a name of their own, and never
   * sent — it is an authoring aid, not part of the document.
   */
  autoName?: boolean;
};
export type DraftWorklist = Omit<DocWorklist, 'fields' | 'statusAttributeName'> & {
  uid: string;
  isNew?: boolean;
  fields: DocWorklistField[];
  /** Always resolved in a draft: a document without one reads as null (every study). */
  statusAttributeName: string | null;
};

export interface DraftDocument {
  workflowId: number;
  workflowState: WorkflowDocument['workflowState'];
  version: number;
  workflowName: string;
  /** The anchor entity. Editable only while the workflow has no assignment. */
  entityName: string;
  description: string | null;
  statuses: DraftStatus[];
  transitions: DraftTransition[];
  worklists: DraftWorklist[];
}

const isNonEmpty = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

/** The name an item will have after the save — what every reference must use. */
export const finalName = (item: { name: string; newName?: string }): string =>
  isNonEmpty(item.newName) ? item.newName.trim() : item.name.trim();

/**
 * The raw value for a name input — not `finalName`, which trims (swallowing a
 * typed space) and falls back to `name` (so clearing the box looks broken).
 * Names are normalised on the way to the payload instead.
 */
export const draftName = (item: { name: string; newName?: string }): string =>
  item.newName !== undefined ? item.newName : item.name;

/** True when the item carries a rename that will actually change the name. */
export const isRenamed = (item: { name: string; newName?: string }): boolean =>
  item.newName !== undefined && item.newName.trim() !== item.name.trim();

/** Uniqueness key for a worklist field: `uk (worklist_id, field_source, field_name)`. */
const fieldKey = (f: Pick<DocWorklistField, 'fieldSource' | 'fieldName'>): string =>
  [f.fieldSource, f.fieldName].join('|');

/**
 * Uniqueness key for a narrowing predicate, matching the unique index
 * `(worklist_id, coalesce(role_id,0), field_source, field_name, operator)`:
 * the same field may carry two predicates as long as the role or the operator
 * differs.
 */
export const filterKey = (f: DocWorklistFilter): string =>
  [f.role ?? '', f.fieldSource, f.fieldName, f.operator].join('|');

/** The header a field renders under: `display_name`, falling back to `field_name`. */
export const fieldLabel = (f: Pick<DocWorklistField, 'displayName' | 'fieldName'>): string =>
  f.displayName?.trim() || f.fieldName;

/** Set up but neither rendered nor filterable: allowed (staging), but worth saying. */
export const isInertField = (f: Pick<DocWorklistField, 'isVisible' | 'isFilter'>): boolean =>
  !f.isVisible && !f.isFilter;

/**
 * The filter type the runtime will use, mirroring query 4 of the design: an
 * explicit `filter_type` wins, otherwise it is derived from
 * `attribute_master.data_type`.
 */
export function derivedFilterType(dataType: string | null | undefined): 'text' | 'number' | 'date' {
  const t = (dataType ?? '').toLowerCase();
  if (/int|numeric|number/.test(t)) return 'number';
  if (t.includes('date')) return 'date';
  return 'text';
}

/* ------------------------------------------------------------------ */
/* Draft lifecycle                                                    */
/* ------------------------------------------------------------------ */

/**
 * Where server data becomes the draft model. List fields are defaulted, not
 * trusted: an older server omits them, and with no error boundary one
 * `undefined.length` during render blanks the whole screen.
 */
export function toDraft(doc: WorkflowDocument): DraftDocument {
  return {
    workflowId: doc.workflowId,
    workflowState: doc.workflowState,
    version: doc.version,
    workflowName: doc.workflowName,
    entityName: doc.entityName ?? '',
    description: doc.description,
    statuses: deepCopy(doc.statuses ?? []).map((s) => ({ ...s, stage: s.stage ?? null, uid: nextUid() })),
    transitions: deepCopy(doc.transitions ?? []).map((t) => ({
      ...t,
      roles: t.roles ?? [],
      uid: nextUid(),
    })),
    worklists: deepCopy(doc.worklists ?? []).map((w) => ({
      ...w,
      statuses: w.statuses ?? [],
      roles: w.roles ?? [],
      statusAttributeName: w.statusAttributeName ?? null,
      fields: (w.fields ?? []).map((f) => ({ ...f, isVisible: f.isVisible ?? true })),
      filters: (w.filters ?? []).map((f) => ({
        ...f,
        role: f.role ?? null,
        valueLiteral: f.valueLiteral ?? null,
      })),
      uid: nextUid(),
    })),
  };
}

/**
 * Strips the client-only `uid`/`isNew` markers and normalises names. Trimming
 * happens here rather than while typing, so a space mid-name survives being
 * typed; `newName` is dropped when it ends up matching the stored name.
 */
function clean<
  T extends { name: string; newName?: string; uid?: string; isNew?: boolean; autoName?: boolean },
>(item: T): Omit<T, 'uid' | 'isNew' | 'autoName'> {
  const { uid, isNew, autoName, newName, ...rest } = item;
  const out = { ...rest, name: item.name.trim() } as Omit<T, 'uid' | 'isNew' | 'autoName'>;
  if (isNonEmpty(newName) && newName.trim() !== item.name.trim()) {
    (out as { newName?: string }).newName = newName.trim();
  }
  return out;
}

export function toPayload(draft: DraftDocument, changeReasonDetail: string): WorkflowDocumentPayload {
  return {
    version: draft.version,
    changeReasonDetail,
    workflowName: draft.workflowName.trim(),
    entityName: draft.entityName.trim(),
    description: isNonEmpty(draft.description) ? draft.description : null,
    statuses: draft.statuses.map((s, i) => ({
      ...clean(s),
      stage: isNonEmpty(s.stage) ? s.stage.trim() : null,
      sequenceOrder: i + 1,
    })),
    transitions: draft.transitions.map(clean),
    worklists: draft.worklists.map((w) => ({
      ...clean(w),
      // Always sent, so the save says exactly which studies the worklist covers.
      statusAttributeName: isNonEmpty(w.statusAttributeName) ? w.statusAttributeName.trim() : null,
      // CUSTOM worklists declare their columns in the handler; the server
      // rejects the save outright if any field rows come with them.
      fields:
        w.worklistType === 'CUSTOM'
          ? []
          : w.fields.map((f, i) => ({
              ...f,
              displayName: isNonEmpty(f.displayName) ? f.displayName.trim() : null,
              displayOrder: i + 1,
            })),
      // Same rule for the narrowing predicates: a CUSTOM handler writes its own.
      // A literal is trimmed on the way out rather than while typing, so a
      // space mid-value survives being typed.
      filters:
        w.worklistType === 'CUSTOM'
          ? []
          : (w.filters ?? []).map((f) => ({
              ...f,
              valueLiteral:
                f.valueSource === LITERAL_VALUE_SOURCE && isNonEmpty(f.valueLiteral)
                  ? f.valueLiteral.trim()
                  : null,
            })),
      handlerName: w.worklistType === 'CUSTOM' ? w.handlerName : null,
    })),
  };
}

/**
 * The parts of the document a step owns, named the same way the studio's steps
 * are. Study assignments are deliberately absent: they are their own resource
 * and are never part of a save.
 */
export type DocumentPart = 'details' | 'statuses' | 'transitions' | 'worklists';

/**
 * Which parts the draft changes. One signed `PUT` replaces the whole document
 * either way, so this is not about what is sent — it is so the save bar can
 * say *what* is unsaved rather than only that something is.
 */
export function changedParts(draft: DraftDocument, loaded: WorkflowDocument): DocumentPart[] {
  const a = toPayload(draft, 'x');
  const b = toPayload(toDraft(loaded), 'x');
  const differs = (x: unknown, y: unknown) => JSON.stringify(x) !== JSON.stringify(y);

  const parts: DocumentPart[] = [];
  if (differs([a.workflowName, a.entityName, a.description], [b.workflowName, b.entityName, b.description])) {
    parts.push('details');
  }
  if (differs(a.statuses, b.statuses)) parts.push('statuses');
  if (differs(a.transitions, b.transitions)) parts.push('transitions');
  if (differs(a.worklists, b.worklists)) parts.push('worklists');
  return parts;
}

/** A worklist whose role grant changed, and the roles it ends up holding. */
export interface RoleGrantChange {
  worklist: string;
  roles: string[];
  added: string[];
  removed: string[];
}

/**
 * The role grants this edit changes, worklist by worklist, for the save
 * confirmation. Only changed worklists: naming every grant would bury the one
 * just made. Name-keyed like the payload, so a worklist added in this session
 * reads as all-added.
 */
export function roleGrantChanges(draft: DraftDocument, loaded: WorkflowDocument): RoleGrantChange[] {
  const before = new Map(loaded.worklists.map((w) => [w.name, w.roles]));
  return draft.worklists
    .map((w) => {
      const prior = w.isNew ? [] : before.get(w.name) ?? [];
      const held = new Set(w.roles);
      const was = new Set(prior);
      return {
        worklist: finalName(w),
        roles: w.roles,
        added: w.roles.filter((r) => !was.has(r)),
        removed: prior.filter((r) => !held.has(r)),
      };
    })
    .filter((c) => c.added.length > 0 || c.removed.length > 0);
}

/* ------------------------------------------------------------------ */
/* Renames — reference rewriting lives here, not at the call sites    */
/* ------------------------------------------------------------------ */

/**
 * Applies a rename in place (new items) or via `newName` (stored ones). Stores
 * the raw value: trimming here would swallow a typed space, making multi-word
 * names impossible. `finalName` and `clean` trim on the way out.
 */
function applyRename<T extends { name: string; newName?: string; isNew?: boolean }>(item: T, next: string): T {
  if (item.isNew) return { ...item, name: next, newName: undefined };
  if (next.trim() === item.name.trim()) return { ...item, newName: undefined };
  return { ...item, newName: next };
}

export function renameStatus(draft: DraftDocument, index: number, next: string): DraftDocument {
  const before = finalName(draft.statuses[index]);
  const statuses = draft.statuses.map((s, i) => (i === index ? applyRename(s, next) : s));
  const after = finalName(statuses[index]);
  if (after === before) return { ...draft, statuses };

  // Everything that names a status does so by final name.
  return {
    ...draft,
    statuses,
    transitions: draft.transitions.map((t) => ({
      ...t,
      fromStatus: t.fromStatus === before ? after : t.fromStatus,
      toStatus: t.toStatus === before ? after : t.toStatus,
    })),
    worklists: draft.worklists.map((w) => ({
      ...w,
      statuses: w.statuses.map((s) => (s === before ? after : s)),
    })),
  };
}

/**
 * A typed name is the author's, so it stops following the statuses. Emptying
 * the field hands naming back: the next endpoint change fills it in again,
 * which is also how a name is "reset" without a separate control.
 */
export function renameTransition(draft: DraftDocument, index: number, next: string): DraftDocument {
  return {
    ...draft,
    transitions: draft.transitions.map((t, i) =>
      i === index ? { ...applyRename(t, next), autoName: next.trim() === '' } : t,
    ),
  };
}

export function renameWorklist(draft: DraftDocument, index: number, next: string): DraftDocument {
  return { ...draft, worklists: draft.worklists.map((w, i) => (i === index ? applyRename(w, next) : w)) };
}

/* ------------------------------------------------------------------ */
/* Removals — cascade the references the server would reject          */
/* ------------------------------------------------------------------ */

/**
 * Drops a status and everything that names it. Transitions touching it cannot
 * survive (their endpoints would be unknown), so they go too; worklists just
 * lose it from their queue definition.
 */
export function removeStatus(draft: DraftDocument, index: number): DraftDocument {
  const name = finalName(draft.statuses[index]);
  return {
    ...draft,
    statuses: draft.statuses.filter((_, i) => i !== index),
    transitions: draft.transitions.filter((t) => t.fromStatus !== name && t.toStatus !== name),
    worklists: draft.worklists.map((w) => ({ ...w, statuses: w.statuses.filter((s) => s !== name) })),
  };
}

export const removeTransition = (draft: DraftDocument, index: number): DraftDocument => ({
  ...draft,
  transitions: draft.transitions.filter((_, i) => i !== index),
});

export const removeWorklist = (draft: DraftDocument, index: number): DraftDocument => ({
  ...draft,
  worklists: draft.worklists.filter((_, i) => i !== index),
});

/* ------------------------------------------------------------------ */
/* Additions                                                          */
/* ------------------------------------------------------------------ */

/** "New status", "New status 2", … — never collides with an existing final name. */
function uniqueName(taken: string[], base: string): string {
  const set = new Set(taken);
  if (!set.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base} ${n}`;
    if (!set.has(candidate)) return candidate;
  }
}

export function addStatus(draft: DraftDocument): DraftDocument {
  const name = uniqueName(draft.statuses.map(finalName), 'New status');
  return {
    ...draft,
    statuses: [
      ...draft.statuses,
      {
        name,
        // No stage until the author names one; it is optional by design.
        stage: null,
        sequenceOrder: draft.statuses.length + 1,
        // Exactly one initial status is required, so the first one added is it.
        isInitial: draft.statuses.length === 0,
        isFinal: false,
        uid: nextUid(),
        isNew: true,
      },
    ],
  };
}

/**
 * The name a transition gets from its endpoints: "Selected -> QC Passed", or
 * "Enter QC Passed" for an entry transition, which starts nowhere.
 *
 * Empty when there is no target yet — a half-written edge has no name worth
 * generating, and an empty name is what re-arms the generator.
 */
export function autoTransitionName(fromStatus: string | null, toStatus: string): string {
  const to = toStatus.trim();
  if (!to) return '';
  return fromStatus === null ? `Enter ${to}` : `${fromStatus.trim()} -> ${to}`;
}

/**
 * True when a transition's name is still one this module wrote, and so will
 * keep following its endpoints. The editor labels the field with it.
 */
export function transitionNameFollowsStatuses(transition: DraftTransition): boolean {
  if (transition.autoName !== undefined) return transition.autoName;
  const current = draftName(transition).trim();
  // A name loaded from the server counts as generated only if it still matches
  // its endpoints exactly; anything hand-written is left alone.
  return current === '' || current === autoTransitionName(transition.fromStatus, transition.toStatus);
}

/**
 * Writes the generated name onto a transition and lets it follow the statuses
 * again. Collisions get the usual " 2" suffix, since two transitions cannot
 * share a name. A transition with no target yet is left alone — there is no
 * name to generate.
 */
export function nameTransitionFromStatuses(draft: DraftDocument, index: number): DraftDocument {
  const current = draft.transitions[index];
  if (!current) return draft;
  const generated = autoTransitionName(current.fromStatus, current.toStatus);
  if (!generated) return draft;

  const taken = draft.transitions.filter((_, i) => i !== index).map(finalName);
  const named = applyRename({ ...current, autoName: true }, uniqueName(taken, generated));
  return { ...draft, transitions: draft.transitions.map((t, i) => (i === index ? named : t)) };
}

/**
 * Moves one end of a transition and renames it to match, as long as the name
 * was the generated one.
 */
export function setTransitionEdge(
  draft: DraftDocument,
  index: number,
  patch: { fromStatus?: string | null; toStatus?: string },
): DraftDocument {
  const current = draft.transitions[index];
  if (!current) return draft;

  const follows = transitionNameFollowsStatuses(current);
  const moved: DraftTransition = { ...current, ...patch };
  const withEdge = { ...draft, transitions: draft.transitions.map((t, i) => (i === index ? moved : t)) };

  return follows ? nameTransitionFromStatuses(withEdge, index) : withEdge;
}

export function addTransition(draft: DraftDocument): DraftDocument {
  const statuses = draft.statuses.map(finalName);
  const fromStatus = statuses[0] ?? null;
  const toStatus = statuses[1] ?? statuses[0] ?? '';
  const generated = autoTransitionName(fromStatus, toStatus);
  return {
    ...draft,
    transitions: [
      ...draft.transitions,
      {
        name: uniqueName(draft.transitions.map(finalName), generated || 'New transition'),
        fromStatus,
        toStatus,
        requiresApproval: false,
        roles: [],
        uid: nextUid(),
        isNew: true,
        // Picking the statuses is the next thing the author does; the name
        // should follow that rather than make them fix it afterwards.
        autoName: true,
      },
    ],
  };
}

/** The initial status, which is where a record that holds none is taken to be. */
export function initialStatus(draft: DraftDocument): DraftStatus | null {
  return draft.statuses.find((s) => s.isInitial) ?? null;
}

/**
 * The entry transitions, and whether one lands on the initial status.
 *
 * Not a validity rule — auto-entry gets records in without one, so the save
 * prompt asks rather than refuses. It catches the document contradicting
 * itself: an entry aimed elsewhere claims records start in two places.
 */
export function entryTransitionState(draft: DraftDocument): {
  initial: DraftStatus | null;
  entries: DraftTransition[];
  hasEntryToInitial: boolean;
} {
  const initial = initialStatus(draft);
  const entries = draft.transitions.filter((t) => t.fromStatus === null);
  return {
    initial,
    entries,
    hasEntryToInitial:
      initial !== null && entries.some((t) => t.toStatus === finalName(initial)),
  };
}

/**
 * Appends the entry transition into the initial status, named "Enter
 * <Initial>" and following that name on a later rename. No roles — who may run
 * it is the author's call, and records enter without it either way.
 */
export function addEntryTransition(draft: DraftDocument): DraftDocument {
  const initial = initialStatus(draft);
  if (!initial) return draft;
  const toStatus = finalName(initial);
  const generated = autoTransitionName(null, toStatus);
  return {
    ...draft,
    transitions: [
      ...draft.transitions,
      {
        name: uniqueName(draft.transitions.map(finalName), generated || 'Enter workflow'),
        fromStatus: null,
        toStatus,
        requiresApproval: false,
        roles: [],
        uid: nextUid(),
        isNew: true,
        autoName: true,
      },
    ],
  };
}

/**
 * Copies a transition, inserted after the original. Carries everything but the
 * name (which must be unique): near-identical edges differing in one endpoint
 * are the common case when authoring a graph.
 */
export function duplicateTransition(draft: DraftDocument, index: number): DraftDocument {
  const source = draft.transitions[index];
  if (!source) return draft;
  const copy: DraftTransition = {
    ...source,
    // A copy is a new edge, never a rename of the one it came from.
    name: uniqueName(draft.transitions.map(finalName), `${finalName(source)} copy`),
    newName: undefined,
    roles: [...source.roles],
    uid: nextUid(),
    isNew: true,
    // A duplicate exists to be repointed, and "… copy" is nobody's final
    // answer: the first endpoint change replaces it with the generated name.
    autoName: true,
  };
  const transitions = [...draft.transitions];
  transitions.splice(index + 1, 0, copy);
  return { ...draft, transitions };
}

/**
 * A new worklist, made for the assigned studies keeping their status in
 * `statusAttributeName` (null: every assigned study).
 */
export function addWorklist(draft: DraftDocument, statusAttributeName: string | null = null): DraftDocument {
  const name = uniqueName(draft.worklists.map(finalName), 'New worklist');
  return {
    ...draft,
    worklists: [
      ...draft.worklists,
      {
        name,
        worklistType: 'SYSTEM',
        handlerName: null,
        isActive: true,
        statusAttributeName,
        statuses: [],
        roles: [],
        fields: [],
        filters: [],
        uid: nextUid(),
        isNew: true,
      },
    ],
  };
}

/* ------------------------------------------------------------------ */
/* One status attribute per worklist                                  */
/* ------------------------------------------------------------------ */

/** An assigned study as the status-attribute rules see it. */
export interface ScopeStudy {
  studyId: number;
  label: string;
  /** Where this study keeps its status for this workflow. */
  statusAttributeName: string;
}

/**
 * Whether a worklist covers the studies keeping their status in `attribute`:
 * it names that one, or none (and so covers every study). The one rule every
 * "which queues show this study" question asks.
 */
export const worklistCovers = (
  worklist: { statusAttributeName?: string | null },
  attribute: string | null | undefined,
): boolean => !worklist.statusAttributeName || worklist.statusAttributeName === attribute;

/**
 * The assigned studies a worklist covers: those keeping their status in the
 * worklist's status attribute, or all of them when it names none. Mirrors the
 * server's `assignmentsInScope`.
 */
export function coveredStudies<T extends { studyId: number; statusAttributeName?: string }>(
  worklist: { statusAttributeName?: string | null },
  assigned: T[],
): T[] {
  if (!worklist.statusAttributeName) return assigned;
  return assigned.filter((s) => s.statusAttributeName === worklist.statusAttributeName);
}

export function setWorklistStatusAttribute(draft: DraftDocument, index: number, name: string | null): DraftDocument {
  return {
    ...draft,
    worklists: draft.worklists.map((w, i) => (i === index ? { ...w, statusAttributeName: name || null } : w)),
  };
}

/** Every status attribute in play: the assignments' and the worklists' own, sorted. */
export function statusAttributesInUse(
  worklists: Array<{ statusAttributeName?: string | null }>,
  assigned: Array<{ statusAttributeName: string }>,
): string[] {
  return [...new Set([
    ...assigned.map((s) => s.statusAttributeName),
    ...worklists.map((w) => w.statusAttributeName).filter((n): n is string => !!n),
  ])].sort();
}

/** The status attributes the assigned studies keep their status in, sorted. */
export function assignedStatusAttributes(assigned: Array<{ statusAttributeName: string }>): string[] {
  return [...new Set(assigned.map((s) => s.statusAttributeName))].sort();
}

/**
 * The status attribute a new worklist starts with: studies come first, so it
 * is one they are assigned with — preferably one no worklist covers yet. Null
 * when no study is assigned.
 */
export function statusAttributeForNewWorklist(
  worklists: Array<{ statusAttributeName?: string | null }>,
  assigned: Array<{ statusAttributeName: string }>,
): string | null {
  const names = assignedStatusAttributes(assigned);
  const uncovered = names.find((n) => !worklists.some((w) => worklistCovers(w, n)));
  return uncovered ?? names[0] ?? null;
}

/** The worklists (by final name) a study lands in, given the status attribute it is assigned with. */
export function worklistsForStatusAttribute(
  worklists: Array<{ name: string; newName?: string; statusAttributeName?: string | null }>,
  statusAttributeName: string,
): string[] {
  return worklists
    .filter((w) => worklistCovers(w, statusAttributeName))
    .map(finalName);
}

/**
 * The ENTITY_ATTRIBUTE names a worklist reads: its fields, and its row filters
 * when it is SYSTEM (a CUSTOM handler owns its predicates).
 */
export function attributesReadBy(
  worklist: Pick<DocWorklist, 'worklistType' | 'fields' | 'filters'>,
): Set<string> {
  const names = new Set(worklist.fields.filter((f) => f.fieldSource === 'ENTITY_ATTRIBUTE').map((f) => f.fieldName));
  if (worklist.worklistType === 'SYSTEM') {
    (worklist.filters ?? []).filter((f) => f.fieldSource === 'ENTITY_ATTRIBUTE').forEach((f) => names.add(f.fieldName));
  }
  return names;
}

export interface StatusAttributeMismatch {
  worklistIndex: number;
  worklist: string;
  /** The worklist's own status attribute, or null when it names none. */
  worklistStatusAttribute: string | null;
  /** The status attribute it reads that it may not. */
  attributeName: string;
  /** Naming none: the covered studies keeping status elsewhere. Empty otherwise. */
  studies: ScopeStudy[];
}

/**
 * Mirrors the server's STATUS_ATTRIBUTE_MISMATCH. A worklist may read (as a
 * field or a row filter) only one status attribute: its own when it names
 * one; when it names none it covers every study, so only one they all share.
 */
export function statusAttributeMismatches(
  worklists: Array<Pick<DraftWorklist, 'name' | 'newName' | 'worklistType' | 'fields' | 'filters' | 'statusAttributeName'>>,
  assigned: ScopeStudy[],
): StatusAttributeMismatch[] {
  const statusAttributes = new Set(statusAttributesInUse(worklists, assigned));
  if (statusAttributes.size === 0) return [];
  const out: StatusAttributeMismatch[] = [];
  worklists.forEach((w, worklistIndex) => {
    const own = w.statusAttributeName || null;
    const covered = coveredStudies(w, assigned);
    [...attributesReadBy(w)]
      .filter((name) => statusAttributes.has(name))
      .sort()
      .forEach((attributeName) => {
        if (own) {
          if (attributeName !== own) {
            out.push({ worklistIndex, worklist: finalName(w), worklistStatusAttribute: own, attributeName, studies: [] });
          }
          return;
        }
        const studies = covered.filter((s) => s.statusAttributeName !== attributeName);
        if (studies.length) {
          out.push({ worklistIndex, worklist: finalName(w), worklistStatusAttribute: null, attributeName, studies });
        }
      });
  });
  return out;
}

/**
 * Sets a worklist's roles, dropping row filters scoped to a role that can no
 * longer open the queue: the server refuses those as dead config.
 */
export function setWorklistRoles(draft: DraftDocument, index: number, roles: string[]): DraftDocument {
  const allowed = new Set(roles);
  return {
    ...draft,
    worklists: draft.worklists.map((w, i) =>
      i === index
        ? { ...w, roles, filters: w.filters.filter((f) => f.role === null || allowed.has(f.role)) }
        : w,
    ),
  };
}

/**
 * Roles of a worklist that get no role-scoped narrowing while at least one
 * other role does. Such a role sees the queue minus only the all-roles
 * predicates, so the studio flags it: "sees everything" must be a choice,
 * not an accident (§10.1).
 */
export function unfilteredRoles(worklist: Pick<DocWorklist, 'roles' | 'filters'>): string[] {
  const scoped = new Set(worklist.filters.filter((f) => f.role !== null).map((f) => f.role as string));
  if (scoped.size === 0) return [];
  return worklist.roles.filter((r) => !scoped.has(r));
}

/** Sets exactly one initial status, which is what the server demands. */
export function setInitialStatus(draft: DraftDocument, index: number): DraftDocument {
  return {
    ...draft,
    statuses: draft.statuses.map((s, i) =>
      i === index ? { ...s, isInitial: true, isFinal: false } : { ...s, isInitial: false },
    ),
  };
}

/**
 * Sets a status's stage. Kept as typed — including the empty string, which is
 * a stage being cleared rather than a stage named "" — and only trimmed on the
 * way out, so a space mid-name survives being typed.
 */
export function setStatusStage(draft: DraftDocument, index: number, next: string): DraftDocument {
  return {
    ...draft,
    statuses: draft.statuses.map((s, i) => (i === index ? { ...s, stage: next } : s)),
  };
}

/**
 * Every stage the draft names, in status order, for the stage field's
 * suggestions. Stages are never declared — one exists because a status names
 * it — so this is the only catalogue, and it stops three spellings of one stage.
 */
export function stagesInUse(draft: DraftDocument): string[] {
  const seen = new Set<string>();
  draft.statuses.forEach((s) => {
    if (isNonEmpty(s.stage)) seen.add(s.stage.trim());
  });
  return [...seen];
}

/** Moves an item within its list, which is what `sequenceOrder`/`displayOrder` encode. */
export function move<T>(items: T[], from: number, to: number): T[] {
  if (to < 0 || to >= items.length || from === to) return items;
  const next = [...items];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/* ------------------------------------------------------------------ */
/* Validation mirror                                                  */
/* ------------------------------------------------------------------ */

export interface DraftError {
  path: string;
  message: string;
}

interface ValidationContext {
  /** Live role names, when the app has been able to discover any. */
  knownRoles?: Set<string>;
  supportedEntities?: string[];
  /** Whitelisted ENTITY_COLUMN names of the workflow's entity. */
  entityColumns?: string[];
  /**
   * The studies already assigned, and which attributes each defines. Every
   * attribute a worklist reads, as a field or in a SYSTEM worklist's row
   * filter, must be defined in all of them, or the save is refused
   * (ATTRIBUTES_MISSING). Omitted until both are loaded.
   */
  assignedStudies?: {
    /**
     * `statusAttributeName` turns on the STATUS_ATTRIBUTE_MISMATCH check; a
     * caller that has not loaded it yet leaves it out.
     */
    studies: Array<{ studyId: number; label: string; statusAttributeName?: string }>;
    defines: (studyId: number, attributeName: string) => boolean;
  };
}

/**
 * Mirrors `validateDocument` so the author sees problems while editing rather
 * than only on save. The server re-runs the real check on every write; this is
 * a convenience, never the authority. Role and column checks are skipped when
 * the app has no reliable list to check against.
 */
export function validateDraft(draft: DraftDocument, ctx: ValidationContext = {}): DraftError[] {
  const errs: DraftError[] = [];
  const err = (path: string, message: string) => errs.push({ path, message });

  if (!isNonEmpty(draft.workflowName)) err('workflowName', 'workflowName is required');
  if (!isNonEmpty(draft.entityName)) err('entityName', 'entityName (anchor entity) is required');
  else if (ctx.supportedEntities && !ctx.supportedEntities.includes(draft.entityName)) {
    err('entityName', `entity '${draft.entityName}' is not supported`);
  }
  const allowedColumns = ctx.entityColumns?.length ? ctx.entityColumns : null;
  /**
   * Reports an attribute some study the worklist covers does not define
   * (`ATTRIBUTES_MISSING`). A worklist limited to selected studies only has to
   * work in those.
   */
  const checkDefinedInStudies = (path: string, attributeName: string, worklist: DraftWorklist) => {
    const assigned = ctx.assignedStudies;
    if (!assigned || !isNonEmpty(attributeName)) return;
    const lacking = coveredStudies(worklist, assigned.studies).filter((s) => !assigned.defines(s.studyId, attributeName));
    if (!lacking.length) return;
    err(path, `attribute '${attributeName}' is not defined in assigned stud${lacking.length === 1 ? 'y' : 'ies'} ${
      lacking.map((s) => s.label).join(', ')}`);
  };
  /*
   * STATUS_ATTRIBUTE_MISMATCH, reported on each field or filter that reads a
   * status attribute it may not, so the problem points at the row to change.
   * The worklists' own attributes are always known; the assignments' once loaded.
   */
  const scopeStudies = ctx.assignedStudies?.studies.every((s) => isNonEmpty(s.statusAttributeName))
    ? (ctx.assignedStudies.studies as ScopeStudy[])
    : null;
  const statusAttributes = new Set(statusAttributesInUse(draft.worklists, scopeStudies ?? []));
  const checkStatusAttribute = (path: string, attributeName: string, worklist: DraftWorklist) => {
    if (!statusAttributes.has(attributeName)) return;
    const own = worklist.statusAttributeName;
    if (own) {
      if (attributeName !== own) {
        err(path, `this worklist works with status attribute '${own}', so it cannot read the status attribute '${attributeName}'`);
      }
      return;
    }
    if (!scopeStudies) return;
    const others = scopeStudies.filter((s) => s.statusAttributeName !== attributeName);
    if (!others.length) return;
    err(path, `'${attributeName}' is the status attribute of some studies only (not ${
      others.map((s) => `${s.label}, status in '${s.statusAttributeName}'`).join('; ')
    }); pick it as this worklist's status attribute`);
  };

  /* Statuses */
  const statusFinalNames = new Set<string>();
  const statusKeys = new Set<string>();
  draft.statuses.forEach((s, i) => {
    const p = `statuses[${i}]`;
    if (!isNonEmpty(s.name)) {
      err(`${p}.name`, 'name is required');
      return;
    }
    if (s.newName !== undefined && !isNonEmpty(s.newName)) err(`${p}.name`, 'name is required');
    if (statusKeys.has(s.name)) err(`${p}.name`, `duplicate status '${s.name}'`);
    statusKeys.add(s.name);
    const fn = finalName(s);
    if (statusFinalNames.has(fn)) err(p, `duplicate status name '${fn}'`);
    statusFinalNames.add(fn);
    if (s.isInitial && s.isFinal) err(p, `status '${fn}' cannot be both initial and final`);
  });
  const initials = draft.statuses.filter((s) => s.isInitial);
  if (draft.statuses.length > 0 && initials.length !== 1) {
    err('statuses', `exactly one status must be initial (found ${initials.length})`);
  }

  const checkRoles = (roles: string[], p: string) => {
    const seen = new Set<string>();
    roles.forEach((r, j) => {
      if (!isNonEmpty(r)) {
        err(`${p}[${j}]`, 'role name must be a non-empty string');
        return;
      }
      if (seen.has(r)) err(`${p}[${j}]`, `duplicate role '${r}'`);
      seen.add(r);
      if (ctx.knownRoles && !ctx.knownRoles.has(r)) err(`${p}[${j}]`, `unknown role '${r}'`);
    });
  };

  /* Transitions */
  const transitionFinalNames = new Set<string>();
  const transitionKeys = new Set<string>();
  const edges = new Set<string>();
  draft.transitions.forEach((t, i) => {
    const p = `transitions[${i}]`;
    if (!isNonEmpty(t.name)) {
      err(`${p}.name`, 'name is required');
      return;
    }
    if (t.newName !== undefined && !isNonEmpty(t.newName)) err(`${p}.name`, 'name is required');
    if (transitionKeys.has(t.name)) err(`${p}.name`, `duplicate transition '${t.name}'`);
    transitionKeys.add(t.name);
    const fn = finalName(t);
    if (transitionFinalNames.has(fn)) err(p, `duplicate transition name '${fn}'`);
    transitionFinalNames.add(fn);
    if (t.fromStatus !== null && !statusFinalNames.has(t.fromStatus)) {
      err(`${p}.fromStatus`, `unknown status '${t.fromStatus}'`);
    }
    if (!isNonEmpty(t.toStatus) || !statusFinalNames.has(t.toStatus)) {
      err(`${p}.toStatus`, `unknown status '${t.toStatus}'`);
    }
    if (t.fromStatus !== null && t.fromStatus === t.toStatus) err(p, 'fromStatus and toStatus must differ');
    const edge = `${t.fromStatus ?? ''}->${t.toStatus}`;
    if (edges.has(edge)) {
      err(p, `duplicate transition ${t.fromStatus === null ? '(entry)' : `'${t.fromStatus}'`} -> '${t.toStatus}'`);
    }
    edges.add(edge);
    checkRoles(t.roles, `${p}.roles`);
  });

  /* Worklists */
  const worklistFinalNames = new Set<string>();
  const worklistKeys = new Set<string>();
  draft.worklists.forEach((w, i) => {
    const p = `worklists[${i}]`;
    if (!isNonEmpty(w.name)) {
      err(`${p}.name`, 'name is required');
      return;
    }
    if (w.newName !== undefined && !isNonEmpty(w.newName)) err(`${p}.name`, 'name is required');
    if (worklistKeys.has(w.name)) err(`${p}.name`, `duplicate worklist '${w.name}'`);
    worklistKeys.add(w.name);
    const fn = finalName(w);
    if (worklistFinalNames.has(fn)) err(p, `duplicate worklist name '${fn}'`);
    worklistFinalNames.add(fn);

    if (!WORKLIST_TYPES.includes(w.worklistType)) {
      err(`${p}.worklistType`, `worklistType must be one of ${WORKLIST_TYPES.join(', ')}`);
    }
    if (w.worklistType === 'CUSTOM') {
      if (!isNonEmpty(w.handlerName)) err(`${p}.handlerName`, 'handlerName is required for CUSTOM worklists');
      if (w.fields.length > 0) {
        err(`${p}.fields`, 'CUSTOM worklists declare their columns in the handler and must not have fields');
      }
    }

    const seenStatus = new Set<string>();
    w.statuses.forEach((s, j) => {
      if (!statusFinalNames.has(s)) err(`${p}.statuses[${j}]`, `unknown status '${s}'`);
      if (seenStatus.has(s)) err(`${p}.statuses[${j}]`, `duplicate status '${s}'`);
      seenStatus.add(s);
    });
    checkRoles(w.roles, `${p}.roles`);

    const seenFields = new Set<string>();
    w.fields.forEach((f, j) => {
      const fp = `${p}.fields[${j}]`;
      if (!FIELD_SOURCES.includes(f.fieldSource)) {
        err(`${fp}.fieldSource`, `fieldSource must be one of ${FIELD_SOURCES.join(', ')}`);
      }
      if (!isNonEmpty(f.fieldName)) err(`${fp}.fieldName`, 'fieldName is required');
      else if (f.fieldSource === 'ENTITY_COLUMN' && allowedColumns && !allowedColumns.includes(f.fieldName)) {
        err(`${fp}.fieldName`, `'${f.fieldName}' is not an allowed column of '${draft.entityName}'`);
      } else if (f.fieldSource === 'ENTITY_ATTRIBUTE') {
        checkDefinedInStudies(`${fp}.fieldName`, f.fieldName, w);
        checkStatusAttribute(`${fp}.fieldName`, f.fieldName, w);
      }
      if (f.filterType !== null && !FILTER_TYPES.includes(f.filterType)) {
        err(`${fp}.filterType`, `filterType must be one of ${FILTER_TYPES.join(', ')}`);
      }
      const k = fieldKey(f);
      if (seenFields.has(k)) err(fp, `duplicate field '${f.fieldName}'`);
      seenFields.add(k);
    });

    // Defaulted, not trusted: validation runs on every render of the detail
    // screen, so a document without this key would blank the studio rather
    // than report a problem.
    const worklistFilters = w.filters ?? [];
    if (w.worklistType === 'CUSTOM' && worklistFilters.length > 0) {
      err(`${p}.filters`, 'CUSTOM worklists express their own predicates in the handler and must not have filters');
    }
    const seenFilters = new Set<string>();
    worklistFilters.forEach((f, j) => {
      const xp = `${p}.filters[${j}]`;
      if (!FIELD_SOURCES.includes(f.fieldSource)) {
        err(`${xp}.fieldSource`, `fieldSource must be one of ${FIELD_SOURCES.join(', ')}`);
      }
      if (!isNonEmpty(f.fieldName)) err(`${xp}.fieldName`, 'fieldName is required');
      else if (f.fieldSource === 'ENTITY_COLUMN' && allowedColumns && !allowedColumns.includes(f.fieldName)) {
        err(`${xp}.fieldName`, `'${f.fieldName}' is not an allowed column of '${draft.entityName}'`);
      } else if (f.fieldSource === 'ENTITY_ATTRIBUTE' && w.worklistType === 'SYSTEM') {
        checkDefinedInStudies(`${xp}.fieldName`, f.fieldName, w);
        checkStatusAttribute(`${xp}.fieldName`, f.fieldName, w);
      }
      if (f.role !== null) {
        if (f.operator === 'NOT_EQ') {
          // ck_worklist_filter_not_eq_all_roles
          err(`${xp}.role`, 'an exclusion (NOT_EQ) must apply to every role; scoping it to one exempts the others');
        }
        if (!w.roles.includes(f.role)) {
          err(`${xp}.role`, `role '${f.role}' cannot open this worklist, so a filter for it is dead config`);
        }
      }
      if (!FILTER_OPERATORS.includes(f.operator)) {
        err(`${xp}.operator`, `operator must be one of ${FILTER_OPERATORS.join(', ')}`);
      } else if (f.operator === PRESENCE_OPERATOR) {
        if (f.valueSource !== null) err(`${xp}.valueSource`, `${PRESENCE_OPERATOR} tests presence and takes no value source`);
      } else if (f.valueSource === null || !FILTER_VALUE_SOURCES.includes(f.valueSource)) {
        err(`${xp}.valueSource`, `valueSource must be one of ${FILTER_VALUE_SOURCES.join(', ')}`);
      }
      // ck_wklx_value_literal: a literal carries its value, every other source
      // resolves one from the caller and must leave the column null.
      if (f.valueSource === LITERAL_VALUE_SOURCE) {
        if (!isNonEmpty(f.valueLiteral)) {
          err(`${xp}.valueLiteral`, 'a literal predicate needs a value to compare against');
        }
      } else if (f.valueLiteral !== null && f.valueLiteral !== undefined) {
        err(`${xp}.valueLiteral`, `valueLiteral belongs to ${LITERAL_VALUE_SOURCE} only`);
      }
      const k = filterKey(f);
      if (seenFilters.has(k)) {
        err(xp, `duplicate filter '${f.fieldName}' ${f.operator}${f.role ? ` for ${f.role}` : ''}`);
      }
      seenFilters.add(k);
    });
  });

  return errs;
}

/**
 * Mirrors `validateForDeploy`: the extra checks that make a workflow runnable.
 * Reported before the deploy call so the author is not bounced by a 400.
 */
export function validateForDeploy(draft: DraftDocument, assignmentCount: number): DraftError[] {
  const errs: DraftError[] = [];
  if (draft.statuses.length === 0) errs.push({ path: 'statuses', message: 'at least one status is required' });
  if (assignmentCount === 0) {
    errs.push({ path: 'assignments', message: 'at least one study assignment is required' });
  }
  draft.worklists.forEach((w, i) => {
    const p = `worklists[${i}]`;
    const name = finalName(w);
    if (w.statuses.length === 0) errs.push({ path: `${p}.statuses`, message: `worklist '${name}' needs at least one status` });
    if (w.roles.length === 0) errs.push({ path: `${p}.roles`, message: `worklist '${name}' needs at least one role` });
  });
  return errs;
}

/**
 * Every role name the document references, for seeding the role picker. Takes
 * the minimal shape so it works on a loaded document as well as a draft.
 */
export function referencedRoles(draft: {
  transitions: Array<{ roles: string[] }>;
  worklists: Array<{ roles: string[] }>;
}): string[] {
  const s = new Set<string>();
  draft.transitions.forEach((t) => t.roles.forEach((r) => s.add(r)));
  draft.worklists.forEach((w) => w.roles.forEach((r) => s.add(r)));
  return [...s].sort();
}

/** Portable form, matching the server's export: no surrogate ids, no version. */
export function toPortable(draft: DraftDocument) {
  return {
    workflowName: draft.workflowName,
    entityName: draft.entityName,
    description: draft.description,
    statuses: draft.statuses.map((s, i) => ({
      name: finalName(s),
      stage: isNonEmpty(s.stage) ? s.stage.trim() : null,
      sequenceOrder: i + 1,
      isInitial: s.isInitial,
      isFinal: s.isFinal,
    })),
    transitions: draft.transitions.map((t) => ({
      name: finalName(t),
      fromStatus: t.fromStatus,
      toStatus: t.toStatus,
      requiresApproval: t.requiresApproval,
      roles: t.roles,
    })),
    worklists: draft.worklists.map((w) => ({
      name: finalName(w),
      worklistType: w.worklistType,
      handlerName: w.handlerName,
      isActive: w.isActive,
      statusAttributeName: w.statusAttributeName,
      statuses: w.statuses,
      roles: w.roles,
      fields: w.fields.map((f, i) => ({ ...f, displayOrder: i + 1 })),
      filters: w.filters,
    })),
  };
}
