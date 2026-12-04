const path = require('path');
const { seqInst } = require(path.resolve(__dirname, '../../../../db/sequelize'));
const { resolveEntity, studyScope } = require('./entityRegistry');
const { countAutoEnteredRecords } = require('./assignments');

const SELECT = () => ({ type: seqInst.QueryTypes.SELECT });

/* ===================================================================== */
/* Loading                                                               */
/* ===================================================================== */

async function fetchWorkflowRow(workflowId, { transaction, lock } = {}) {
  const rows = await seqInst.query(
    `SELECT workflow_id AS "workflowId", workflow_name AS "workflowName", entity_name AS "entityName", description,
            workflow_state AS "workflowState", version,
            date_created AS "dateCreated", created_by AS "createdBy",
            date_modified AS "dateModified", modified_by AS "modifiedBy"
       FROM workflows WHERE workflow_id = :workflowId AND is_deleted = 0 ${lock ? 'FOR UPDATE' : ''}`,
    { ...SELECT(), replacements: { workflowId }, transaction }
  );
  return rows[0] ? { ...rows[0], workflowId: Number(rows[0].workflowId) } : null;
}

/**
 * Loads the full workflow document with surrogate IDs attached (`id` on each
 * status/transition/worklist/field/filter). Statuses and roles are referenced
 * by name.
 */
