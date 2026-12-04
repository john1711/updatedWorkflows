/**
 * Request handlers for the mock `/api/v2` surface (design §6). Each handler
 * reads and writes the tables in `db.ts` the way the corresponding icorev5
 * model would, and fails with the same INDX envelope `lib/apiError.ts` parses.
 *
 * The runtime side follows the design's "four lookups" literally: access
 * (`worklist_role`), scope (`workflow_assignment`), queue (`worklist_status`
 * on the status attribute) and resolved columns — with `worklist_filter`
 * folded into the same legal-anchor set so the list, the counts, the single
 * read and the transition endpoint all inherit it by construction (§10.1).
 */

import {
  coveredStudies, statusAttributeMismatches, toDraft, validateDraft, type DraftDocument,
} from '@/features/workflows/document';
import type {
  DocWorklistField, PortableDocument, WorkflowDocument, WorkflowDocumentPayload, WorkflowState,
} from '@/features/workflows/types';
import type {
  CellValue, HistoryEntry, QueueRow, TransitionResult, WorklistColumn,
} from '@/features/worklists/types';

import {
  getDb, nextId, persist,
  type AssignmentRow, type FilterRow, type MockDb, type RecordRow, type StatusRow, type WorkflowRow,
  type WorklistRow,
} from './db';

/* ------------------------------------------------------------------ */
/* Plumbing                                                           */
/* ------------------------------------------------------------------ */

interface MockRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  body: Record<string, unknown>;
  user: { userName: string; roleId: number };
}

interface MockResponse {
  status: number;
  data: unknown;
}

export class MockHttpError extends Error {
  constructor(public status: number, public body: unknown) {
    super(`HTTP ${status}`);
  }
}

const INDX: Record<number, string> = { 400: 'INDX004', 403: 'INDX007', 404: 'INDX001', 409: 'INDX011' };

/** Structured failure: `description: { msg, data: { code, ... } }`. */
function fail(status: number, code: string | null, msg: string, data: Record<string, unknown> = {}): never {
  throw new MockHttpError(status, {
    code: INDX[status] ?? 'INDX000',
    description: code ? { msg, data: { code, ...data } } : `Invalid Values :: ${msg}`,
    locked: false,
  });
}

const ok = (data: unknown, status = 200): MockResponse => ({ status, data });
const now = () => new Date().toISOString();
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const requireReason = (body: Record<string, unknown>) => {
  const reason = str(body.changeReasonDetail).trim();
  if (!reason) fail(400, null, 'changeReasonDetail is required');
  return reason;
};

/** The ACL: `/workflows/*` is seeded for the workflow-admin role only (§6, §8.5). */
const ADMIN_ROLE_ID = 1;
function requireAdmin(req: MockRequest) {
  if (req.user.roleId !== ADMIN_ROLE_ID) {
    throw new MockHttpError(403, { code: 'INDX007', description: 'Access denied :: role may not call the workflow admin API', locked: false });
  }
}

/**
 * The handler registry (`utils/worklistHelper.js`) ships empty (§8.4), so no
 * CUSTOM worklist resolves.
 */
const HANDLER_REGISTRY: Record<string, true> = {};

/* ------------------------------------------------------------------ */
/* Lookups                                                            */
/* ------------------------------------------------------------------ */

function workflowOr404(db: MockDb, id: number): WorkflowRow {
  const w = db.workflows.find((x) => x.workflowId === id);
  if (!w) fail(404, null, `workflow ${id} not found`);
  return w;
}

const statusesOf = (db: MockDb, workflowId: number) =>
  db.statuses.filter((s) => s.workflowId === workflowId).sort((a, b) => a.sequenceOrder - b.sequenceOrder);
const transitionsOf = (db: MockDb, workflowId: number) => db.transitions.filter((t) => t.workflowId === workflowId);
const worklistsOf = (db: MockDb, workflowId: number) =>
  db.worklists.filter((w) => w.workflowId === workflowId).sort((a, b) => a.displayOrder - b.displayOrder);
const assignmentsOf = (db: MockDb, workflowId: number) => db.assignments.filter((a) => a.workflowId === workflowId);
/** The assignments a worklist covers: those using its status attribute, or all of them (`scopeAssignments`). */
const assignmentsFor = (db: MockDb, wl: WorklistRow) =>
  coveredStudies({ statusAttributeName: wl.statusAttributeName ?? null }, assignmentsOf(db, wl.workflowId));
const roleName = (db: MockDb, id: number) => db.roles.find((r) => r.roleId === id)?.roleName ?? `role ${id}`;
const roleIdByName = (db: MockDb, name: string) => db.roles.find((r) => r.roleName === name)?.roleId;
const study = (db: MockDb, id: number) => db.studies.find((s) => s.studyId === id);
const recordsOf = (db: MockDb, entity: string): RecordRow[] => db.records[entity] ?? (db.records[entity] = []);

/** The study's own row, or one with no study — declared for the entity in every study. */
const studyDefines = (db: MockDb, studyId: number, entity: string, attributeName: string) =>
  db.studyAttributes.some((a) => (a.studyId === studyId || a.studyId === null)
    && a.entity === entity && a.attributeName === attributeName);

function dataTypeOf(db: MockDb, entity: string, field: Pick<DocWorklistField, 'fieldSource' | 'fieldName'>) {
  if (field.fieldSource === 'ENTITY_COLUMN') {
    return db.entityColumns[entity]?.find((c) => c.name === field.fieldName)?.dataType ?? 'text';
  }
  return db.attributeMaster.find((a) => a.attributeName === field.fieldName)?.dataType ?? null;
}

function derivedType(dataType: string | null): 'text' | 'number' | 'date' {
  const t = (dataType ?? '').toLowerCase();
  if (/int|numeric|number/.test(t)) return 'number';
  if (t.includes('date')) return 'date';
  return 'text';
}

