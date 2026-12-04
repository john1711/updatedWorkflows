const path = require('path');
const { seqInst } = require(path.resolve(__dirname, '../../../../db/sequelize'));
const { entitiesSharingRecords, resolveEntity, studyScope } = require('./entityRegistry');

const SELECT = { type: seqInst.QueryTypes.SELECT };

/** One live assignment of the workflow, carrying the workflow's entity. */
async function fetchAssignmentById(workflowId, assignmentId, { transaction } = {}) {
  const rows = await seqInst.query(
    `SELECT wa.workflow_assignment_id AS "assignmentId", wa.workflow_id AS "workflowId", wa.study_id AS "studyId",
            w.entity_name AS "entityName", wa.status_attribute_name AS "statusAttributeName"
       FROM workflow_assignment wa JOIN workflows w ON w.workflow_id = wa.workflow_id
      WHERE wa.workflow_assignment_id = :assignmentId AND wa.workflow_id = :workflowId AND wa.is_deleted = 0`,
    { ...SELECT, replacements: { workflowId, assignmentId }, transaction });
  return rows[0] ? { ...rows[0], studyId: Number(rows[0].studyId), assignmentId: Number(rows[0].assignmentId), workflowId: Number(rows[0].workflowId) } : null;
}

async function studyExists(studyId, { transaction } = {}) {
  const rows = await seqInst.query('SELECT 1 FROM study WHERE study_id = :studyId AND is_deleted = 0', { ...SELECT, replacements: { studyId }, transaction });
  return rows.length > 0;
}

/** Whether the study has the attribute: its own row, or one with no study_id (every study). */
async function studyAttributeExists(studyId, entityName, attributeName, { transaction } = {}) {
  const rows = await seqInst.query(
    `SELECT 1 FROM study_attribute WHERE (study_id = :studyId OR study_id IS NULL) AND entity = :entityName
        AND attribute_name = :attributeName AND is_deleted = 0`,
    { ...SELECT, replacements: { studyId, entityName, attributeName }, transaction });
  return rows.length > 0;
}

/**
 * Serialises assignment claims on one study for the rest of the transaction.
 *
 * The collision rule — one live (study, workflow.entity_name, status
 * attribute) — spans two tables, so it cannot be a unique key. Without the
 * lock two concurrent claims on the same attribute can both pass the check
 * below. Transaction-scoped: released at commit or rollback.
 */
async function lockStudyForAssignment(studyId, { transaction } = {}) {
  await seqInst.query('SELECT pg_advisory_xact_lock(:studyId)', { ...SELECT, replacements: { studyId }, transaction });
}

/**
 * Live assignments that collide with a new one on (study, entity):
 *  - the same workflow already assigned to the study (uk_wfa_workflow_study), or
 *  - another workflow tracking status in the same attribute on the same
 *    records — on this entity, or one stored in the same tables (`storage` and
 *    `pipeline` are both storage_object rows, so a workflow on each claiming
 *    one attribute would overwrite each other's statuses).
 * Each collision says which, so the studio can explain the refusal.
 */
async function findCollisions(workflowId, studyId, entityName, statusAttributeName, { transaction } = {}) {
  const sharing = entitiesSharingRecords(entityName);
  const rows = await seqInst.query(
    `SELECT wa.workflow_assignment_id AS "assignmentId", wa.workflow_id AS "workflowId", w.workflow_name AS "workflowName",
            w.entity_name AS "entityName", wa.status_attribute_name AS "statusAttributeName",
            CASE WHEN wa.workflow_id = :workflowId THEN 'STUDY_ALREADY_ASSIGNED' ELSE 'STATUS_ATTRIBUTE_CLAIMED' END AS reason
       FROM workflow_assignment wa JOIN workflows w ON w.workflow_id = wa.workflow_id AND w.is_deleted = 0
      WHERE wa.is_deleted = 0 AND wa.study_id = :studyId
        AND (wa.workflow_id = :workflowId OR (w.entity_name IN (:sharing) AND wa.status_attribute_name = :statusAttributeName))`,
    { ...SELECT, replacements: { workflowId, studyId, sharing, statusAttributeName }, transaction });
  return rows.map((r) => ({ ...r, assignmentId: Number(r.assignmentId), workflowId: Number(r.workflowId) }));
}