async function loadDocument(workflowId, { transaction, lock } = {}) {
  const wf = await fetchWorkflowRow(workflowId, { transaction, lock });
  if (!wf) return null;
  const opts = { ...SELECT(), replacements: { workflowId }, transaction };

  const statuses = await seqInst.query(
    `SELECT workflow_status_id AS id, status_name AS name, status_stage AS stage, sequence_order AS "sequenceOrder",
            is_initial AS "isInitial", is_final AS "isFinal"
       FROM workflow_status WHERE workflow_id = :workflowId AND is_deleted = 0
      ORDER BY sequence_order, workflow_status_id`, opts);
  const statusName = new Map(statuses.map((s) => [String(s.id), s.name]));

  const transitions = await seqInst.query(
    `SELECT workflow_transition_id AS id, transition_name AS name, from_status_id AS "fromStatusId",
            to_status_id AS "toStatusId", requires_approval AS "requiresApproval"
       FROM workflow_transition WHERE workflow_id = :workflowId AND is_deleted = 0
      ORDER BY workflow_transition_id`, opts);
  const transitionRoles = await seqInst.query(
    `SELECT tr.workflow_transition_id AS "transitionId", r.role_name AS "roleName"
       FROM transition_role tr
       JOIN workflow_transition t ON t.workflow_transition_id = tr.workflow_transition_id AND t.is_deleted = 0
       JOIN role r ON r.role_id = tr.role_id
      WHERE t.workflow_id = :workflowId AND tr.is_deleted = 0
      ORDER BY r.role_name`, opts);

  const worklists = await seqInst.query(
    `SELECT worklist_id AS id, worklist_name AS name,
            worklist_type AS "worklistType", handler_name AS "handlerName", is_active AS "isActive",
            status_attribute_name AS "statusAttributeName"
       FROM worklist WHERE workflow_id = :workflowId AND is_deleted = 0
      ORDER BY worklist_id`, opts);
  const worklistStatuses = await seqInst.query(
    `SELECT ws.worklist_id AS "worklistId", ws.workflow_status_id AS "statusId"
       FROM worklist_status ws
       JOIN worklist w ON w.worklist_id = ws.worklist_id AND w.is_deleted = 0
       JOIN workflow_status s ON s.workflow_status_id = ws.workflow_status_id
      WHERE w.workflow_id = :workflowId AND ws.is_deleted = 0
      ORDER BY s.sequence_order, ws.worklist_status_id`, opts);
  const worklistRoles = await seqInst.query(
    `SELECT wr.worklist_id AS "worklistId", r.role_name AS "roleName"
       FROM worklist_role wr
       JOIN worklist w ON w.worklist_id = wr.worklist_id AND w.is_deleted = 0
       JOIN role r ON r.role_id = wr.role_id
      WHERE w.workflow_id = :workflowId AND wr.is_deleted = 0
      ORDER BY r.role_name`, opts);
  const worklistFields = await seqInst.query(
    `SELECT wf.worklist_field_id AS id, wf.worklist_id AS "worklistId",
            wf.field_source AS "fieldSource", wf.field_name AS "fieldName",
            wf.display_name AS "displayName", wf.display_order AS "displayOrder",
            wf.is_visible AS "isVisible", wf.is_filter AS "isFilter", wf.is_sortable AS "isSortable",
            wf.filter_type AS "filterType"
       FROM worklist_field wf JOIN worklist w ON w.worklist_id = wf.worklist_id AND w.is_deleted = 0
      WHERE w.workflow_id = :workflowId AND wf.is_deleted = 0
      ORDER BY wf.display_order, wf.worklist_field_id`, opts);
  const worklistFilters = await seqInst.query(
    `SELECT wx.worklist_filter_id AS id, wx.worklist_id AS "worklistId", r.role_name AS "role",
            wx.field_source AS "fieldSource", wx.field_name AS "fieldName", wx.operator, wx.value_source AS "valueSource",
            wx.value_literal AS "valueLiteral"
       FROM worklist_filter wx
       JOIN worklist w ON w.worklist_id = wx.worklist_id AND w.is_deleted = 0
       LEFT JOIN role r ON r.role_id = wx.role_id
      WHERE w.workflow_id = :workflowId AND wx.is_deleted = 0
      ORDER BY wx.role_id NULLS FIRST, wx.worklist_filter_id`, opts);

  const byKey = (rows, key) => rows.reduce((m, r) => {
    const k = String(r[key]);
    (m[k] = m[k] || []).push(r);
    return m;
  }, {});
  const trRoles = byKey(transitionRoles, 'transitionId');
  const wlStatuses = byKey(worklistStatuses, 'worklistId');
  const wlRoles = byKey(worklistRoles, 'worklistId');
  const wlFields = byKey(worklistFields, 'worklistId');
  const wlFilters = byKey(worklistFilters, 'worklistId');

  return {
    workflowId: wf.workflowId,
    workflowName: wf.workflowName,
    entityName: wf.entityName,
    description: wf.description,
    workflowState: wf.workflowState,
    version: wf.version,
    dateCreated: wf.dateCreated,
    createdBy: wf.createdBy,
    dateModified: wf.dateModified,
    modifiedBy: wf.modifiedBy,
    statuses: statuses.map((s) => ({ ...s, id: Number(s.id) })),
    transitions: transitions.map((t) => ({
      id: Number(t.id),
      name: t.name,
      fromStatus: t.fromStatusId === null ? null : statusName.get(String(t.fromStatusId)),
      toStatus: statusName.get(String(t.toStatusId)),
      requiresApproval: t.requiresApproval,
      roles: (trRoles[String(t.id)] || []).map((r) => r.roleName)
    })),
    worklists: worklists.map((w) => ({
      id: Number(w.id),
      name: w.name,
      worklistType: w.worklistType,
      handlerName: w.handlerName,
      isActive: w.isActive,
      // The one status attribute it works with; null = every assigned study.
      statusAttributeName: w.statusAttributeName || null,
      statuses: (wlStatuses[String(w.id)] || []).map((s) => statusName.get(String(s.statusId))).filter(Boolean),
      roles: (wlRoles[String(w.id)] || []).map((r) => r.roleName),
      fields: (wlFields[String(w.id)] || []).map((f) => ({
        id: Number(f.id),
        fieldSource: f.fieldSource,
        fieldName: f.fieldName,
        displayName: f.displayName,
        displayOrder: f.displayOrder,
        isVisible: f.isVisible,
        isFilter: f.isFilter,
        isSortable: f.isSortable,
        filterType: f.filterType
      })),
      filters: (wlFilters[String(w.id)] || []).map((x) => ({
        id: Number(x.id),
        role: x.role === undefined ? null : x.role,
        fieldSource: x.fieldSource,
        fieldName: x.fieldName,
        operator: x.operator,
        valueSource: x.valueSource,
        valueLiteral: x.valueLiteral
      }))
    }))
  };
}