/** Records holding a status of this workflow, per assignment and status. */
function holdings(db: MockDb, workflow: WorkflowRow) {
  const out: Array<{ assignment: AssignmentRow; statusId: number; count: number }> = [];
  for (const a of assignmentsOf(db, workflow.workflowId)) {
    const counts = new Map<number, number>();
    for (const r of recordsOf(db, workflow.entityName)) {
      if (r.studyId !== a.studyId) continue;
      const v = r.attrs[a.statusAttributeName];
      if (v === undefined) continue;
      counts.set(Number(v), (counts.get(Number(v)) ?? 0) + 1);
    }
    for (const [statusId, count] of counts) out.push({ assignment: a, statusId, count });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Document                                                           */
/* ------------------------------------------------------------------ */

function toDocument(db: MockDb, w: WorkflowRow): WorkflowDocument {
  const statuses = statusesOf(db, w.workflowId);
  const nameOf = (id: number | null) => (id === null ? null : statuses.find((s) => s.workflowStatusId === id)?.statusName ?? null);
  const held = holdings(db, w);
  const statusCounts: Record<string, number> = {};
  for (const s of statuses) {
    statusCounts[s.statusName] = held.filter((h) => h.statusId === s.workflowStatusId).reduce((n, h) => n + h.count, 0);
  }
  /*
   * Records the workflow shows at the initial status without a row written.
   * Only the initial status can hold any, and only while Active — nothing
   * auto-enters a Draft, a paused or a Retired workflow. See the API's
   * fetchInUseCounts.
   */
  const initial = statuses.find((s) => s.isInitial) ?? null;
  const autoEntered: Record<string, number> = {};
  for (const s of statuses) autoEntered[s.statusName] = 0;
  if (initial && w.workflowState === 'Active') {
    const ids = statuses.map((s) => String(s.workflowStatusId));
    for (const a of assignmentsOf(db, w.workflowId)) {
      autoEntered[initial.statusName] += recordsOf(db, w.entityName).filter((r) => {
        if (r.studyId !== a.studyId) return false;
        const stored = r.attrs[a.statusAttributeName];
        return stored === undefined || !ids.includes(stored);
      }).length;
    }
  }

  const worklistCounts: Record<string, number> = {};
  for (const wl of worklistsOf(db, w.workflowId)) {
    const covered = new Set(assignmentsFor(db, wl).map((a) => a.studyId));
    const stored = held
      .filter((h) => covered.has(h.assignment.studyId) && wl.statusIds.includes(h.statusId))
      .reduce((n, h) => n + h.count, 0);
    // A queue only shows auto-entered records if it lists the initial status.
    const auto = initial && wl.statusIds.includes(initial.workflowStatusId) && w.workflowState === 'Active'
      ? assignmentsFor(db, wl).reduce((n, a) => n + recordsOf(db, w.entityName).filter((r) => {
        if (r.studyId !== a.studyId) return false;
        const stored = r.attrs[a.statusAttributeName];
        return stored === undefined || !statuses.some((s) => String(s.workflowStatusId) === stored);
      }).length, 0)
      : 0;
    worklistCounts[wl.worklistName] = stored + auto;
  }
  const transitionCounts: Record<string, number> = {};
  for (const t of transitionsOf(db, w.workflowId)) {
    transitionCounts[t.transitionName] = t.fromStatusId === null ? 0 : statusCounts[nameOf(t.fromStatusId) ?? ''] ?? 0;
  }

  return {
    workflowId: w.workflowId,
    workflowName: w.workflowName,
    entityName: w.entityName,
    description: w.description,
    workflowState: w.workflowState,
    version: w.version,
    dateCreated: w.dateCreated,
    createdBy: w.createdBy,
    dateModified: w.dateModified,
    modifiedBy: w.modifiedBy,
    statuses: statuses.map((s) => ({
      name: s.statusName,
      stage: s.statusStage,
      sequenceOrder: s.sequenceOrder,
      isInitial: s.isInitial,
      isFinal: s.isFinal,
    })),
    transitions: transitionsOf(db, w.workflowId).map((t) => ({
      name: t.transitionName,
      fromStatus: nameOf(t.fromStatusId),
      toStatus: nameOf(t.toStatusId) ?? '',
      requiresApproval: t.requiresApproval,
      roles: t.roleIds.map((id) => roleName(db, id)),
    })),
    worklists: worklistsOf(db, w.workflowId).map((wl) => ({
      name: wl.worklistName,
      worklistType: wl.worklistType,
      handlerName: wl.handlerName,
      isActive: wl.isActive,
      statusAttributeName: wl.statusAttributeName ?? null,
      statuses: wl.statusIds.map((id) => nameOf(id) ?? ''),
      roles: wl.roleIds.map((id) => roleName(db, id)),
      fields: wl.fields.map((f) => ({ ...f })),
      filters: wl.filters.map((x) => ({
        role: x.roleId === null ? null : roleName(db, x.roleId),
        fieldSource: x.fieldSource,
        fieldName: x.fieldName,
        operator: x.operator,
        valueSource: x.valueSource,
        valueLiteral: x.valueLiteral,
      })),
    })),
    inUseCounts: {
      statuses: statusCounts,
      autoEntered,
      transitions: transitionCounts,
      worklists: worklistCounts,
      byAssignment: held.map((h) => ({
        assignmentId: h.assignment.workflowAssignmentId,
        studyId: h.assignment.studyId,
        statusId: h.statusId,
        count: h.count,
      })),
    },
  };
}

/** Server-side validation: the client's mirror, plus the checks only the server can make. */
function documentErrors(db: MockDb, doc: Omit<DraftDocument, 'workflowId' | 'workflowState' | 'version'>) {
  const errors = validateDraft(doc as DraftDocument, {
    knownRoles: new Set(db.roles.map((r) => r.roleName)),
    supportedEntities: Object.keys(db.entityColumns),
    entityColumns: (db.entityColumns[doc.entityName] ?? []).map((c) => c.name),
  });
  // STATUS_ATTRIBUTE_MISMATCH is a 409 on the API, not part of INVALID_DOCUMENT:
  // the studio's mirror reports it per field, the mock answers like the server.
  return errors.filter((e) => !/status attribute/.test(e.message));
}

/** `assertStatusAttributesConsistent`: STATUS_ATTRIBUTE_MISMATCH as a 409. */
function failOnStatusMismatch(
  db: MockDb,
  worklists: Parameters<typeof statusAttributeMismatches>[0],
  assignments: AssignmentRow[],
) {
  const mismatches = statusAttributeMismatches(worklists, assignments.map((a) => ({
    studyId: a.studyId,
    label: study(db, a.studyId)?.shortName ?? `Study ${a.studyId}`,
    statusAttributeName: a.statusAttributeName,
  })));
  if (!mismatches.length) return;
  fail(409, 'STATUS_ATTRIBUTE_MISMATCH', 'status attribute mismatch', {
    message: `${mismatches.map((m) => (m.worklistStatusAttribute
      ? `worklist '${m.worklist}' works with status attribute '${m.worklistStatusAttribute}', so it cannot read the status attribute '${m.attributeName}'`
      : `worklist '${m.worklist}' reads status attribute '${m.attributeName}' and covers every study, including ${
        m.studies.map((s) => `${s.label} (status in '${s.statusAttributeName}')`).join(', ')}`)).join('; ')}. `
      + "A worklist works with one status attribute, and covers the studies that keep their status in it. Set the worklist's "
      + 'statusAttributeName, and give studies that use another one a worklist of their own (or a separate workflow).',
    mismatches: mismatches.map(({ worklist, worklistStatusAttribute, attributeName, studies }) => ({
      worklist,
      worklistStatusAttribute,
      attributeName,
      studies: studies.map((s) => ({ studyId: s.studyId, studyName: s.label, statusAttributeName: s.statusAttributeName })),
    })),
  });
}

function invalid(errors: Array<{ path: string; message: string }>): never {
  fail(400, 'INVALID_DOCUMENT', 'document is invalid', { errors });
}

const asDraftShape = (body: WorkflowDocumentPayload | PortableDocument) =>
  toDraft({
    workflowId: 0,
    workflowState: 'Draft',
    version: 0,
    inUseCounts: { statuses: {}, autoEntered: {}, transitions: {}, worklists: {}, byAssignment: [] },
    ...(body as PortableDocument),
    description: body.description ?? null,
    statuses: Array.isArray(body.statuses) ? body.statuses : [],
    transitions: Array.isArray(body.transitions) ? body.transitions : [],
    worklists: Array.isArray(body.worklists) ? body.worklists : [],
  } as WorkflowDocument);

const fin = (x: { name: string; newName?: string }) => (x.newName?.trim() ? x.newName.trim() : x.name.trim());

/**
 * `PUT /workflows/:id`: replace-set in one "transaction" (§6.2). Items are
 * matched by stored name; removals are real deletes, refused with the blocker
 * when records still need them.
 */
function saveDocument(db: MockDb, w: WorkflowRow, body: WorkflowDocumentPayload, user: string) {
  if (w.workflowState === 'Retired') fail(409, 'WORKFLOW_RETIRED', 'retired', { message: 'A retired workflow is read-only.' });
  if (Number(body.version) !== w.version) {
    fail(409, 'VERSION_CONFLICT', 'version conflict', { currentVersion: w.version, sentVersion: body.version });
  }
  const reason = requireReason(body as unknown as Record<string, unknown>);
  const assignments = assignmentsOf(db, w.workflowId);
  const entityName = str(body.entityName).trim() || w.entityName;
  if (entityName !== w.entityName && assignments.length > 0) {
    fail(409, 'INVALID_STATE', 'entity locked', {
      message: `entityName is immutable once an assignment exists (${assignments.length} assigned).`,
    });
  }
  // A worklist sent without statusAttributeName keeps its stored one
  // (`inheritStatusAttribute`), so a client that predates it cannot reset it.
  const stored = worklistsOf(db, w.workflowId);
  const withScope = {
    ...body,
    entityName,
    worklists: (Array.isArray(body.worklists) ? body.worklists : []).map((x) => {
      const row = stored.find((y) => y.worklistName === str(x.name).trim());
      return { ...x, statusAttributeName: x.statusAttributeName === undefined ? row?.statusAttributeName ?? null : x.statusAttributeName };
    }),
  };
  const draft = asDraftShape(withScope);
  const errors = documentErrors(db, draft);
  if (errors.length) invalid(errors);
  // Studies come first (`assertStatusAttributesAssigned`): a status attribute
  // being set, on a new worklist or changed, must be one an assignment uses.
  const used = [...new Set(assignments.map((a) => a.statusAttributeName))].sort();
  const unassigned = draft.worklists.filter((x) => {
    if (!x.statusAttributeName || used.includes(x.statusAttributeName)) return false;
    const row = stored.find((y) => y.worklistName === x.name.trim());
    return !row || (row.statusAttributeName ?? null) !== x.statusAttributeName;
  });
  if (unassigned.length) {
    fail(409, 'STATUS_ATTRIBUTE_NOT_ASSIGNED', 'status attribute not assigned', {
      message: `${unassigned.map((x) => `worklist '${fin(x)}' works with status attribute '${x.statusAttributeName}'`).join('; ')}, `
        + 'but no assigned study keeps its status in it. Assign the studies first, then pick one of their status attributes'
        + (used.length ? ` (${used.map((n) => `'${n}'`).join(', ')}).` : '; no study is assigned yet.'),
      worklists: unassigned.map((x) => ({ worklist: fin(x), statusAttributeName: x.statusAttributeName })),
      assignedStatusAttributes: used,
    });
  }
  // The status-attribute rule first, as the API does: when both apply it is
  // the answer to act on.
  failOnStatusMismatch(db, draft.worklists, assignments);

  // The worklists may only read what every assigned study defines
  // (`assertAttributesDefinedInAssignedStudies`): the other half of the rule
  // `addAssignment` enforces, so the authoring order does not matter.
  // Each worklist only has to work in the studies it covers.
  const reads = new Map<string, Set<string>>();
  const readers = new Map<string, Set<number>>();
  for (const wl of draft.worklists) {
    const attrs = [
      ...wl.fields.filter((f) => f.fieldSource === 'ENTITY_ATTRIBUTE'),
      ...(wl.worklistType === 'SYSTEM' ? (wl.filters ?? []).filter((f) => f.fieldSource === 'ENTITY_ATTRIBUTE') : []),
    ];
    const covered = coveredStudies(wl, assignments).map((a) => a.studyId);
    for (const f of attrs) {
      reads.set(f.fieldName, (reads.get(f.fieldName) ?? new Set()).add(fin(wl)));
      const ids = readers.get(f.fieldName) ?? new Set<number>();
      covered.forEach((id) => ids.add(id));
      readers.set(f.fieldName, ids);
    }
  }
  const missingAttributes = [...reads.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([attributeName, worklists]) => ({
      attributeName,
      worklists: [...worklists].sort(),
      studies: assignments
        .filter((a) => readers.get(attributeName)?.has(a.studyId))
        .filter((a) => !studyDefines(db, a.studyId, entityName, attributeName))
        .map((a) => ({ studyId: a.studyId, studyName: study(db, a.studyId)?.shortName ?? `Study ${a.studyId}` })),
    }))
    .filter((m) => m.studies.length > 0);
  if (missingAttributes.length) {
    fail(409, 'ATTRIBUTES_MISSING', 'attributes missing', {
      message: `The worklists read ${missingAttributes.map((m) =>
        `'${m.attributeName}' (not defined in ${m.studies.map((s) => s.studyName).join(', ')})`).join('; ')} on ${entityName}, `
        + 'so they could not apply to every assigned study. Define the attribute(s) for those studies, or remove them from the worklists.',
      missingAttributes,
    });
  }

  const before = JSON.stringify(toDocument(db, w));
  const held = holdings(db, w);
  const statuses = statusesOf(db, w.workflowId);

  /* Statuses */
  const keepStatusNames = new Set(draft.statuses.map((s) => s.name.trim()));
  for (const s of statuses) {
    if (keepStatusNames.has(s.statusName)) continue;
    const records = held.filter((h) => h.statusId === s.workflowStatusId);
    if (records.length) {
      fail(409, 'STATUS_IN_USE', 'status in use', {
        statusName: s.statusName,
        records: records.map((h) => ({ studyId: h.assignment.studyId, count: h.count })),
        referencedBy: {
          transitions: transitionsOf(db, w.workflowId)
            .filter((t) => t.fromStatusId === s.workflowStatusId || t.toStatusId === s.workflowStatusId)
            .map((t) => t.transitionName),
          worklists: worklistsOf(db, w.workflowId).filter((wl) => wl.statusIds.includes(s.workflowStatusId)).map((wl) => wl.worklistName),
        },
      });
    }
  }
  /* Worklists */
  const keepWorklistNames = new Set(draft.worklists.map((x) => x.name.trim()));
  for (const wl of worklistsOf(db, w.workflowId)) {
    if (keepWorklistNames.has(wl.worklistName)) continue;
    const count = held.filter((h) => wl.statusIds.includes(h.statusId)).reduce((n, h) => n + h.count, 0);
    if (count) fail(409, 'WORKLIST_IN_USE', 'worklist in use', { worklistName: wl.worklistName, count });
  }

  // Apply statuses.
  db.statuses = db.statuses.filter((s) => s.workflowId !== w.workflowId || keepStatusNames.has(s.statusName));
  const statusIdByFinal = new Map<string, number>();
  draft.statuses.forEach((s, i) => {
    const existing = db.statuses.find((x) => x.workflowId === w.workflowId && x.statusName === s.name.trim());
    const row: StatusRow = existing ?? {
      workflowStatusId: nextId(),
      workflowId: w.workflowId,
      statusName: s.name.trim(),
      statusStage: null,
      sequenceOrder: i + 1,
      isInitial: false,
      isFinal: false,
    };
    row.statusName = fin(s);
    // Blank is the stage being cleared, not a stage named "".
    row.statusStage = typeof s.stage === 'string' && s.stage.trim() ? s.stage.trim() : null;
    row.sequenceOrder = i + 1;
    row.isInitial = s.isInitial;
    row.isFinal = s.isFinal;
    if (!existing) db.statuses.push(row);
    statusIdByFinal.set(row.statusName, row.workflowStatusId);
  });
  const sid = (name: string | null) => (name === null ? null : statusIdByFinal.get(name) ?? null);
  const rid = (name: string) => roleIdByName(db, name)!;

  // Apply transitions.
  const keepTransitionNames = new Set(draft.transitions.map((t) => t.name.trim()));
  db.transitions = db.transitions.filter((t) => t.workflowId !== w.workflowId || keepTransitionNames.has(t.transitionName));
  for (const t of draft.transitions) {
    const existing = db.transitions.find((x) => x.workflowId === w.workflowId && x.transitionName === t.name.trim());
    const row = existing ?? {
      workflowTransitionId: nextId(),
      workflowId: w.workflowId,
      transitionName: '',
      fromStatusId: null,
      toStatusId: 0,
      requiresApproval: false,
      roleIds: [],
    };
    row.transitionName = fin(t);
    row.fromStatusId = sid(t.fromStatus);
    row.toStatusId = sid(t.toStatus)!;
    row.requiresApproval = t.requiresApproval;
    row.roleIds = t.roles.map(rid);
    if (!existing) db.transitions.push(row);
  }

  // Apply worklists.
  db.worklists = db.worklists.filter((x) => x.workflowId !== w.workflowId || keepWorklistNames.has(x.worklistName));
  draft.worklists.forEach((x, i) => {
    const existing = db.worklists.find((y) => y.workflowId === w.workflowId && y.worklistName === x.name.trim());
    const row: WorklistRow = existing ?? {
      worklistId: nextId(),
      workflowId: w.workflowId,
      worklistName: '',
      worklistType: 'SYSTEM',
      handlerName: null,
      isActive: true,
      displayOrder: i + 1,
      statusIds: [],
      roleIds: [],
      fields: [],
      filters: [],
    };
    row.worklistName = fin(x);
    row.worklistType = x.worklistType;
    row.handlerName = x.worklistType === 'CUSTOM' ? x.handlerName : null;
    row.isActive = x.isActive;
    row.statusAttributeName = x.statusAttributeName;
    row.displayOrder = i + 1;
    row.statusIds = x.statuses.map((s) => sid(s)!);
    row.roleIds = x.roles.map(rid);
    row.fields = x.worklistType === 'CUSTOM' ? [] : x.fields.map((f, j) => ({
      fieldSource: f.fieldSource,
      fieldName: f.fieldName,
      displayName: f.displayName?.trim() || null,
      displayOrder: j + 1,
      isVisible: f.isVisible,
      isFilter: f.isFilter,
      isSortable: f.isSortable,
      filterType: f.filterType ?? null,
    }));
    row.filters = x.worklistType === 'CUSTOM' ? [] : x.filters.map((f) => ({
      roleId: f.role === null ? null : rid(f.role),
      fieldSource: f.fieldSource,
      fieldName: f.fieldName,
      operator: f.operator,
      valueSource: f.valueSource,
      // Mirrors ck_wklx_value_literal: the column is only populated for LITERAL.
      valueLiteral: f.valueSource === 'LITERAL' ? f.valueLiteral?.trim() || null : null,
    }));
    if (!existing) db.worklists.push(row);
  });

  w.workflowName = draft.workflowName.trim();
  w.description = draft.description?.trim() ? draft.description : null;
  w.entityName = entityName;

  const changed = JSON.stringify(toDocument(db, w)) !== before;
  if (changed) {
    w.version += 1;
    w.dateModified = now();
    w.modifiedBy = user;
  }
  void reason; // carried into aud_* rows in the real service
  return { msg: changed ? 'Workflow saved' : 'No changes', version: w.version, changed };
}

/** Deploy preconditions (§6.1): the whole graph, ≥1 assignment, every worklist ≥1 status and role. */
function deployErrors(db: MockDb, w: WorkflowRow) {
  const doc = toDocument(db, w);
  const errors = documentErrors(db, asDraftShape({ ...doc, version: 0, changeReasonDetail: '' }));
  if (doc.statuses.length === 0) errors.push({ path: 'statuses', message: 'at least one status is required' });
  if (assignmentsOf(db, w.workflowId).length === 0) {
    errors.push({ path: 'assignments', message: 'at least one study assignment is required' });
  }
  doc.worklists.forEach((wl, i) => {
    if (wl.statuses.length === 0) errors.push({ path: `worklists[${i}].statuses`, message: `worklist '${wl.name}' needs at least one status` });
    if (wl.roles.length === 0) errors.push({ path: `worklists[${i}].roles`, message: `worklist '${wl.name}' needs at least one role` });
    if (wl.worklistType === 'CUSTOM' && !(wl.handlerName && HANDLER_REGISTRY[wl.handlerName])) {
      errors.push({ path: `worklists[${i}].handlerName`, message: `handler '${wl.handlerName}' is not registered` });
    }
  });
  return errors;
}

function toPortable(doc: WorkflowDocument): PortableDocument {
  return {
    workflowName: doc.workflowName,
    entityName: doc.entityName,
    description: doc.description,
    statuses: doc.statuses,
    transitions: doc.transitions,
    worklists: doc.worklists,
  };
}

/* ------------------------------------------------------------------ */
/* Admin handlers                                                     */
/* ------------------------------------------------------------------ */

function listWorkflows(db: MockDb, q: URLSearchParams) {
  const term = (q.get('searchTerm') ?? '').toLowerCase();
  const state = q.get('workflowState') ?? '';
  const sortBy = (q.get('sortBy') ?? 'dateCreated') as keyof WorkflowRow;
  const desc = q.get('sortOrder') === 'desc';
  const page = Math.max(1, Number(q.get('page')) || 1);
  const count = Math.max(1, Number(q.get('count')) || 20);

  const rows = db.workflows
    .filter((w) => !term || w.workflowName.toLowerCase().includes(term) || (w.description ?? '').toLowerCase().includes(term))
    .filter((w) => !state || w.workflowState === state)
    .sort((a, b) => {
      const av = String(a[sortBy] ?? a.dateCreated);
      const bv = String(b[sortBy] ?? b.dateCreated);
      return (desc ? -1 : 1) * av.localeCompare(bv);
    });
  return {
    totalCount: rows.length,
    data: rows.slice((page - 1) * count, page * count).map((w) => ({
      workflowId: w.workflowId,
      workflowName: w.workflowName,
      entityName: w.entityName,
      description: w.description,
      workflowState: w.workflowState,
      version: w.version,
      statusCount: statusesOf(db, w.workflowId).length,
      transitionCount: transitionsOf(db, w.workflowId).length,
      worklistCount: worklistsOf(db, w.workflowId).length,
      assignments: assignmentsOf(db, w.workflowId).map((a) => ({
        studyId: a.studyId,
        studyName: study(db, a.studyId)?.shortName ?? null,
      })),
      dateCreated: w.dateCreated,
      createdBy: w.createdBy,
      dateModified: w.dateModified,
      modifiedBy: w.modifiedBy,
    })),
  };
}

function createWorkflow(db: MockDb, body: Record<string, unknown>, user: string, from?: PortableDocument) {
  const workflowName = str(body.workflowName).trim();
  const entityName = str(body.entityName).trim();
  if (!workflowName) fail(400, null, 'workflowName is required');
  if (!entityName) fail(400, null, 'entityName is required');
  if (!db.entityColumns[entityName]) fail(400, null, `entity '${entityName}' is not supported`);
  if (db.workflows.some((w) => w.workflowName === workflowName)) {
    fail(409, 'WORKFLOW_NAME_TAKEN', 'name taken', { workflowName });
  }
  const row: WorkflowRow = {
    workflowId: nextId(),
    workflowName,
    entityName,
    description: str(body.description).trim() || null,
    workflowState: 'Draft',
    version: 1,
    dateCreated: now(),
    createdBy: user,
    dateModified: null,
    modifiedBy: null,
  };
  db.workflows.push(row);
  if (from) {
    // Populate through the same replace-set path a PUT takes.
    saveDocument(db, row, {
      ...from,
      workflowName,
      entityName,
      version: row.version,
      changeReasonDetail: 'Workflow imported',
    } as WorkflowDocumentPayload, user);
    row.version = 1;
    row.dateModified = null;
    row.modifiedBy = null;
  }
  return { msg: 'Workflow created', id: row.workflowId, version: row.version };
}

function availableFields(db: MockDb, w: WorkflowRow, q: URLSearchParams) {
  const onlyStudy = Number(q.get('studyId')) || null;
  const studyIds = assignmentsOf(db, w.workflowId)
    .map((a) => a.studyId)
    .filter((id) => onlyStudy === null || id === onlyStudy);
  const statusAttrs = new Set(db.assignments.filter((a) => studyIds.includes(a.studyId)).map((a) => a.statusAttributeName));
  const columns = (db.entityColumns[w.entityName] ?? []).map((c) => ({
    fieldSource: 'ENTITY_COLUMN' as const,
    fieldName: c.name,
    displayName: null,
    dataType: c.dataType,
    availableInStudies: studyIds.length,
    totalStudies: studyIds.length,
    studyIds,
  }));
  // Every distinct attribute any study declares on the entity — mirroring
  // `fetchAvailableFields` — counted against the assigned studies only. A row
  // with no study is declared in every study. With no assignment yet, the
  // counts stay 0.
  const scoped = studyIds.length > 0;
  const byName = new Map<string, { displayName: string | null; studies: Set<number> }>();
  for (const a of db.studyAttributes) {
    if (a.entity !== w.entityName) continue;
    const entry = byName.get(a.attributeName) ?? { displayName: null, studies: new Set<number>() };
    entry.displayName ??= a.displayName;
    if (scoped && a.studyId === null) studyIds.forEach((id) => entry.studies.add(id));
    else if (scoped && studyIds.includes(a.studyId!)) entry.studies.add(a.studyId!);
    byName.set(a.attributeName, entry);
  }
  const attributes = [...byName.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, e]) => ({
      fieldSource: 'ENTITY_ATTRIBUTE' as const,
      fieldName: name,
      displayName: statusAttrs.has(name) ? `${e.displayName ?? name} (status)` : e.displayName,
      dataType: db.attributeMaster.find((m) => m.attributeName === name)?.dataType ?? null,
      availableInStudies: scoped ? e.studies.size : 0,
      totalStudies: studyIds.length,
      studyIds: scoped ? [...e.studies].sort((a, b) => a - b) : [],
    }));
  return { entityName: w.entityName, totalStudies: studyIds.length, data: [...columns, ...attributes] };
}