async function insertAssignment({ workflowId, studyId, statusAttributeName, user, date, changeReasonDetail }, { transaction } = {}) {
  const [rows] = await seqInst.query(
    `INSERT INTO workflow_assignment (workflow_id, study_id, status_attribute_name, change_reason_detail, created_by, date_created)
     VALUES (:workflowId, :studyId, :statusAttributeName, :reason, :user, :date) RETURNING workflow_assignment_id`,
    { replacements: { workflowId, studyId, statusAttributeName, reason: changeReasonDetail, user, date }, transaction });
  return Number(rows[0].workflow_assignment_id);
}

/** Points a live assignment at another status attribute; the caller has checked it may. */
async function updateAssignmentAttribute(assignmentId, statusAttributeName, { user, date, changeReasonDetail }, { transaction } = {}) {
  await seqInst.query(
    `UPDATE workflow_assignment SET status_attribute_name = :statusAttributeName, modified_by = :user, date_modified = :date,
            change_reason_detail = :reason WHERE workflow_assignment_id = :assignmentId AND is_deleted = 0`,
    { replacements: { assignmentId, statusAttributeName, user, date, reason: changeReasonDetail }, transaction });
}

async function deleteAssignment(assignmentId, { user, date, changeReasonDetail }, { transaction } = {}) {
  await seqInst.query(
    `UPDATE workflow_assignment SET is_deleted = workflow_assignment_id, modified_by = :user, date_modified = :date,
            change_reason_detail = :reason WHERE workflow_assignment_id = :assignmentId AND is_deleted = 0`,
    { replacements: { assignmentId, user, date, reason: changeReasonDetail }, transaction });
}

/**
 * Records in the assignment's study that this workflow holds — the count that
 * locks the assignment (its `statusAttributeName` becomes immutable and
 * removal is refused).
 *
 * Only values that are statuses of this workflow count. The same attribute on
 * the same records can already carry ids written by whatever governed them
 * before (an icorev5 database is full of them); those records are in no queue
 * of this workflow, so they must not lock an assignment it could otherwise
 * release. `worklistRuntime.buildEntryCandidateQuery` draws the line in the
 * same place.
 */
async function countRecordsWithStatus(assignment, { transaction } = {}) {
  const entity = resolveEntity(assignment.entityName);
  const scope = await studyScope(entity);
  const rows = await seqInst.query(
    `SELECT count(DISTINCT sv.${entity.avFk})::int AS count
       FROM ${entity.avTable} sv
      WHERE sv.attribute_name = :attr AND sv.is_deleted = 0
        AND sv.attribute_value IN (SELECT CAST(ws.workflow_status_id AS text) FROM workflow_status ws
                                    WHERE ws.workflow_id = :workflowId AND ws.is_deleted = 0)
        AND sv.${entity.avFk} IN (SELECT t.${entity.pk} ${scope.fromClause} WHERE ${scope.whereClause})`,
    {
      ...SELECT,
      replacements: {
        attr: assignment.statusAttributeName,
        studyId: assignment.studyId,
        workflowId: assignment.workflowId
      },
      transaction
    });
  return rows[0].count;
}

/**
 * Records of the assignment's study that the workflow does NOT hold a status
 * for — the ones auto-entry shows at the initial status without writing a row
 * (`worklistRuntime.buildQueueQuery`).
 *
 * The negation of `countRecordsWithStatus`, over the same scope, and the same
 * predicate the entry-candidate query uses: no value in the status attribute,
 * or one belonging to no status of this workflow.
 *
 * It is counted separately rather than folded into `recordCount` because the
 * two answer different questions. `recordCount` is "what would be lost" — it
 * locks the status attribute and gates the release on removal, and a record
 * with no stored value has nothing to lose. This is "what is in the queues",
 * which is what the studio shows.
 */