/** Strips surrogate IDs for the API response. */
function publicDocument(doc) {
  const { statuses, transitions, worklists, ...rest } = doc;
  return {
    ...rest,
    statuses: statuses.map(({ id, ...s }) => s),
    transitions: transitions.map(({ id, ...t }) => t),
    worklists: worklists.map(({ id, fields, filters, ...w }) => ({
      ...w,
      fields: fields.map(({ id: fid, ...f }) => f),
      filters: filters.map(({ id: xid, ...x }) => x)
    }))
  };
}

/* ===================================================================== */
/* Assignments + in-use counts                                           */
/* ===================================================================== */

/**
 * Live assignments of a workflow. `entityName` is the workflow's — an
 * assignment has none of its own — but it is carried on each row so the
 * record-count helpers can resolve tables without another lookup.
 */
async function fetchAssignments(workflowId, { transaction } = {}) {
  const rows = await seqInst.query(
    `SELECT wa.workflow_assignment_id AS "assignmentId", wa.workflow_id AS "workflowId", wa.study_id AS "studyId",
            s.study_identifier AS "studyIdentifier", NULLIF(s.short_name, '') AS "studyName", w.entity_name AS "entityName",
            wa.status_attribute_name AS "statusAttributeName", wa.date_created AS "dateCreated", wa.created_by AS "createdBy"
       FROM workflow_assignment wa
       JOIN workflows w ON w.workflow_id = wa.workflow_id
       LEFT JOIN study s ON s.study_id = wa.study_id
      WHERE wa.workflow_id = :workflowId AND wa.is_deleted = 0
      ORDER BY wa.study_id, wa.workflow_assignment_id`,
    { ...SELECT(), replacements: { workflowId }, transaction });
  return rows.map((r) => ({
    ...r, assignmentId: Number(r.assignmentId), studyId: Number(r.studyId), workflowId: Number(r.workflowId)
  }));
}

/**
 * Counts records holding each status, per assignment:
 * [{ assignmentId, studyId, statusId, count }].
 * Probes <entity>_attribute_value (attribute_name, attribute_value) scoped to
 * the assignment's study — the index the queue query already requires.
 */
async function countRecordsByStatus(assignments, statusIds, { transaction } = {}) {
  if (!assignments.length || !statusIds.length) return [];
  const out = [];
  for (const a of assignments) {
    const entity = resolveEntity(a.entityName);
    const scope = await studyScope(entity);
    const rows = await seqInst.query(
      `SELECT sv.attribute_value AS "statusId", count(DISTINCT sv.${entity.avFk})::int AS count
         FROM ${entity.avTable} sv
        WHERE sv.attribute_name = :attr AND sv.is_deleted = 0
          AND sv.attribute_value IN (:statusIds)
          AND sv.${entity.avFk} IN (SELECT t.${entity.pk} ${scope.fromClause} WHERE ${scope.whereClause})
        GROUP BY sv.attribute_value`,
      { ...SELECT(), replacements: { attr: a.statusAttributeName, statusIds: statusIds.map(String), studyId: a.studyId }, transaction });
    for (const r of rows) {
      out.push({ assignmentId: a.assignmentId, studyId: a.studyId, statusId: Number(r.statusId), count: Number(r.count) });
    }
  }
  return out;
}

/**
 * inUseCounts for the studio: records per status name, and per worklist (sum
 * over its statuses). Deliberately not narrowed by worklist_filter — these
 * answer whether a status still holds records at all, which is an admin
 * question.
 */
/**
 * What each status, worklist and transition currently holds.
 *
 * Two numbers, because they answer different questions and only one of them is
 * a guard:
 *
 *  - `statuses` counts *stored* status rows. It is what blocks removing a
 *    status or a workflow (STATUS_IN_USE, WORKFLOW_IN_USE), and rightly so:
 *    those refusals exist to protect data that would be lost.
 *  - `autoEntered` counts records the workflow shows at the initial status
 *    without having written a row for them. They are in the queues and belong
 *    in anything the studio labels "records", but they hold nothing to lose,
 *    so no refusal reads them.
 *
 * Only the initial status can carry auto-entered records — that is where a
 * record the workflow does not hold is taken to be — and only while the
 * workflow is Active, since nothing auto-enters a Draft, a paused (Inactive) or
 * a Retired one.
 */