/**
 * What an attribute already is on the entity, as `classifyAttributeUsage`
 * answers: STATUS when a workflow on the entity tracks status in it, DATA when
 * records hold values in it that no workflow governs, UNUSED otherwise.
 */
function attributeUsage(db: MockDb, entityName: string, attributeName: string): 'STATUS' | 'UNUSED' | 'DATA' {
  const claimed = db.assignments.some((a) => a.statusAttributeName === attributeName
    && db.workflows.find((x) => x.workflowId === a.workflowId)?.entityName === entityName);
  if (claimed) return 'STATUS';
  const held = (db.records[entityName] ?? []).some((r) => r.attrs[attributeName] != null);
  return held ? 'DATA' : 'UNUSED';
}

/** 409 ATTRIBUTE_HOLDS_DATA, as the API's `assertCanHoldStatus`. */
function failOnDataAttribute(db: MockDb, entityName: string, attributeName: string) {
  if (attributeUsage(db, entityName, attributeName) !== 'DATA') return;
  const values = (db.records[entityName] ?? []).map((r) => r.attrs[attributeName]).filter((v) => v != null);
  fail(409, 'ATTRIBUTE_HOLDS_DATA', 'holds data', {
    attributeName,
    entityName,
    valueCount: values.length,
    examples: [...new Set(values)].slice(0, 3),
    message: `'${attributeName}' already holds data on ${values.length} ${entityName} records. A status attribute must be new, empty, or already track a workflow status. Create a new attribute for it.`,
  });
}