async function countAutoEnteredRecords(assignment, { transaction } = {}) {
  const entity = resolveEntity(assignment.entityName);
  const scope = await studyScope(entity);
  const rows = await seqInst.query(
    `SELECT count(*)::int AS count
       FROM ${entity.table} t
      WHERE t.is_deleted = 0
        AND t.${entity.pk} IN (SELECT t.${entity.pk} ${scope.fromClause} WHERE ${scope.whereClause})
        AND NOT EXISTS (SELECT 1 FROM ${entity.avTable} sv
                         WHERE sv.${entity.avFk} = t.${entity.pk} AND sv.attribute_name = :attr
                           AND sv.is_deleted = 0
                           AND sv.attribute_value IN (SELECT CAST(ws.workflow_status_id AS text) FROM workflow_status ws
                                                       WHERE ws.workflow_id = :workflowId AND ws.is_deleted = 0))`,
    {
      ...SELECT,
      replacements: {
        attr: assignment.statusAttributeName,
        studyId: assignment.studyId,
        workflowId: assignment.workflowId
      },
      transaction
    });
  return rows[0].count;
}

/**
 * Studies the workflow could be assigned to: the ones this entity actually
 * reaches.
 *
 * A workflow governs one entity, and a study is only a candidate if that
 * entity exists there — either records resolve to it through the entity's own
 * study join graph (`storage` hangs off `study_identifier`, `case_sample` off
 * `subject`, and so on: `helperFunction.buildStudyFilterClause` owns those
 * rules), or the study declares attributes on the entity, which is what a
 * study configured but not yet loaded looks like. Offering the rest invites
 * an assignment whose queue can never have a row in it.
 *
 * `includeAll` drops that filter and lists every study in the instance. The
 * reach rule is a strong default, not a law: a study loads its records after
 * it is configured, and an entity's join graph can be stricter than what the
 * data will eventually look like, so an operator who knows the study belongs
 * needs a way past it. Every row still reports `reachesEntity`, so the escape
 * hatch never hides which studies the rule would have offered.
 *
 * `recordCount` and `attributeCount` are counted for the page only, so the
 * cost does not grow with the study list; `reachesEntity` is resolved over the
 * same page, out of the same two counts.
 */