async function fetchInUseCounts(doc, { transaction } = {}) {
  const assignments = await fetchAssignments(doc.workflowId, { transaction });
  const counts = await countRecordsByStatus(assignments, doc.statuses.map((s) => s.id), { transaction });
  const nameById = new Map(doc.statuses.map((s) => [s.id, s.name]));
  const statuses = Object.fromEntries(doc.statuses.map((s) => [s.name, 0]));
  for (const c of counts) statuses[nameById.get(c.statusId)] += c.count;

  const initial = doc.statuses.find((s) => s.isInitial) || null;
  const autoEntered = Object.fromEntries(doc.statuses.map((s) => [s.name, 0]));
  const autoByStudy = new Map();
  if (initial && doc.workflowState === 'Active') {
    for (const asg of assignments) {
      const n = await countAutoEnteredRecords(asg, { transaction });
      autoByStudy.set(asg.studyId, n);
      autoEntered[initial.name] += n;
    }
  }

  // A worklist counts only the studies it covers: those using its status attribute, or all.
  const statusAttributeOf = new Map(assignments.map((a) => [a.studyId, a.statusAttributeName]));
  const covers = (w, studyId) => (!w.statusAttributeName || statusAttributeOf.get(studyId) === w.statusAttributeName);
  const worklists = Object.fromEntries(doc.worklists.map((w) => {
    const stored = counts
      .filter((c) => covers(w, c.studyId) && w.statuses.includes(nameById.get(c.statusId)))
      .reduce((n, c) => n + c.count, 0);
    // A queue only shows auto-entered records if it lists the initial status.
    const auto = initial && w.statuses.includes(initial.name)
      ? [...autoByStudy].filter(([studyId]) => covers(w, studyId)).reduce((n, [, c]) => n + c, 0)
      : 0;
    return [w.name, stored + auto];
  }));
  // Transitions hold no records; they are always removable.
  const transitions = Object.fromEntries(doc.transitions.map((t) => [t.name, 0]));
  return { statuses, autoEntered, transitions, worklists, byAssignment: counts };
}

/* ===================================================================== */
/* Roles                                                                 */
/* ===================================================================== */

async function fetchRoleIdsByName(names, { transaction } = {}) {
  if (!names.length) return new Map();
  const rows = await seqInst.query(
    'SELECT role_id AS "roleId", role_name AS "roleName" FROM role WHERE is_deleted = 0 AND role_name IN (:names)',
    { ...SELECT(), replacements: { names }, transaction });
  return new Map(rows.map((r) => [r.roleName, Number(r.roleId)]));
}

async function fetchAllRoleNames({ transaction } = {}) {
  const rows = await seqInst.query('SELECT role_name AS "roleName" FROM role WHERE is_deleted = 0', { ...SELECT(), transaction });
  return new Set(rows.map((r) => r.roleName));
}

/* ===================================================================== */
/* Applying a plan                                                       */
/* ===================================================================== */

/**
 * Applies a plan from workflowDocument.planChanges inside `transaction`.
 * audit: { user, date, changeReasonDetail }.
 * Order: soft-delete removals first (frees their names), then two-phase
 * renames (temporary names avoid swaps colliding on the unique keys), then
 * inserts, then child sets.
 */