function statusAttributeCandidates(db: MockDb, w: WorkflowRow, studyId: number) {
  if (!study(db, studyId)) fail(404, null, `study ${studyId} not found`);
  // The study's own rows, then any with no study (every study) it lacks —
  // one per name, as `fetchStatusAttributeCandidates` answers.
  const own = db.studyAttributes.filter((a) => a.studyId === studyId && a.entity === w.entityName);
  const global = db.studyAttributes.filter((a) => a.studyId === null && a.entity === w.entityName
    && !own.some((o) => o.attributeName === a.attributeName));
  return {
    data: [...own, ...global]
      .sort((a, b) => a.attributeName.localeCompare(b.attributeName))
      .map((a) => {
        const claim = db.assignments.find((x) => {
          if (x.studyId !== studyId || x.statusAttributeName !== a.attributeName) return false;
          return db.workflows.find((y) => y.workflowId === x.workflowId)?.entityName === w.entityName;
        });
        return {
          attributeName: a.attributeName,
          displayName: a.displayName,
          claimedBy: claim?.workflowId ?? null,
          claimedByName: claim ? db.workflows.find((y) => y.workflowId === claim.workflowId)?.workflowName ?? null : null,
          usage: attributeUsage(db, w.entityName, a.attributeName),
        };
      }),
  };
}

function createStatusAttribute(db: MockDb, w: WorkflowRow, body: Record<string, unknown>) {
  requireReason(body);
  const studyId = Number(body.studyId);
  const attributeName = str(body.attributeName).trim();
  const displayName = str(body.displayName).trim() || attributeName;
  const dataType = str(body.dataType) || 'text';
  if (!study(db, studyId)) fail(404, null, `study ${studyId} not found`);
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(attributeName)) fail(400, null, 'attributeName must match ^[a-zA-Z_][a-zA-Z0-9_]*$');
  failOnDataAttribute(db, w.entityName, attributeName);
  const catalogued = db.attributeMaster.find((m) => m.attributeName === attributeName);
  if (catalogued && catalogued.dataType !== dataType) {
    fail(409, 'ATTRIBUTE_TYPE_MISMATCH', 'type mismatch', {
      attributeName,
      existingDataType: catalogued.dataType,
      message: `"${attributeName}" is already catalogued as ${catalogued.dataType}.`,
    });
  }
  if (!catalogued) db.attributeMaster.push({ attributeName, dataType });
  const existing = db.studyAttributes.find(
    (a) => a.studyId === studyId && a.entity === w.entityName && a.attributeName === attributeName,
  );
  if (existing) existing.displayName = displayName;
  const row = existing ?? { studyAttributeId: nextId(), studyId, entity: w.entityName, attributeName, displayName };
  if (!existing) db.studyAttributes.push(row);
  return {
    msg: existing ? 'Attribute relabelled' : 'Attribute created',
    id: row.studyAttributeId,
    created: !existing,
    studyId,
    entityName: w.entityName,
    attributeName,
    displayName,
    dataType: catalogued?.dataType ?? dataType,
  };
}

function addAssignment(db: MockDb, w: WorkflowRow, body: Record<string, unknown>, user: string) {
  requireReason(body);
  if (w.workflowState === 'Retired') fail(409, 'WORKFLOW_RETIRED', 'retired', { message: 'A retired workflow takes no new assignments.' });
  const studyId = Number(body.studyId);
  const statusAttributeName = str(body.statusAttributeName).trim();
  if (!study(db, studyId)) fail(404, null, `study ${studyId} not found`);
  if (assignmentsOf(db, w.workflowId).some((a) => a.studyId === studyId)) {
    fail(409, 'ASSIGNMENT_CONFLICT', 'already assigned', { message: `Study ${studyId} is already assigned to this workflow.` });
  }
  const covering = assertBindingAllowed(db, w, studyId, statusAttributeName, null);

  const row: AssignmentRow = {
    workflowAssignmentId: nextId(),
    workflowId: w.workflowId,
    studyId,
    statusAttributeName,
    dateCreated: now(),
    createdBy: user,
  };
  db.assignments.push(row);
  // Empty by construction now; kept so the response shape does not change.
  return {
    msg: 'Study assigned',
    id: row.workflowAssignmentId,
    unresolvedFields: [],
    worklists: covering.map((wl) => wl.worklistName),
  };
}

/** PATCH: the same assignment under another attribute, while no record holds a status (as the API's). */
function changeAssignmentAttribute(db: MockDb, w: WorkflowRow, a: AssignmentRow, body: Record<string, unknown>) {
  requireReason(body);
  if (w.workflowState === 'Retired') fail(409, 'WORKFLOW_RETIRED', 'retired', { message: 'A retired workflow\'s assignments cannot be rebound.' });
  const statusAttributeName = str(body.statusAttributeName).trim();
  if (!statusAttributeName) fail(400, null, 'statusAttributeName is required');
  const previous = a.statusAttributeName;
  if (previous === statusAttributeName) fail(400, null, `Study ${a.studyId} already keeps its status in '${statusAttributeName}'.`);
  const count = holdings(db, w).filter((h) => h.assignment === a).reduce((n, h) => n + h.count, 0);
  if (count) fail(409, 'ASSIGNMENT_IN_USE', 'in use', { count, assignmentId: a.workflowAssignmentId, studyId: a.studyId });
  const covering = assertBindingAllowed(db, w, a.studyId, statusAttributeName, a);
  a.statusAttributeName = statusAttributeName;
  return {
    msg: `Study ${a.studyId} now keeps its status in '${statusAttributeName}'`,
    assignmentId: a.workflowAssignmentId,
    statusAttributeName,
    previousStatusAttributeName: previous,
    worklists: covering.map((wl) => wl.worklistName),
  };
}

/**
 * Every check a (study, status attribute) binding passes, for a new
 * assignment or one being rebound (`changing`, left out of the collision
 * check and replaced in the consistency check). The worklists that will cover
 * the study, as the API's `assertBindingAllowed`.
 */
function assertBindingAllowed(db: MockDb, w: WorkflowRow, studyId: number, statusAttributeName: string, changing: AssignmentRow | null) {
  if (!studyDefines(db, studyId, w.entityName, statusAttributeName)) {
    fail(400, null, `study ${studyId} does not define '${statusAttributeName}' on ${w.entityName}`);
  }
  failOnDataAttribute(db, w.entityName, statusAttributeName);
  // (study, entity, status attribute) collision, under the study's advisory lock.
  const claim = db.assignments.find((a) =>
    a !== changing && a.studyId === studyId && a.statusAttributeName === statusAttributeName
    && db.workflows.find((x) => x.workflowId === a.workflowId)?.entityName === w.entityName);
  if (claim) fail(409, 'ASSIGNMENT_CONFLICT', 'claimed', { claimedBy: claim.workflowId });

  // The worklists apply to the study only if it defines every attribute they
  // read, as a field or in a SYSTEM worklist's row filter
  // (`assignments.fetchMissingWorklistAttributes`).
  // The study joins the worklists working with its status attribute, and
  // those naming none: the attribute decides.
  const covering = worklistsOf(db, w.workflowId)
    .filter((wl) => !wl.statusAttributeName || wl.statusAttributeName === statusAttributeName);

  // STATUS_ATTRIBUTE_MISMATCH first, as the API does.
  failOnStatusMismatch(
    db,
    worklistsOf(db, w.workflowId).map((wl) => ({
      name: wl.worklistName,
      worklistType: wl.worklistType,
      fields: wl.fields,
      filters: wl.filters.map((x) => ({ ...x, role: null })),
      statusAttributeName: wl.statusAttributeName ?? null,
    })),
    changing
      ? assignmentsOf(db, w.workflowId).map((a) => (a === changing ? { ...a, statusAttributeName } : a))
      : [...assignmentsOf(db, w.workflowId), { workflowAssignmentId: 0, workflowId: w.workflowId, studyId, statusAttributeName, dateCreated: '', createdBy: '' }],
  );

  const used = new Map<string, Set<string>>();
  for (const wl of covering) {
    const reads = [
      ...wl.fields.filter((f) => f.fieldSource === 'ENTITY_ATTRIBUTE'),
      ...(wl.worklistType === 'SYSTEM' ? wl.filters.filter((f) => f.fieldSource === 'ENTITY_ATTRIBUTE') : []),
    ];
    for (const f of reads) used.set(f.fieldName, (used.get(f.fieldName) ?? new Set()).add(wl.worklistName));
  }
  const missingAttributes = [...used.entries()]
    .filter(([name]) => !studyDefines(db, studyId, w.entityName, name))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([attributeName, names]) => ({ attributeName, worklists: [...names].sort() }));
  if (missingAttributes.length) {
    fail(409, 'ATTRIBUTES_MISSING', 'attributes missing', {
      message: `Study ${studyId} does not define ${missingAttributes.map((m) => `'${m.attributeName}'`).join(', ')} on ${w.entityName}, `
        + 'so the worklists cannot apply to this study. Define the attribute(s) for the study, or remove them from the worklists, then assign it.',
      studyId,
      missingAttributes,
    });
  }
  return covering;
}

/* ------------------------------------------------------------------ */
/* Runtime engine                                                     */
/* ------------------------------------------------------------------ */

interface Caller { userName: string; roleId: number; userId: string; fullName: string }