async function fetchCandidateStudies(entityName, { searchTerm, page = 1, count = 50, includeAll = false, transaction } = {}) {
  const entity = resolveEntity(entityName);
  const scope = await studyScope(entity);
  /*
   * Every shape `buildStudyFilterClause` returns ends in `<expr> = :studyId
   * AND t.is_deleted = 0`, so the text before the comparison is the study-id
   * expression for this entity. Asserted rather than assumed: if icorev5
   * changes the shape this fails loudly instead of filtering silently wrong.
   */
  const [studyExpr] = scope.whereClause.split(' = :studyId');
  if (!studyExpr || studyExpr === scope.whereClause) {
    throw new Error(`Cannot derive the study column for '${entityName}' from: ${scope.whereClause}`);
  }
  // The one assumption behind the `wf_study` alias below. Shadowing here is
  // silent — it widens the list instead of erroring — so it is asserted.
  if (/\bwf_study\b/.test(scope.fromClause)) {
    throw new Error(`'${entityName}' joins an alias named wf_study, which shadows the outer study: ${scope.fromClause}`);
  }
  const limit = Math.min(Math.max(Number(count) || 50, 1), 200);
  const offset = limit * (Math.max(Number(page) || 1, 1) - 1);

  /*
   * A standalone dev database installs `storage` only, so an entity can be in
   * the registry with no table behind it (the same thing `isAvailable` reports
   * on /workflows/entities). Asking it for records would be a 500; a workflow
   * on such an entity is simply one no study holds records for yet, so only
   * the attribute-declaring studies are offered.
   */
  const [{ present }] = await seqInst.query(
    `SELECT to_regclass(quote_ident(current_schema()) || '.' || quote_ident(:table)) IS NOT NULL AS present`,
    { ...SELECT, replacements: { table: entity.table }, transaction });
  const hasRecordTable = present === true;

  /*
   * The outer study is `wf_study`, never `s`.
   *
   * `buildStudyFilterClause` picks its own aliases, and three of the five
   * entities (`case_sample`, `accession`, `subject`) join `subject s`. Correlating
   * an EXISTS over that clause to an outer `study s` let the inner alias shadow
   * the outer one, so the correlation `s.study_id = s.study_id` compared the
   * subject's study to itself: true for every row, which quietly turned the
   * reach filter into no filter at all and offered all 122 studies for those
   * entities. A name icorev5's clauses cannot collide with is the fix.
   */
  const reachClause = hasRecordTable
    ? `(EXISTS (SELECT 1 ${scope.fromClause} WHERE ${studyExpr} = wf_study.study_id AND t.is_deleted = 0)
      OR EXISTS (SELECT 1 FROM study_attribute sa
                  WHERE sa.study_id = wf_study.study_id AND sa.entity = :entityName AND sa.is_deleted = 0))`
    : `EXISTS (SELECT 1 FROM study_attribute sa
                  WHERE sa.study_id = wf_study.study_id AND sa.entity = :entityName AND sa.is_deleted = 0)`;

  const where = ['wf_study.is_deleted = 0'];
  if (!includeAll) where.push(reachClause);
  const replacements = { entityName, limit, offset };
  if (searchTerm) {
    where.push('(wf_study.study_identifier ILIKE :search OR wf_study.short_name ILIKE :search)');
    replacements.search = `%${searchTerm}%`;
  }
  const whereClause = where.join(' AND ');

  const rows = await seqInst.query(
    `SELECT wf_study.study_id AS "studyId", wf_study.study_identifier AS "studyIdentifier",
            NULLIF(wf_study.short_name, '') AS "studyName"
       FROM study wf_study
      WHERE ${whereClause}
      ORDER BY wf_study.study_identifier
      LIMIT :limit OFFSET :offset`,
    { ...SELECT, replacements, transaction });
  const [{ count: totalCount }] = await seqInst.query(
    `SELECT count(*)::int AS count FROM study wf_study WHERE ${whereClause}`,
    { ...SELECT, replacements, transaction });

  const studyIds = rows.map((r) => Number(r.studyId));
  const counts = new Map();
  if (studyIds.length && hasRecordTable) {
    const counted = await seqInst.query(
      `SELECT ${studyExpr} AS "studyId", count(DISTINCT t.${entity.pk})::int AS count
         ${scope.fromClause}
        WHERE ${studyExpr} IN (:studyIds) AND t.is_deleted = 0
        GROUP BY 1`,
      { ...SELECT, replacements: { studyIds }, transaction });
    for (const r of counted) counts.set(Number(r.studyId), Number(r.count));
  }

  /*
   * Attributes the study declares on the entity, per row of the page: one
   * indexed lookup over the page's studies. This is what the picker shows —
   * how configured a study is for the entity, which is what decides whether a
   * worklist's columns will resolve there, where the record count only said
   * how much data happens to be loaded today.
   *
   * It also answers the attribute half of the reach rule, which is why the
   * lookup is no longer conditional on `includeAll`: without the flag the
   * WHERE already proved reach for every row, but the count is displayed
   * either way.
   */
  const attributeCounts = new Map();
  if (studyIds.length) {
    const declared = await seqInst.query(
      `SELECT sa.study_id AS "studyId", count(*)::int AS count FROM study_attribute sa
        WHERE sa.study_id IN (:studyIds) AND sa.entity = :entityName AND sa.is_deleted = 0
        GROUP BY 1`,
      { ...SELECT, replacements: { studyIds, entityName }, transaction });
    for (const r of declared) attributeCounts.set(Number(r.studyId), Number(r.count));
  }

  return {
    totalCount,
    data: rows.map((r) => {
      const studyId = Number(r.studyId);
      const recordCount = counts.get(studyId) || 0;
      const attributeCount = attributeCounts.get(studyId) || 0;
      return {
        studyId,
        studyIdentifier: r.studyIdentifier,
        studyName: r.studyName,
        recordCount,
        attributeCount,
        reachesEntity: includeAll ? (recordCount > 0 || attributeCount > 0) : true
      };
    })
  };
}

/**
 * Takes this workflow's records in the assignment's study back out of it, by
 * soft-deleting the status rows the workflow wrote.
 *
 * Nothing else can: a transition always lands on a status
 * (`workflow_transition.to_status_id` is NOT NULL), so without this an
 * assignment locks for good the moment a record enters. The status guard
 * allows it — it rejects writes that change `attribute_name` or
 * `attribute_value`, and this changes neither — and `is_deleted` is set to the
 * row's own id, the icorev5 convention that frees the
 * `(record, attribute_name, is_deleted)` unique slot so the same record can
 * enter again later. The old value stays readable in `aud_<entity>_attribute_value`.
 *
 * Only values that are statuses of this workflow are touched. A value written
 * by whatever governed the attribute before is not this workflow's to clear.
 */