async function applyPlan(workflowId, current, plan, audit, transaction) {
  const q = (sql, replacements) => seqInst.query(sql, { replacements, transaction });
  const who = { user: audit.user, date: audit.date, reason: audit.changeReasonDetail };
  const stamp = 'modified_by = :user, date_modified = :date, change_reason_detail = :reason';
  const softDelete = (table, pk, ids) => (ids.length
    ? q(`UPDATE ${table} SET is_deleted = ${pk}, ${stamp} WHERE ${pk} IN (:ids) AND is_deleted = 0`, { ...who, ids })
    : null);

  // --- workflow header (entity_name changes are gated by the service)
  if (plan.workflow) {
    await q(`UPDATE workflows SET workflow_name = :name, entity_name = :entityName, description = :description, ${stamp}
              WHERE workflow_id = :workflowId`,
    { ...who, name: plan.workflow.workflowName, entityName: plan.workflow.entityName, description: plan.workflow.description, workflowId });
  }

  // --- removals (children first)
  const removedWl = plan.worklists.remove.map((w) => w.id);
  if (removedWl.length) {
    for (const [table, pk] of [['worklist_status', 'worklist_status_id'], ['worklist_role', 'worklist_role_id'],
      ['worklist_field', 'worklist_field_id'], ['worklist_filter', 'worklist_filter_id']]) {
      await q(`UPDATE ${table} SET is_deleted = ${pk}, ${stamp} WHERE worklist_id IN (:ids) AND is_deleted = 0`, { ...who, ids: removedWl });
    }
    await softDelete('worklist', 'worklist_id', removedWl);
  }
  const removedTr = plan.transitions.remove.map((t) => t.id);
  if (removedTr.length) {
    await q(`UPDATE transition_role SET is_deleted = transition_role_id, ${stamp}
              WHERE workflow_transition_id IN (:ids) AND is_deleted = 0`, { ...who, ids: removedTr });
    await softDelete('workflow_transition', 'workflow_transition_id', removedTr);
  }
  const removedSt = plan.statuses.remove.map((s) => s.id);
  if (removedSt.length) {
    await q(`UPDATE worklist_status SET is_deleted = worklist_status_id, ${stamp}
              WHERE workflow_status_id IN (:ids) AND is_deleted = 0`, { ...who, ids: removedSt });
    await softDelete('workflow_status', 'workflow_status_id', removedSt);
  }

  // --- statuses: two-phase rename, then update, then insert
  const renamedSt = plan.statuses.update.filter((u) => current.statuses.find((s) => s.id === u.id).name !== u.name);
  for (const u of renamedSt) {
    await q(`UPDATE workflow_status SET status_name = :tmp, ${stamp} WHERE workflow_status_id = :id`, { ...who, tmp: `__rename__${u.id}`, id: u.id });
  }
  for (const u of plan.statuses.update) {
    await q(`UPDATE workflow_status SET status_name = :name, status_stage = :stage, sequence_order = :seq, is_initial = :isInitial, is_final = :isFinal, ${stamp}
              WHERE workflow_status_id = :id`,
    { ...who, name: u.name, stage: u.stage, seq: u.sequenceOrder, isInitial: u.isInitial, isFinal: u.isFinal, id: u.id });
  }
  for (const s of plan.statuses.insert) {
    await q(`INSERT INTO workflow_status (workflow_id, status_name, status_stage, sequence_order, is_initial, is_final, change_reason_detail, created_by, date_created)
             VALUES (:workflowId, :name, :stage, :seq, :isInitial, :isFinal, :reason, :user, :date)`,
    { ...who, workflowId, name: s.name, stage: s.stage, seq: s.sequenceOrder, isInitial: s.isInitial, isFinal: s.isFinal });
  }

  // Live status ids by final name
  const statusRows = await seqInst.query(
    'SELECT workflow_status_id AS id, status_name AS name FROM workflow_status WHERE workflow_id = :workflowId AND is_deleted = 0',
    { ...SELECT(), replacements: { workflowId }, transaction });
  const statusId = new Map(statusRows.map((r) => [r.name, Number(r.id)]));

  // --- transitions
  const renamedTr = plan.transitions.update.filter((u) => current.transitions.find((t) => t.id === u.id).name !== u.name);
  for (const u of renamedTr) {
    await q(`UPDATE workflow_transition SET transition_name = :tmp, ${stamp} WHERE workflow_transition_id = :id`,
      { ...who, tmp: `__rename__${u.id}`, id: u.id });
  }
  for (const u of plan.transitions.update) {
    await q(`UPDATE workflow_transition SET transition_name = :name, from_status_id = :fromId, to_status_id = :toId,
                    requires_approval = :requiresApproval, ${stamp}
              WHERE workflow_transition_id = :id`,
    { ...who, name: u.name, fromId: u.fromStatus === null ? null : statusId.get(u.fromStatus), toId: statusId.get(u.toStatus), requiresApproval: u.requiresApproval, id: u.id });
  }
  const transitionId = new Map(current.transitions.map((t) => [t.name, t.id]));
  for (const u of plan.transitions.update) transitionId.set(u.name, u.id);
  for (const t of plan.transitions.insert) {
    const [rows] = await q(`INSERT INTO workflow_transition (workflow_id, from_status_id, to_status_id, transition_name, requires_approval, change_reason_detail, created_by, date_created)
                            VALUES (:workflowId, :fromId, :toId, :name, :requiresApproval, :reason, :user, :date) RETURNING workflow_transition_id`,
    { ...who, workflowId, fromId: t.fromStatus === null ? null : statusId.get(t.fromStatus), toId: statusId.get(t.toStatus), name: t.name, requiresApproval: t.requiresApproval });
    transitionId.set(t.name, Number(rows[0].workflow_transition_id));
  }

  // --- roles needed by transitions, worklists and role-scoped filters
  const roleNames = new Set();
  plan.transitions.roles.forEach((r) => [...r.add, ...r.remove].forEach((n) => roleNames.add(n)));
  plan.worklists.roles.forEach((r) => [...r.add, ...r.remove].forEach((n) => roleNames.add(n)));
  plan.worklists.filters.forEach((x) => [...x.insert, ...x.update].forEach((f) => { if (f.role !== null) roleNames.add(f.role); }));
  const roleId = await fetchRoleIdsByName([...roleNames], { transaction });

  for (const r of plan.transitions.roles) {
    const tid = r.transitionId || transitionId.get(r.transition);
    if (r.remove.length) {
      await q(`UPDATE transition_role SET is_deleted = transition_role_id, ${stamp}
                WHERE workflow_transition_id = :tid AND role_id IN (:roleIds) AND is_deleted = 0`,
      { ...who, tid, roleIds: r.remove.map((n) => roleId.get(n)) });
    }
    for (const n of r.add) {
      await q(`INSERT INTO transition_role (workflow_transition_id, role_id, change_reason_detail, created_by, date_created)
               VALUES (:tid, :rid, :reason, :user, :date)`, { ...who, tid, rid: roleId.get(n) });
    }
  }

  // --- worklists
  const renamedWl = plan.worklists.update.filter((u) => current.worklists.find((w) => w.id === u.id).name !== u.name);
  for (const u of renamedWl) {
    await q(`UPDATE worklist SET worklist_name = :tmp, ${stamp} WHERE worklist_id = :id`, { ...who, tmp: `__rename__${u.id}`, id: u.id });
  }
  for (const u of plan.worklists.update) {
    await q(`UPDATE worklist SET worklist_name = :name, worklist_type = :worklistType, handler_name = :handlerName,
                    is_active = :isActive, status_attribute_name = :statusAttributeName, ${stamp}
              WHERE worklist_id = :id`,
    { ...who, name: u.name, worklistType: u.worklistType, handlerName: u.handlerName, isActive: u.isActive,
      statusAttributeName: u.statusAttributeName || null, id: u.id });
  }
  const worklistId = new Map(current.worklists.map((w) => [w.name, w.id]));
  for (const u of plan.worklists.update) worklistId.set(u.name, u.id);
  for (const w of plan.worklists.insert) {
    const [rows] = await q(`INSERT INTO worklist (workflow_id, worklist_name, worklist_type, handler_name, is_active, status_attribute_name,
                                          change_reason_detail, created_by, date_created)
                            VALUES (:workflowId, :name, :worklistType, :handlerName, :isActive, :statusAttributeName, :reason, :user, :date)
                            RETURNING worklist_id`,
    { ...who, workflowId, name: w.name, worklistType: w.worklistType, handlerName: w.handlerName, isActive: w.isActive,
      statusAttributeName: w.statusAttributeName || null });
    worklistId.set(w.name, Number(rows[0].worklist_id));
  }

  for (const s of plan.worklists.statuses) {
    const wid = s.worklistId || worklistId.get(s.worklist);
    const removeIds = s.remove.map((n) => statusId.get(n)).filter((x) => x !== undefined);
    if (removeIds.length) {
      await q(`UPDATE worklist_status SET is_deleted = worklist_status_id, ${stamp}
                WHERE worklist_id = :wid AND workflow_status_id IN (:ids) AND is_deleted = 0`, { ...who, wid, ids: removeIds });
    }
    for (const n of s.add) {
      await q(`INSERT INTO worklist_status (worklist_id, workflow_status_id, change_reason_detail, created_by, date_created)
               VALUES (:wid, :sid, :reason, :user, :date)`, { ...who, wid, sid: statusId.get(n) });
    }
  }

  for (const r of plan.worklists.roles) {
    const wid = r.worklistId || worklistId.get(r.worklist);
    if (r.remove.length) {
      await q(`UPDATE worklist_role SET is_deleted = worklist_role_id, ${stamp}
                WHERE worklist_id = :wid AND role_id IN (:roleIds) AND is_deleted = 0`, { ...who, wid, roleIds: r.remove.map((n) => roleId.get(n)) });
    }
    for (const n of r.add) {
      await q(`INSERT INTO worklist_role (worklist_id, role_id, change_reason_detail, created_by, date_created)
               VALUES (:wid, :rid, :reason, :user, :date)`, { ...who, wid, rid: roleId.get(n) });
    }
  }

  // Fields: attribute_master_id is resolved by name when available (nullable by design).
  for (const f of plan.worklists.fields) {
    const wid = f.worklistId || worklistId.get(f.worklist);
    await softDelete('worklist_field', 'worklist_field_id', f.remove.map((x) => x.id));
    for (const u of f.update) {
      await q(`UPDATE worklist_field SET display_name = :displayName, display_order = :displayOrder, is_visible = :isVisible,
                      is_filter = :isFilter, is_sortable = :isSortable, filter_type = :filterType, ${stamp}
                WHERE worklist_field_id = :id`,
      { ...who, displayName: u.displayName, displayOrder: u.displayOrder, isVisible: u.isVisible, isFilter: u.isFilter, isSortable: u.isSortable, filterType: u.filterType, id: u.id });
    }
    for (const n of f.insert) {
      await q(`INSERT INTO worklist_field (worklist_id, field_source, field_name, attribute_master_id, display_name,
                                           display_order, is_visible, is_filter, is_sortable, filter_type, change_reason_detail, created_by, date_created)
               VALUES (:wid, :fieldSource, :fieldName,
                       (SELECT min(attribute_master_id) FROM attribute_master WHERE attribute_name = :fieldName AND is_deleted = 0),
                       :displayName, :displayOrder, :isVisible, :isFilter, :isSortable, :filterType, :reason, :user, :date)`,
      { ...who, wid, fieldSource: n.fieldSource, fieldName: n.fieldName, displayName: n.displayName,
        displayOrder: n.displayOrder, isVisible: n.isVisible, isFilter: n.isFilter, isSortable: n.isSortable, filterType: n.filterType });
    }
  }

  // Filters: identity is (role, field_source, field_name, operator), matching
  // idx_uk_wklx_predicate, so value_source and the literal it carries are the
  // only columns ever updated in place.
  for (const x of plan.worklists.filters) {
    const wid = x.worklistId || worklistId.get(x.worklist);
    await softDelete('worklist_filter', 'worklist_filter_id', x.remove.map((y) => y.id));
    for (const u of x.update) {
      await q(`UPDATE worklist_filter SET value_source = :valueSource, value_literal = :valueLiteral, ${stamp}
                WHERE worklist_filter_id = :id`,
        { ...who, valueSource: u.valueSource, valueLiteral: u.valueLiteral === undefined ? null : u.valueLiteral, id: u.id });
    }
    for (const n of x.insert) {
      await q(`INSERT INTO worklist_filter (worklist_id, role_id, field_source, field_name, operator, value_source, value_literal,
                                            change_reason_detail, created_by, date_created)
               VALUES (:wid, :roleId, :fieldSource, :fieldName, :operator, :valueSource, :valueLiteral, :reason, :user, :date)`,
      { ...who, wid, roleId: n.role === null ? null : roleId.get(n.role), fieldSource: n.fieldSource, fieldName: n.fieldName,
        operator: n.operator, valueSource: n.valueSource, valueLiteral: n.valueLiteral === undefined ? null : n.valueLiteral });
    }
  }
}

async function bumpVersion(workflowId, audit, transaction) {
  const [rows] = await seqInst.query(
    `UPDATE workflows SET version = version + 1, modified_by = :user, date_modified = :date, change_reason_detail = :reason
      WHERE workflow_id = :workflowId RETURNING version`,
    { replacements: { workflowId, user: audit.user, date: audit.date, reason: audit.changeReasonDetail }, transaction });
  return rows[0].version;
}

module.exports = {
  loadDocument,
  publicDocument,
  fetchAssignments,
  countRecordsByStatus,
  fetchInUseCounts,
  fetchAllRoleNames,
  applyPlan,
  bumpVersion
};