function callerOf(db: MockDb, req: MockRequest): Caller {
  const u = db.users.find((x) => x.userName === req.user.userName);
  return {
    userName: req.user.userName,
    roleId: req.user.roleId,
    userId: String(u?.userId ?? ''),
    fullName: u?.fullName ?? req.user.userName,
  };
}

/** The right-hand side of a predicate: the caller's own value, or the authored literal. */
const valueFor = (caller: Caller, f: Pick<FilterRow, 'valueSource' | 'valueLiteral'>) =>
  f.valueSource === 'LITERAL' ? f.valueLiteral?.trim() ?? ''
    : f.valueSource === 'CURRENT_USER_ID' ? caller.userId
      : f.valueSource === 'CURRENT_USER_FULLNAME' ? caller.fullName
        : caller.userName;

/**
 * Workflow states whose queues can actually be opened. Mirrors RUNTIME_STATES
 * in the API: Inactive is absent, which is what makes pausing close every
 * queue of the workflow at once rather than by a rule per endpoint.
 */
const RUNTIME_STATES: WorkflowState[] = ['Active', 'Retired'];

/** Access: the worklist exists, is active, its workflow is live, and the role may open it. */
function openWorklist(db: MockDb, req: MockRequest, id: number) {
  const wl = db.worklists.find((x) => x.worklistId === id);
  if (!wl) fail(404, null, `worklist ${id} not found`);
  const w = db.workflows.find((x) => x.workflowId === wl.workflowId)!;

  // A pause is answered before the 404 below. Everything else RUNTIME_STATES
  // excludes is a queue the caller was never shown, so it reads as "not
  // found"; a pause is a reversible act on a queue they were working in, and
  // saying so is the only answer that tells them what to do about it.
  if (w.workflowState === 'Inactive' && wl.roleIds.includes(req.user.roleId)) {
    fail(409, 'WORKFLOW_INACTIVE', 'state', {
      message: `Workflow '${w.workflowName}' is paused. Its queues stay closed until it is set back to Active.`,
    });
  }
  if (!RUNTIME_STATES.includes(w.workflowState) || !wl.isActive || !wl.roleIds.includes(req.user.roleId)) {
    // Indistinguishable from not existing, so a role cannot probe queue ids.
    fail(404, null, `worklist ${id} not found`);
  }
  return { wl, w };
}

function scopeAssignment(db: MockDb, wl: WorklistRow, studyId: number | null) {
  const all = assignmentsFor(db, wl);
  if (studyId === null) return all.length === 1 ? all[0] : null;
  const a = all.find((x) => x.studyId === studyId);
  if (!a) fail(404, null, `Study ${studyId} is not in the scope of this worklist.`);
  return a;
}

/** The predicates in force for this caller: every all-role row plus the caller's own. */
const filtersFor = (wl: WorklistRow, roleId: number) =>
  wl.filters.filter((f) => f.roleId === null || f.roleId === roleId);

/**
 * Row filters, fail-closed. An ENTITY_ATTRIBUTE predicate on an attribute the
 * study does not define yields nothing for that study rather than being
 * skipped; attribute comparisons are EXISTS / NOT EXISTS, so a NOT_EQ keeps
 * records that have no row for the attribute yet.
 */
function passesFilters(db: MockDb, wl: WorklistRow, entity: string, studyId: number, r: RecordRow, caller: Caller) {
  for (const f of filtersFor(wl, caller.roleId)) {
    if (f.fieldSource === 'ENTITY_ATTRIBUTE' && !studyDefines(db, studyId, entity, f.fieldName)) return false;
    const raw = f.fieldSource === 'ENTITY_COLUMN' ? r.columns[f.fieldName] : r.attrs[f.fieldName];
    const has = raw !== undefined && raw !== '';
    const v = valueFor(caller, f);
    switch (f.operator) {
      case 'EQ': if (!(has && raw === v)) return false; break;
      case 'NOT_EQ': if (has && raw === v) return false; break;
      case 'IN': if (!(has && raw.split(',').map((x) => x.trim()).includes(v))) return false; break;
      case 'IS_NOT_EMPTY': if (!has) return false; break;
    }
  }
  return true;
}

/** The workflow's initial status, or null when it has none. */
function initialStatusOf(db: MockDb, workflowId: number) {
  return statusesOf(db, workflowId).find((s) => s.isInitial) ?? null;
}

/**
 * Auto-entry: a record of an assigned study that the workflow does not hold
 * sits at the initial status without a row being written for it, so it is in
 * the queue as soon as it exists. Mirrors `resolveLegalScope` in the API —
 * Active, SYSTEM, and this queue lists the initial status.
 */
function autoEntryOn(db: MockDb, wl: WorklistRow, w: WorkflowRow) {
  const initial = initialStatusOf(db, w.workflowId);
  return w.workflowState === 'Active'
    && wl.worklistType === 'SYSTEM'
    && initial !== null
    && wl.statusIds.includes(initial.workflowStatusId);
}

/**
 * The status a record reads as under an assignment: the stored one when the
 * workflow holds it, the initial status when auto-entry covers it, else null.
 * A value that is not a status of this workflow does not put the record in it.
 */
function effectiveStatusId(db: MockDb, wl: WorklistRow, w: WorkflowRow, a: AssignmentRow, r: RecordRow): number | null {
  const stored = r.attrs[a.statusAttributeName];
  const held = stored !== undefined
    && statusesOf(db, w.workflowId).some((s) => String(s.workflowStatusId) === stored);
  if (held) return Number(stored);
  return autoEntryOn(db, wl, w) ? initialStatusOf(db, w.workflowId)!.workflowStatusId : null;
}

/** The legal anchor set: scope ∩ queue ∩ row filters. Every runtime read goes through it. */
function legalRecords(db: MockDb, wl: WorklistRow, w: WorkflowRow, a: AssignmentRow, caller: Caller) {
  return recordsOf(db, w.entityName).filter((r) => {
    if (r.studyId !== a.studyId) return false;
    const status = effectiveStatusId(db, wl, w, a, r);
    return status !== null
      && wl.statusIds.includes(status)
      && passesFilters(db, wl, w.entityName, a.studyId, r, caller);
  });
}

function narrowedPhrases(wl: WorklistRow, caller: Caller) {
  const verb = { EQ: 'is', NOT_EQ: 'is not', IN: 'includes', IS_NOT_EMPTY: 'is set' } as const;
  const who = {
    CURRENT_USER_NAME: 'your username',
    CURRENT_USER_ID: 'your user id',
    CURRENT_USER_FULLNAME: 'your full name',
  } as const;
  // A literal is named outright: it is the same narrowing for everyone, so
  // there is nothing to keep back by calling it "a fixed value".
  const rhs = (f: FilterRow) =>
    f.valueSource === 'LITERAL' ? `“${f.valueLiteral?.trim() ?? ''}”`
      : f.valueSource ? who[f.valueSource] : null;
  return filtersFor(wl, caller.roleId).map((f) => {
    const value = rhs(f);
    return `${f.fieldName} ${verb[f.operator]}${value ? ` ${value}` : ''}`;
  });
}

function resolveColumns(db: MockDb, wl: WorklistRow, w: WorkflowRow, studyId: number): WorklistColumn[] {
  return [...wl.fields].sort((a, b) => a.displayOrder - b.displayOrder).map((f) => ({
    fieldName: f.fieldName,
    fieldSource: f.fieldSource,
    displayName: f.displayName?.trim() || db.studyAttributes.find(
      (a) => a.studyId === studyId && a.entity === w.entityName && a.attributeName === f.fieldName,
    )?.displayName || f.fieldName,
    displayOrder: f.displayOrder,
    isVisible: f.isVisible,
    isFilter: f.isFilter,
    isSortable: f.isSortable,
    filterType: f.filterType ?? derivedType(dataTypeOf(db, w.entityName, f)),
    isAvailable: f.fieldSource === 'ENTITY_COLUMN' || studyDefines(db, studyId, w.entityName, f.fieldName),
  }));
}

/** A status attribute stores the id; the resolved-columns response shows the name (§2). */
function valuesOf(db: MockDb, columns: WorklistColumn[], r: RecordRow): Record<string, CellValue> {
  const statusAttrNames = new Set(db.assignments.map((a) => a.statusAttributeName));
  const out: Record<string, CellValue> = {};
  for (const c of columns) {
    if (!c.isAvailable) {
      out[c.fieldName] = null;
      continue;
    }
    const raw = c.fieldSource === 'ENTITY_COLUMN' ? r.columns[c.fieldName] : r.attrs[c.fieldName];
    out[c.fieldName] = raw === undefined
      ? null
      : statusAttrNames.has(c.fieldName)
        ? db.statuses.find((s) => String(s.workflowStatusId) === raw)?.statusName ?? raw
        : raw;
  }
  return out;
}

function requireHandler(wl: WorklistRow) {
  if (wl.worklistType === 'CUSTOM' && !(wl.handlerName && HANDLER_REGISTRY[wl.handlerName])) {
    fail(400, null, `CUSTOM handler '${wl.handlerName}' is not registered in this environment`);
  }
}

function applyQuery(
  rows: RecordRow[],
  columns: WorklistColumn[],
  q: URLSearchParams,
  statusOf: (r: RecordRow) => string | null,
  { allowStatus }: { allowStatus: boolean },
) {
  // filters[key]=value — keys must be isFilter fields; an unavailable one is a 400.
  let out = rows;
  for (const [key, value] of q.entries()) {
    const m = /^filters\[(.+)\]$/.exec(key);
    if (!m || !value.trim()) continue;
    const name = m[1];
    if (name === 'status') {
      if (!allowStatus) fail(400, null, 'status is not filterable here');
      const names = value.split(',').map((x) => x.trim());
      out = out.filter((r) => names.includes(statusOf(r) ?? ''));
      continue;
    }
    const col = columns.find((c) => c.fieldName === name);
    if (!col || !col.isFilter) fail(400, null, `'${name}' is not a filter of this worklist`);
    if (!col.isAvailable) fail(400, null, `'${name}' is not defined for this study, so it cannot be filtered`);
    const needle = value.trim().toLowerCase();
    out = out.filter((r) => {
      const raw = (col.fieldSource === 'ENTITY_COLUMN' ? r.columns[name] : r.attrs[name]) ?? '';
      return col.filterType === 'text' ? raw.toLowerCase().includes(needle) : raw.toLowerCase() === needle;
    });
  }
  const sortBy = q.get('sortBy') ?? 'recordId';
  const dir = q.get('sortOrder') === 'desc' ? -1 : 1;
  if (sortBy !== 'recordId' && sortBy !== 'status') {
    const col = columns.find((c) => c.fieldName === sortBy);
    if (!col || !col.isVisible) fail(400, null, `cannot sort by '${sortBy}'`);
    if (!col.isAvailable) fail(400, null, `'${sortBy}' is not defined for this study, so it cannot be sorted`);
  }
  if (sortBy === 'status' && !allowStatus) fail(400, null, 'status is not sortable here');
  const key = (r: RecordRow): string | number =>
    sortBy === 'recordId'
      ? r.id
      : sortBy === 'status'
        ? statusOf(r) ?? ''
        : (columns.find((c) => c.fieldName === sortBy)!.fieldSource === 'ENTITY_COLUMN' ? r.columns[sortBy] : r.attrs[sortBy]) ?? '';
  out = [...out].sort((a, b) => {
    const x = key(a);
    const y = key(b);
    return dir * (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y)));
  });
  const page = Math.max(1, Number(q.get('page')) || 1);
  const count = Math.min(500, Math.max(1, Number(q.get('count')) || 50));
  return { totalCount: out.length, page, count, data: out.slice((page - 1) * count, page * count) };
}