async function releaseRecords(assignment, { user, date, changeReasonDetail }, { transaction } = {}) {
  const entity = resolveEntity(assignment.entityName);
  const scope = await studyScope(entity);
  const [, result] = await seqInst.query(
    `UPDATE ${entity.avTable} sv
        SET is_deleted = sv.${entity.avPk}, modified_by = :user, date_modified = :date,
            change_reason_detail = :reason
      WHERE sv.attribute_name = :attr AND sv.is_deleted = 0
        AND sv.attribute_value IN (SELECT CAST(ws.workflow_status_id AS text) FROM workflow_status ws
                                    WHERE ws.workflow_id = :workflowId AND ws.is_deleted = 0)
        AND sv.${entity.avFk} IN (SELECT t.${entity.pk} ${scope.fromClause} WHERE ${scope.whereClause})`,
    {
      replacements: {
        attr: assignment.statusAttributeName,
        studyId: assignment.studyId,
        workflowId: assignment.workflowId,
        user,
        date,
        reason: changeReasonDetail
      },
      transaction
    });
  return typeof result === 'number' ? result : (result && result.rowCount) || 0;
}

/**
 * ENTITY_ATTRIBUTE fields of the workflow's worklists that the study does not
 * define — the columns that study will grey out (`is_available = false`).
 */
async function fetchUnresolvedFields(workflowId, studyId, entityName, { transaction } = {}) {
  return seqInst.query(
    `SELECT l.worklist_name AS "worklistName", f.field_name AS "fieldName"
       FROM worklist_field f
       JOIN worklist l ON l.worklist_id = f.worklist_id AND l.is_deleted = 0
      WHERE l.workflow_id = :workflowId AND f.is_deleted = 0 AND f.field_source = 'ENTITY_ATTRIBUTE'
        -- only worklists that cover the study: no status attribute, or the study's own
        AND (l.status_attribute_name IS NULL OR l.status_attribute_name IN (
              SELECT wa.status_attribute_name FROM workflow_assignment wa
               WHERE wa.workflow_id = :workflowId AND wa.study_id = :studyId AND wa.is_deleted = 0))
        AND NOT EXISTS (SELECT 1 FROM study_attribute sa WHERE (sa.study_id = :studyId OR sa.study_id IS NULL)
                           AND sa.entity = :entityName AND sa.attribute_name = f.field_name AND sa.is_deleted = 0)
      ORDER BY l.worklist_name, f.display_order`,
    { ...SELECT, replacements: { workflowId, studyId, entityName }, transaction });
}

/**
 * Of `names`, which each study defines on the entity: Map(studyId -> Set of
 * names). One round trip however many studies; a study defining none of
 * them maps to an empty set. What the ATTRIBUTES_MISSING rule reads, in both
 * directions: assigning a study, and saving the worklists.
 *
 * A row with no study_id declares the attribute for the entity in every
 * study, so it lands in every study's set.
 */
async function fetchDefinedAttributesByStudy(studyIds, entityName, names, { transaction } = {}) {
  const defined = new Map(studyIds.map((studyId) => [studyId, new Set()]));
  if (!studyIds.length || !names.length) return defined;
  const rows = await seqInst.query(
    `SELECT DISTINCT study_id AS "studyId", attribute_name AS name FROM study_attribute
      WHERE (study_id IN (:studyIds) OR study_id IS NULL) AND entity = :entityName
        AND attribute_name IN (:names) AND is_deleted = 0`,
    { ...SELECT, replacements: { studyIds, entityName, names }, transaction });
  for (const row of rows) {
    if (row.studyId === null) {
      for (const studyNames of defined.values()) studyNames.add(row.name);
    } else {
      defined.get(Number(row.studyId)).add(row.name);
    }
  }
  return defined;
}

module.exports = {
  fetchAssignmentById,
  studyExists,
  studyAttributeExists,
  lockStudyForAssignment,
  findCollisions,
  insertAssignment,
  updateAssignmentAttribute,
  deleteAssignment,
  countRecordsWithStatus,
  countAutoEnteredRecords,
  fetchCandidateStudies,
  releaseRecords,
  fetchUnresolvedFields,
  fetchDefinedAttributesByStudy
};