/** Name of a status id, or of the record's stored status when none is given. */
function statusNameOf(db: MockDb, a: AssignmentRow, r: RecordRow, statusId?: number | null) {
  const v = statusId === undefined ? r.attrs[a.statusAttributeName] : (statusId === null ? undefined : String(statusId));
  return v === undefined ? null : db.statuses.find((s) => String(s.workflowStatusId) === v)?.statusName ?? null;
}

function myWorklists(db: MockDb, req: MockRequest) {
  const caller = callerOf(db, req);
  const data = db.worklists
    .filter((wl) => wl.isActive && wl.roleIds.includes(req.user.roleId))
    .map((wl) => ({ wl, w: db.workflows.find((x) => x.workflowId === wl.workflowId)! }))
    // A paused workflow contributes no queue: it leaves "my queues" entirely
    // rather than sitting there unopenable.
    .filter(({ w }) => RUNTIME_STATES.includes(w.workflowState))
    .map(({ wl, w }) => {
      const studies = assignmentsFor(db, wl).map((a) => ({
        studyId: a.studyId,
        studyName: study(db, a.studyId)?.shortName ?? null,
        count: wl.worklistType === 'CUSTOM' ? 0 : legalRecords(db, wl, w, a, caller).length,
      }));
      return {
        worklistId: wl.worklistId,
        worklistName: wl.worklistName,
        entityName: w.entityName,
        worklistType: wl.worklistType,
        worklistStatusAttribute: wl.statusAttributeName ?? null,
        workflowId: w.workflowId,
        workflowName: w.workflowName,
        workflowState: w.workflowState,
        statuses: wl.statusIds.map((id) => db.statuses.find((s) => s.workflowStatusId === id)?.statusName ?? ''),
        studies,
        totalCount: studies.reduce((n, s) => n + s.count, 0),
      };
    });
  return { data };
}

function worklistDetail(db: MockDb, req: MockRequest, id: number) {
  const { wl, w } = openWorklist(db, req, id);
  const caller = callerOf(db, req);
  const studyParam = Number(req.query.get('studyId')) || null;
  const a = scopeAssignment(db, wl, studyParam);
  const statuses = statusesOf(db, w.workflowId);
  const nameOf = (sid: number | null) => (sid === null ? null : statuses.find((s) => s.workflowStatusId === sid)?.statusName ?? '');
  return {
    worklistId: wl.worklistId,
    worklistName: wl.worklistName,
    entityName: w.entityName,
    worklistType: wl.worklistType,
    handlerName: wl.handlerName,
    isActive: wl.isActive,
    worklistStatusAttribute: wl.statusAttributeName ?? null,
    workflowId: w.workflowId,
    workflowName: w.workflowName,
    workflowState: w.workflowState,
    statuses: wl.statusIds.map((sid) => ({ id: sid, name: nameOf(sid) ?? '' })),
    studies: assignmentsFor(db, wl).map((x) => ({
      studyId: x.studyId,
      studyName: study(db, x.studyId)?.shortName ?? null,
      studyIdentifier: study(db, x.studyId)?.studyIdentifier ?? null,
    })),
    narrowedBy: narrowedPhrases(wl, caller),
    transitions: transitionsOf(db, w.workflowId)
      .filter((t) => t.roleIds.includes(req.user.roleId))
      // A retired workflow takes no new records (§6.1).
      .filter((t) => !(w.workflowState === 'Retired' && t.fromStatusId === null))
      .map((t) => ({
        transitionId: t.workflowTransitionId,
        transitionName: t.transitionName,
        fromStatus: nameOf(t.fromStatusId),
        toStatus: nameOf(t.toStatusId) ?? '',
        requiresApproval: t.requiresApproval,
      })),
    studyId: a?.studyId ?? null,
    requiresStudySelection: a === null,
    statusAttributeName: a?.statusAttributeName,
    columns: a ? resolveColumns(db, wl, w, a.studyId) : null,
  };
}

function worklistRecords(db: MockDb, req: MockRequest, id: number) {
  const { wl, w } = openWorklist(db, req, id);
  requireHandler(wl);
  const a = scopeAssignment(db, wl, Number(req.query.get('studyId')) || null);
  if (!a) fail(400, null, 'studyId is required for a worklist spanning several studies');
  const caller = callerOf(db, req);
  const columns = resolveColumns(db, wl, w, a.studyId);
  const statusOf = (r: RecordRow) => effectiveStatusId(db, wl, w, a, r);
  /*
   * One row per record id, as the API does. The mock's records are keyed by
   * `id` so duplicates are not normally possible, but the real entity tables
   * do not all enforce their pk (icorev5 `accession` repeats `accession_id`),
   * and the dev app has to be able to render the flag.
   *
   * Deduped before paging, not after: otherwise the total would count rows the
   * grid never shows and a page would come back short.
   */
  const pool = legalRecords(db, wl, w, a, caller);
  const sharing = new Map<number, number>();
  for (const r of pool) sharing.set(r.id, (sharing.get(r.id) ?? 0) + 1);
  const listed = new Set<number>();
  const deduped = pool.filter((r) => (listed.has(r.id) ? false : (listed.add(r.id), true)));

  const result = applyQuery(deduped, columns, req.query,
    (r) => statusNameOf(db, a, r, statusOf(r)), { allowStatus: true });
  const data: QueueRow[] = result.data.map((r) => ({
    recordId: r.id,
    status: { id: statusOf(r)!, name: statusNameOf(db, a, r, statusOf(r)) },
    values: valuesOf(db, columns, r),
    ...((sharing.get(r.id) ?? 1) > 1 ? { duplicateRows: sharing.get(r.id) } : {}),
  }));
  return { studyId: a.studyId, columns, ...result, data };
}

function entryCandidates(db: MockDb, req: MockRequest, id: number) {
  const { wl, w } = openWorklist(db, req, id);
  requireHandler(wl);
  const a = scopeAssignment(db, wl, Number(req.query.get('studyId')) || null);
  if (!a) fail(400, null, 'studyId is required for a worklist spanning several studies');
  const columns = resolveColumns(db, wl, w, a.studyId);
  // LEFT JOIN … WHERE status row IS NULL (§3): in scope, not yet entered.
  const pool = recordsOf(db, w.entityName).filter((r) => r.studyId === a.studyId && r.attrs[a.statusAttributeName] === undefined);
  const result = applyQuery(pool, columns, req.query, () => null, { allowStatus: false });
  const statuses = statusesOf(db, w.workflowId);
  return {
    studyId: a.studyId,
    statusAttributeName: a.statusAttributeName,
    entryTransitions: w.workflowState === 'Retired' ? [] : transitionsOf(db, w.workflowId)
      .filter((t) => t.fromStatusId === null && t.roleIds.includes(req.user.roleId))
      .map((t) => ({
        transitionId: t.workflowTransitionId,
        transitionName: t.transitionName,
        toStatusId: t.toStatusId,
        toStatus: statuses.find((s) => s.workflowStatusId === t.toStatusId)?.statusName ?? '',
        requiresApproval: t.requiresApproval,
      })),
    columns,
    ...result,
    data: result.data.map((r) => ({ recordId: r.id, values: valuesOf(db, columns, r) })),
  };
}

/** A record the caller may see in this worklist, across its studies, or 404. */
function legalRecord(db: MockDb, req: MockRequest, wl: WorklistRow, w: WorkflowRow, recordId: number) {
  const caller = callerOf(db, req);
  const studyParam = Number(req.query.get('studyId')) || null;
  for (const a of assignmentsFor(db, wl)) {
    if (studyParam !== null && a.studyId !== studyParam) continue;
    const r = legalRecords(db, wl, w, a, caller).find((x) => x.id === recordId);
    if (r) return { r, a };
  }
  return fail(404, null, `record ${recordId} is not in this worklist for you`);
}

function recordDetail(db: MockDb, req: MockRequest, id: number, recordId: number) {
  const { wl, w } = openWorklist(db, req, id);
  const { r, a } = legalRecord(db, req, wl, w, recordId);
  const columns = wl.worklistType === 'CUSTOM' ? [] : resolveColumns(db, wl, w, a.studyId);
  // legalRecord only returns records the queue shows, so this is never null.
  const current = effectiveStatusId(db, wl, w, a, r)!;
  const statuses = statusesOf(db, w.workflowId);
  return {
    recordId: r.id,
    studyId: a.studyId,
    entityName: w.entityName,
    status: { id: current, name: statusNameOf(db, a, r, current) },
    columns,
    values: valuesOf(db, columns, r),
    // from-status match ∩ transition_role
    availableTransitions: transitionsOf(db, w.workflowId)
      .filter((t) => t.fromStatusId === current && t.roleIds.includes(req.user.roleId))
      .map((t) => ({
        transitionId: t.workflowTransitionId,
        transitionName: t.transitionName,
        toStatusId: t.toStatusId,
        toStatus: statuses.find((s) => s.workflowStatusId === t.toStatusId)?.statusName ?? '',
        requiresApproval: t.requiresApproval,
      })),
  };
}

function recordHistory(db: MockDb, req: MockRequest, id: number, recordId: number) {
  const { wl, w } = openWorklist(db, req, id);
  const { a } = legalRecord(db, req, wl, w, recordId);
  const name = (v: string | null) => (v === null ? null : db.statuses.find((s) => String(s.workflowStatusId) === v)?.statusName ?? v);
  const data: HistoryEntry[] = db.audit
    .filter((x) => x.entity === w.entityName && x.recordId === recordId && x.attributeName === a.statusAttributeName)
    .sort((x, y) => x.dateChanged.localeCompare(y.dateChanged))
    .map((x) => ({
      dateChanged: x.dateChanged,
      changedBy: x.changedBy,
      action: x.fromValue === null ? 'ENTERED' : x.toValue === null ? 'REMOVED' : 'CHANGED',
      fromStatus: name(x.fromValue),
      toStatus: name(x.toValue),
      changeReasonDetail: x.changeReasonDetail,
    }));
  return { recordId, studyId: a.studyId, statusAttributeName: a.statusAttributeName, data };
}

/**
 * `POST /worklists/:id/transitions`. Every record is re-checked against the
 * legal set and its from-status inside the "transaction"; a refusal is a
 * per-record result, not a failed request.
 */
function runTransition(db: MockDb, req: MockRequest, id: number) {
  const { wl, w } = openWorklist(db, req, id);
  const body = req.body;
  const reason = requireReason(body);
  const recordIds = Array.isArray(body.recordIds) ? (body.recordIds as unknown[]).map(Number) : [];
  if (recordIds.length === 0) fail(400, null, 'recordIds must be a non-empty array');
  if (recordIds.length > 500) fail(400, null, 'at most 500 records per request');
  const t = transitionsOf(db, w.workflowId).find((x) => x.workflowTransitionId === Number(body.transitionId));
  if (!t) fail(404, null, `transition ${body.transitionId} not found in this workflow`);
  if (!t.roleIds.includes(req.user.roleId)) {
    throw new MockHttpError(403, { code: 'INDX007', description: 'Access denied :: your role may not run this transition', locked: false });
  }
  if (t.fromStatusId === null && w.workflowState === 'Retired') {
    fail(409, 'WORKFLOW_RETIRED', 'retired', { message: 'A retired workflow accepts no new records.' });
  }
  if (t.requiresApproval && body.confirm !== true) {
    fail(409, 'CONFIRMATION_REQUIRED', 'confirm', { message: `"${t.transitionName}" requires explicit confirmation.` });
  }

  const caller = callerOf(db, req);
  const statuses = statusesOf(db, w.workflowId);
  const toName = statuses.find((s) => s.workflowStatusId === t.toStatusId)?.statusName ?? '';
  const results: TransitionResult[] = recordIds.map((recordId) => {
    for (const a of assignmentsFor(db, wl)) {
      const r = recordsOf(db, w.entityName).find((x) => x.id === recordId && x.studyId === a.studyId);
      if (!r) continue;
      const current = r.attrs[a.statusAttributeName];
      // An auto-entered record has no stored row but is at the initial status,
      // so a transition out of it applies and the write below creates the row.
      const effective = effectiveStatusId(db, wl, w, a, r);
      const inScope = t.fromStatusId === null
        ? current === undefined
        : legalRecords(db, wl, w, a, caller).some((x) => x.id === recordId);
      if (!inScope) {
        return { recordId, ok: false, studyId: a.studyId, code: 'NOT_IN_SCOPE', httpStatus: 404, currentStatus: statusNameOf(db, a, r, effective) };
      }
      const fromOk = t.fromStatusId === null ? current === undefined : effective === t.fromStatusId;
      if (!fromOk) {
        return { recordId, ok: false, studyId: a.studyId, code: 'STATUS_MISMATCH', httpStatus: 409, currentStatus: statusNameOf(db, a, r, effective) };
      }
      // An entry starts from no status, whatever auto-entry showed the record
      // at — as the API reports it, and as the history records it.
      const fromName = t.fromStatusId === null ? null : statusNameOf(db, a, r, effective);
      r.attrs[a.statusAttributeName] = String(t.toStatusId);
      // Stand-in for the trusted write path that records who actioned a
      // record, which the segregation-of-duties filter reads (§10.1).
      if (w.workflowId === 1 && (toName === 'Actionable' || toName === 'Not Actionable')) {
        r.attrs.actioned_by = caller.userName;
      }
      db.audit.push({
        entity: w.entityName,
        recordId,
        attributeName: a.statusAttributeName,
        fromValue: current ?? null,
        toValue: String(t.toStatusId),
        dateChanged: now(),
        changedBy: caller.userName,
        changeReasonDetail: [reason, str(body.comment).trim()].filter(Boolean).join(' — '),
      });
      return { recordId, ok: true, studyId: a.studyId, fromStatus: fromName, toStatus: toName };
    }
    return { recordId, ok: false, code: 'NOT_IN_SCOPE', httpStatus: 404, currentStatus: null };
  });
  return {
    transitionId: t.workflowTransitionId,
    transitionName: t.transitionName,
    toStatus: toName,
    succeeded: results.filter((x) => x.ok).length,
    failed: results.filter((x) => !x.ok).length,
    results,
  };
}

/* ------------------------------------------------------------------ */
/* Router                                                             */
/* ------------------------------------------------------------------ */

type Handler = (req: MockRequest, params: number[], db: MockDb) => MockResponse;
const routes: Array<[string, RegExp, Handler, { admin?: boolean; write?: boolean }]> = [];
const on = (method: string, pattern: string, handler: Handler, opts: { admin?: boolean; write?: boolean } = {}) =>
  routes.push([method, new RegExp(`^${pattern.replace(/:\w+/g, '(\\d+)')}$`), handler, opts]);

/*
 * Studies the workflow's entity reaches — what the assignment picker offers.
 * The mock's entity reach is simply which studies hold records of it, plus
 * the ones that declare attributes on it.
 *
 * `includeAll=true` lists every study instead, each row still flagged with
 * `reachesEntity`, which is the picker's "show all studies" toggle.
 */
on('GET', '/workflows/:id/candidate-studies', (req, p, db) => {
  const workflow = workflowOr404(db, p[0]);
  const term = (req.query.get('searchTerm') ?? '').toLowerCase();
  const includeAll = req.query.get('includeAll') === 'true';
  const records = db.records[workflow.entityName] ?? [];
  const assignedTo = new Map(
    assignmentsOf(db, workflow.workflowId).map((a) => [a.studyId, a.statusAttributeName]),
  );

  const data = db.studies
    .map((s) => ({
      study: s,
      recordCount: records.filter((r) => r.studyId === s.studyId).length,
      attributeCount: db.studyAttributes.filter(
        (sa) => sa.studyId === s.studyId && sa.entity === workflow.entityName,
      ).length,
    }))
    .filter(({ study: s, recordCount, attributeCount }) => {
      if (!recordCount && !attributeCount && !includeAll) return false;
      return (
        !term
        || s.shortName.toLowerCase().includes(term)
        || s.studyIdentifier.toLowerCase().includes(term)
        || String(s.studyId) === term
      );
    })
    .map(({ study: s, recordCount, attributeCount }) => ({
      studyId: s.studyId,
      studyIdentifier: s.studyIdentifier,
      studyName: s.shortName || null,
      recordCount,
      attributeCount,
      reachesEntity: recordCount > 0 || attributeCount > 0,
      assignedStatusAttributeName: assignedTo.get(s.studyId) ?? null,
    }));

  return ok({ entityName: workflow.entityName, includeAll, totalCount: data.length, data });
}, { admin: true });

/* Role picker (stands in for /api/v2/_dev/roles or the BL roles endpoint). */
on('GET', '/_dev/roles', (req, _p, db) => {
  const term = (req.query.get('searchTerm') ?? '').toLowerCase();
  const data = db.roles
    .filter((r) => !term || r.roleName.toLowerCase().includes(term))
    .map((r) => ({ roleId: r.roleId, roleName: r.roleName, roleLabel: r.roleName }))
    .sort((a, b) => a.roleName.localeCompare(b.roleName));
  return ok({ totalCount: data.length, data });
});

/* Identity switcher (stands in for /api/v2/_dev/identities). */
on('GET', '/_dev/identities', (_req, _p, db) => {
  const data = db.userRoles
    .map((ur) => {
      const role = db.roles.find((r) => r.roleId === ur.roleId);
      const user = db.users.find((u) => u.userId === ur.userId);
      return role && user
        ? {
          roleId: role.roleId,
          roleName: role.roleName,
          userMasterId: user.userId,
          userName: user.userName,
          fullName: user.fullName,
        }
        : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => a.roleId - b.roleId);
  return ok({ totalCount: data.length, data });
});

/* Admin family. */
on('GET', '/workflows', (req, _p, db) => ok(listWorkflows(db, req.query)), { admin: true });

/*
 * Entity registry. The mock's whitelist is `db.entityColumns`, and every
 * entity in it has records here, so isAvailable is always true.
 */
on('GET', '/workflows/entities', (_req, _p, db) => ok({
  data: Object.keys(db.entityColumns).map((entityName) => ({
    entityName,
    recordTable: entityName,
    isAvailable: true,
    columns: db.entityColumns[entityName].map((c) => c.name),
  })),
}), { admin: true });
on('POST', '/workflows', (req, _p, db) => ok(createWorkflow(db, req.body, req.user.userName), 201), { admin: true, write: true });
on('POST', '/workflows/import', (req, _p, db) => {
  const document = req.body.document as PortableDocument | undefined;
  if (!document || typeof document !== 'object') fail(400, null, 'document is required');
  const formatVersion = Number(req.body.formatVersion ?? 1);
  const mapping = (req.body.roleMapping ?? {}) as Record<string, string>;
  const entityName = str(req.body.entityName).trim() || document.entityName;
  const mapRole = (r: string) => mapping[r] ?? r;
  const mapped: PortableDocument = {
    ...document,
    entityName,
    transitions: (document.transitions ?? []).map((t) => ({ ...t, roles: (t.roles ?? []).map(mapRole) })),
    worklists: (document.worklists ?? []).map((wl) => ({
      ...wl,
      roles: (wl.roles ?? []).map(mapRole),
      fields: wl.fields ?? [],
      filters: (wl.filters ?? []).map((x) => ({ ...x, role: x.role ? mapRole(x.role) : null })),
    })),
  };
  const known = new Set(db.roles.map((r) => r.roleName));
  const referenced = new Set<string>();
  mapped.transitions.forEach((t) => t.roles.forEach((r) => referenced.add(r)));
  mapped.worklists.forEach((wl) => wl.roles.forEach((r) => referenced.add(r)));
  const missingRoles = [...referenced].filter((r) => !known.has(r));
  const missingHandlers = mapped.worklists
    .filter((wl) => wl.worklistType === 'CUSTOM' && !(wl.handlerName && HANDLER_REGISTRY[wl.handlerName]))
    .map((wl) => wl.handlerName ?? '(none)');
  const nameCollision = db.workflows.some((w) => w.workflowName === mapped.workflowName);
  const errors = documentErrors(db, asDraftShape(mapped)).filter((e) => !/unknown role/.test(e.message));
  const report = {
    valid: !missingRoles.length && !missingHandlers.length && !nameCollision && !errors.length && formatVersion <= 1,
    nameCollision,
    missingRoles,
    missingHandlers,
    formatVersionSupported: formatVersion <= 1,
    entityName,
    errors,
  };
  if (req.body.validateOnly === true) return ok(report);
  if (!report.valid) fail(400, 'INVALID_DOCUMENT', 'import is not valid', { errors: [...errors, ...missingRoles.map((r) => ({ path: 'roles', message: `unknown role '${r}'` }))] });
  const created = createWorkflow(db, { workflowName: mapped.workflowName, entityName, description: mapped.description }, req.user.userName, mapped);
  return ok({ msg: 'Imported as Draft', id: created.id, workflowState: 'Draft', version: 1, report }, 201);
}, { admin: true, write: true });
on('GET', '/workflows/:id', (_r, [id], db) => ok(toDocument(db, workflowOr404(db, id))), { admin: true });
on('PUT', '/workflows/:id', (req, [id], db) =>
  ok(saveDocument(db, workflowOr404(db, id), req.body as unknown as WorkflowDocumentPayload, req.user.userName)), { admin: true, write: true });
on('DELETE', '/workflows/:id', (req, [id], db) => {
  requireReason(req.body);
  const w = workflowOr404(db, id);
  const held = holdings(db, w);
  if (held.length) {
    fail(409, 'WORKFLOW_IN_USE', 'in use', { records: held.map((h) => ({ studyId: h.assignment.studyId, count: h.count })) });
  }
  db.workflows = db.workflows.filter((x) => x.workflowId !== id);
  db.statuses = db.statuses.filter((x) => x.workflowId !== id);
  db.transitions = db.transitions.filter((x) => x.workflowId !== id);
  db.assignments = db.assignments.filter((x) => x.workflowId !== id);
  db.worklists = db.worklists.filter((x) => x.workflowId !== id);
  return ok({ msg: 'Workflow deleted' });
}, { admin: true, write: true });
on('POST', '/workflows/:id/deploy', (req, [id], db) => {
  requireReason(req.body);
  const w = workflowOr404(db, id);
  if (w.workflowState !== 'Draft') fail(409, 'INVALID_STATE', 'state', { message: `Only a Draft can be activated (this one is ${w.workflowState}).` });
  const errors = deployErrors(db, w);
  if (errors.length) invalid(errors);
  w.workflowState = 'Active';
  w.dateModified = now();
  w.modifiedBy = req.user.userName;
  return ok({ msg: 'Activated', workflowState: w.workflowState });
}, { admin: true, write: true });
/*
 * Active -> Inactive: the pause. Nothing is written to the records — the state
 * alone closes every queue of the workflow, because autoEntryOn and the
 * runnable check both gate on Active.
 */
on('POST', '/workflows/:id/deactivate', (req, [id], db) => {
  requireReason(req.body);
  const w = workflowOr404(db, id);
  if (w.workflowState !== 'Active') fail(409, 'INVALID_STATE', 'state', { message: `Only an Active workflow can be paused (this one is ${w.workflowState}).` });
  w.workflowState = 'Inactive';
  w.dateModified = now();
  w.modifiedBy = req.user.userName;
  return ok({ msg: 'Paused', workflowState: w.workflowState });
}, { admin: true, write: true });
/* Inactive -> Active: the resume, re-validated because the document stayed
 * editable while it was paused. */
on('POST', '/workflows/:id/activate', (req, [id], db) => {
  requireReason(req.body);
  const w = workflowOr404(db, id);
  if (w.workflowState !== 'Inactive') fail(409, 'INVALID_STATE', 'state', { message: `Only an Inactive workflow can be resumed (this one is ${w.workflowState}).` });
  const errors = deployErrors(db, w);
  if (errors.length) invalid(errors);
  w.workflowState = 'Active';
  w.dateModified = now();
  w.modifiedBy = req.user.userName;
  return ok({ msg: 'Resumed', workflowState: w.workflowState });
}, { admin: true, write: true });
on('POST', '/workflows/:id/retire', (req, [id], db) => {
  requireReason(req.body);
  const w = workflowOr404(db, id);
  if (w.workflowState !== 'Active' && w.workflowState !== 'Inactive') {
    fail(409, 'INVALID_STATE', 'state', { message: 'Only an Active or Inactive workflow can be retired.' });
  }
  w.workflowState = 'Retired';
  w.dateModified = now();
  w.modifiedBy = req.user.userName;
  return ok({ msg: 'Retired', workflowState: w.workflowState });
}, { admin: true, write: true });
on('GET', '/workflows/:id/assignments', (_r, [id], db) => {
  const w = workflowOr404(db, id);
  const held = holdings(db, w);
  const statusIds = statusesOf(db, w.workflowId).map((x) => String(x.workflowStatusId));
  // Auto-entry needs an Active workflow with an initial status to put records
  // at; otherwise the count would promise a queue nobody can open.
  const autoEnters = w.workflowState === 'Active'
    && statusesOf(db, w.workflowId).some((x) => x.isInitial);
  return ok({
    data: assignmentsOf(db, id).map((a) => ({
      assignmentId: a.workflowAssignmentId,
      studyId: a.studyId,
      studyIdentifier: study(db, a.studyId)?.studyIdentifier ?? null,
      studyName: study(db, a.studyId)?.shortName ?? null,
      statusAttributeName: a.statusAttributeName,
      recordCount: held.filter((h) => h.assignment === a).reduce((n, h) => n + h.count, 0),
      // The negation: in scope, but holding no status of this workflow.
      autoEnteredCount: !autoEnters ? 0 : recordsOf(db, w.entityName).filter((r) => {
        if (r.studyId !== a.studyId) return false;
        const stored = r.attrs[a.statusAttributeName];
        return stored === undefined || !statusIds.includes(stored);
      }).length,
      dateCreated: a.dateCreated,
      createdBy: a.createdBy,
    })),
  });
}, { admin: true });
on('POST', '/workflows/:id/assignments', (req, [id], db) =>
  ok(addAssignment(db, workflowOr404(db, id), req.body, req.user.userName), 201), { admin: true, write: true });
on('PATCH', '/workflows/:id/assignments/:aid', (req, [id, aid], db) => {
  const w = workflowOr404(db, id);
  const a = assignmentsOf(db, id).find((x) => x.workflowAssignmentId === aid);
  if (!a) fail(404, null, `assignment ${aid} not found`);
  return ok(changeAssignmentAttribute(db, w, a, req.body));
}, { admin: true, write: true });
on('DELETE', '/workflows/:id/assignments/:aid', (req, [id, aid], db) => {
  requireReason(req.body);
  const w = workflowOr404(db, id);
  const a = assignmentsOf(db, id).find((x) => x.workflowAssignmentId === aid);
  if (!a) fail(404, null, `assignment ${aid} not found`);
  const count = holdings(db, w).filter((h) => h.assignment === a).reduce((n, h) => n + h.count, 0);
  if (count) fail(409, 'ASSIGNMENT_IN_USE', 'in use', { count });
  db.assignments = db.assignments.filter((x) => x !== a);
  return ok({ msg: 'Assignment removed' });
}, { admin: true, write: true });
on('GET', '/workflows/:id/available-fields', (req, [id], db) => ok(availableFields(db, workflowOr404(db, id), req.query)), { admin: true });
/** The queue preview's rows: a study's first records with the named fields, before any queue narrowing. */
on('GET', '/workflows/:id/sample-records', (req, [id], db) => {
  const workflow = workflowOr404(db, id);
  const studyId = Number(req.query.get('studyId'));
  if (!studyId) fail(400, null, 'studyId is required');
  const names = (key: string) => (req.query.get(key) ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const columns = names('columns');
  const attributes = names('attributes');
  const statusAttributeName = assignmentsOf(db, workflow.workflowId).find((a) => a.studyId === studyId)?.statusAttributeName ?? null;
  const statuses = statusesOf(db, workflow.workflowId);
  const data = recordsOf(db, workflow.entityName)
    .filter((r) => r.studyId === studyId)
    .sort((a, b) => a.id - b.id)
    .slice(0, 5)
    .map((r) => {
      const stored = statusAttributeName ? r.attrs[statusAttributeName] : undefined;
      return {
        recordId: r.id,
        statusName: statuses.find((s) => String(s.workflowStatusId) === stored)?.statusName ?? null,
        columns: Object.fromEntries(columns.map((c) => [c, r.columns[c] ?? null])),
        attributes: Object.fromEntries(attributes.map((n) => [n, r.attrs[n] ?? null])),
      };
    });
  return ok({ studyId, statusAttributeName, data });
}, { admin: true });
on('GET', '/workflows/:id/status-attributes', (req, [id], db) => {
  const w = workflowOr404(db, id);
  // Batch form: one answer keyed by study id, as the API's `studyIds`.
  const many = req.query.get('studyIds');
  if (many) {
    const ids = [...new Set(many.split(',').map(Number))];
    if (ids.some((n) => !Number.isInteger(n) || n <= 0)) fail(400, null, 'studyIds must be positive integers');
    return ok({ data: Object.fromEntries(ids.map((sid) => [sid, statusAttributeCandidates(db, w, sid).data])) });
  }
  const studyId = Number(req.query.get('studyId'));
  if (!studyId) fail(400, null, 'studyId is required');
  return ok(statusAttributeCandidates(db, w, studyId));
}, { admin: true });
on('POST', '/workflows/:id/status-attributes', (req, [id], db) =>
  ok(createStatusAttribute(db, workflowOr404(db, id), req.body), 201), { admin: true, write: true });
on('GET', '/workflows/:id/export', (req, [id], db) => ok({
  formatVersion: 1,
  sourceEnvironment: 'mock',
  exportedAt: now(),
  exportedBy: req.user.userName,
  document: toPortable(toDocument(db, workflowOr404(db, id))),
}), { admin: true });

/* End-user family. */
on('GET', '/worklists', (req, _p, db) => ok(myWorklists(db, req)));
on('GET', '/worklists/:id', (req, [id], db) => ok(worklistDetail(db, req, id)));
on('GET', '/worklists/:id/records', (req, [id], db) => ok(worklistRecords(db, req, id)));
on('GET', '/worklists/:id/entry-candidates', (req, [id], db) => ok(entryCandidates(db, req, id)));
on('GET', '/worklists/:id/records/:rid', (req, [id, rid], db) => ok(recordDetail(db, req, id, rid)));
on('GET', '/worklists/:id/records/:rid/history', (req, [id, rid], db) => ok(recordHistory(db, req, id, rid)));
on('POST', '/worklists/:id/transitions', (req, [id], db) => ok(runTransition(db, req, id)), { write: true });

export function handle(req: MockRequest): MockResponse {
  const db = getDb();
  for (const [method, pattern, handler, opts] of routes) {
    if (method !== req.method) continue;
    const m = pattern.exec(req.path);
    if (!m) continue;
    if (opts.admin) requireAdmin(req);
    // Work on a copy so a refused write leaves nothing half-applied, the way
    // the real service's transaction would roll back.
    const snapshot = opts.write ? JSON.stringify(db) : null;
    try {
      const res = handler(req, m.slice(1).map(Number), db);
      if (opts.write) persist();
      return res;
    } catch (err) {
      if (snapshot) Object.assign(db, JSON.parse(snapshot) as MockDb);
      throw err;
    }
  }
  fail(404, null, `no route for ${req.method} ${req.path}`);
}
