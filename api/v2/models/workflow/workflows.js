const path = require('path');
const { seqInst } = require(path.resolve(__dirname, '../../../../db/sequelize'));
const { ENTITIES, entityColumns, entitiesSharingRecords, resolveEntity } = require('./entityRegistry');

const SELECT = { type: seqInst.QueryTypes.SELECT };
const SORT_COLUMNS = {
  workflowName: 'lower(w.workflow_name)',
  workflowState: 'w.workflow_state',
  dateCreated: 'w.date_created',
  dateModified: 'w.date_modified'
};

/** Studio index: one row per workflow with child counts and assigned studies. */
async function fetchWorkflows(options) {
  const where = ['w.is_deleted = 0'];
  const replacements = {};
  if (options.searchTerm) {
    where.push('(w.workflow_name ILIKE :search OR w.description ILIKE :search OR w.entity_name ILIKE :search)');
    replacements.search = `%${options.searchTerm}%`;
  }
  if (options.workflowState) {
    where.push('w.workflow_state = :state');
    replacements.state = options.workflowState;
  }
  // Date bounds are calendar days; the upper bound includes its whole day.
  const range = [
    ['dateCreatedFrom', 'w.date_created >= CAST(:dateCreatedFrom AS date)'],
    ['dateCreatedTo', 'w.date_created < CAST(:dateCreatedTo AS date) + 1'],
    ['dateModifiedFrom', 'w.date_modified >= CAST(:dateModifiedFrom AS date)'],
    ['dateModifiedTo', 'w.date_modified < CAST(:dateModifiedTo AS date) + 1']
  ];
  for (const [key, cond] of range) {
    if (options[key]) {
      where.push(cond);
      replacements[key] = String(options[key]).slice(0, 10);
    }
  }
  const sortCol = SORT_COLUMNS[options.sortBy] || 'w.date_created';
  const sortDir = String(options.sortOrder).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
  let paging = '';
  if (+options.count > 0) {
    replacements.limit = +options.count;
    replacements.offset = +options.count * (Math.max(+options.page || 1, 1) - 1);
    paging = 'LIMIT :limit OFFSET :offset';
  }

  const base = `FROM workflows w WHERE ${where.join(' AND ')}`;
  const rows = await seqInst.query(
    `SELECT w.workflow_id AS "workflowId", w.workflow_name AS "workflowName", w.entity_name AS "entityName", w.description,
            w.workflow_state AS "workflowState", w.version,
            (SELECT count(*) FROM workflow_status s WHERE s.workflow_id = w.workflow_id AND s.is_deleted = 0)::int AS "statusCount",
            (SELECT count(*) FROM workflow_transition t WHERE t.workflow_id = w.workflow_id AND t.is_deleted = 0)::int AS "transitionCount",
            (SELECT count(*) FROM worklist l WHERE l.workflow_id = w.workflow_id AND l.is_deleted = 0)::int AS "worklistCount",
            COALESCE((SELECT json_agg(json_build_object('studyId', a.study_id, 'studyName', NULLIF(st.short_name, ''))
                                ORDER BY a.study_id)
                        FROM workflow_assignment a LEFT JOIN study st ON st.study_id = a.study_id
                       WHERE a.workflow_id = w.workflow_id AND a.is_deleted = 0), '[]') AS assignments,
            w.date_created AS "dateCreated", w.created_by AS "createdBy",
            w.date_modified AS "dateModified", w.modified_by AS "modifiedBy"
       ${base}
      ORDER BY ${sortCol} ${sortDir} NULLS LAST, w.workflow_id ${sortDir}
      ${paging}`,
    { ...SELECT, replacements });
  const total = await seqInst.query(`SELECT count(*)::int AS count ${base}`, { ...SELECT, replacements });
  return {
    data: rows.map((r) => ({
      ...r,
      workflowId: Number(r.workflowId),
      assignments: r.assignments.map((a) => ({ studyId: Number(a.studyId), studyName: a.studyName }))
    })),
    totalCount: total[0].count
  };
}

async function findWorkflowByName(workflowName, { transaction } = {}) {
  const rows = await seqInst.query(
    'SELECT workflow_id AS "workflowId" FROM workflows WHERE is_deleted = 0 AND lower(workflow_name) = lower(:workflowName)',
    { ...SELECT, replacements: { workflowName }, transaction });
  return rows[0] ? { workflowId: Number(rows[0].workflowId) } : null;
}

async function insertWorkflow({ workflowName, entityName, description, user, date, changeReasonDetail }, { transaction } = {}) {
  const [rows] = await seqInst.query(
    `INSERT INTO workflows (workflow_name, entity_name, description, workflow_state, version, change_reason_detail, created_by, date_created)
     VALUES (:workflowName, :entityName, :description, 'Draft', 1, :reason, :user, :date) RETURNING workflow_id`,
    { replacements: { workflowName, entityName, description: description || null, reason: changeReasonDetail, user, date }, transaction });
  return Number(rows[0].workflow_id);
}

async function setWorkflowState(workflowId, state, { user, date, changeReasonDetail }, { transaction } = {}) {
  await seqInst.query(
    `UPDATE workflows SET workflow_state = :state, modified_by = :user, date_modified = :date, change_reason_detail = :reason
      WHERE workflow_id = :workflowId`,
    { replacements: { workflowId, state, user, date, reason: changeReasonDetail }, transaction });
}

/** Soft-deletes a workflow and everything hanging off it, children first. */
async function deleteWorkflowCascade(workflowId, { user, date, changeReasonDetail }, { transaction } = {}) {
  const r = { workflowId, user, date, reason: changeReasonDetail };
  const q = (sql) => seqInst.query(sql, { replacements: r, transaction });
  const set = (pk) => `is_deleted = ${pk}, modified_by = :user, date_modified = :date, change_reason_detail = :reason`;
  const wlIds = 'SELECT worklist_id FROM worklist WHERE workflow_id = :workflowId';
  const trIds = 'SELECT workflow_transition_id FROM workflow_transition WHERE workflow_id = :workflowId';
  await q(`UPDATE worklist_filter SET ${set('worklist_filter_id')} WHERE is_deleted = 0 AND worklist_id IN (${wlIds})`);
  await q(`UPDATE worklist_field SET ${set('worklist_field_id')} WHERE is_deleted = 0 AND worklist_id IN (${wlIds})`);
  await q(`UPDATE worklist_role SET ${set('worklist_role_id')} WHERE is_deleted = 0 AND worklist_id IN (${wlIds})`);
  await q(`UPDATE worklist_status SET ${set('worklist_status_id')} WHERE is_deleted = 0 AND worklist_id IN (${wlIds})`);
  await q(`UPDATE worklist SET ${set('worklist_id')} WHERE is_deleted = 0 AND workflow_id = :workflowId`);
  await q(`UPDATE transition_role SET ${set('transition_role_id')} WHERE is_deleted = 0 AND workflow_transition_id IN (${trIds})`);
  await q(`UPDATE workflow_transition SET ${set('workflow_transition_id')} WHERE is_deleted = 0 AND workflow_id = :workflowId`);
  await q(`UPDATE workflow_status SET ${set('workflow_status_id')} WHERE is_deleted = 0 AND workflow_id = :workflowId`);
  await q(`UPDATE workflow_assignment SET ${set('workflow_assignment_id')} WHERE is_deleted = 0 AND workflow_id = :workflowId`);
  await q(`UPDATE workflows SET ${set('workflow_id')} WHERE is_deleted = 0 AND workflow_id = :workflowId`);
}

/* ===================================================================== */
/* Field picker                                                          */
/* ===================================================================== */

/**
 * Postgres column types of an entity's whitelisted columns, folded into the
 * icore data_type vocabulary so the picker reports one kind of type for
 * columns and attributes alike. Unknown columns (absent from this database)
 * come back as null.
 */
async function fetchColumnTypes(entityName) {
  const entity = resolveEntity(entityName);
  const rows = await seqInst.query(
    `SELECT column_name AS name, data_type AS type FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = :table AND column_name IN (:columns)`,
    { ...SELECT, replacements: { table: entity.table, columns: entity.columns } });
  const fold = (t) => {
    const d = (t || '').toLowerCase();
    if (/^(smallint|integer|bigint)$/.test(d)) return 'int';
    if (/^(numeric|real|double precision|decimal)$/.test(d)) return 'numeric';
    if (d === 'date') return 'date';
    if (d.startsWith('timestamp')) return 'timestamp';
    if (d === 'boolean') return 'boolean';
    return 'text';
  };
  return new Map(rows.map((r) => [r.name, fold(r.type)]));
}

/**
 * Field universe for the workflow's entity: whitelisted ENTITY_COLUMN names,
 * plus every distinct ENTITY_ATTRIBUTE name any study declares on the entity
 * in study_attribute — not only the assigned studies, so a worklist can read
 * an attribute before the studies it will run on are chosen. Each carries
 * attribute_master.data_type and how many of `studyIds` (the assigned studies,
 * or just one) define it; attributes some workflow tracks status in are
 * flagged, since their stored value is a status id.
 *
 * `studyIds` on each row names the assigned studies that define it, so the
 * studio can say which studies lack it: saving worklists that read an
 * attribute an assigned study lacks is refused (ATTRIBUTES_MISSING), and the
 * studio offers to declare it there instead.
 *
 * With no `studyIds`, both counts are 0: there is no assigned study to count
 * against.
 */
async function fetchAvailableFields(entityName, studyIds) {
  const types = await fetchColumnTypes(entityName);
  const columns = entityColumns(entityName).map((c) => ({
    fieldSource: 'ENTITY_COLUMN',
    fieldName: c,
    displayName: null,
    dataType: types.has(c) ? types.get(c) : null,
    availableInStudies: studyIds.length,
    totalStudies: studyIds.length,
    studyIds,
    isStatusAttribute: false
  }));

  const scoped = studyIds.length > 0;
  const studyScope = scoped ? 'AND sa.study_id IN (:studyIds)' : '';
  const claimScope = scoped ? 'AND wa.study_id IN (:studyIds)' : '';
  const rows = await seqInst.query(
    `WITH names AS (
       -- A row with no study_id declares the attribute for the entity in every study.
       SELECT sa.attribute_name, max(sa.display_name) AS display_name, bool_or(sa.study_id IS NULL) AS is_global
         FROM study_attribute sa
        WHERE sa.entity = :entityName AND sa.is_deleted = 0
        GROUP BY sa.attribute_name
     ), declared AS (
       SELECT sa.attribute_name, count(DISTINCT sa.study_id)::int AS studies,
              array_agg(DISTINCT sa.study_id ORDER BY sa.study_id) AS study_ids
         FROM study_attribute sa
        WHERE sa.entity = :entityName ${studyScope} AND sa.is_deleted = 0
        GROUP BY sa.attribute_name
     )
     SELECT n.attribute_name AS "fieldName", n.display_name AS "displayName", n.is_global AS "isGlobal",
            coalesce(d.studies, 0) AS "availableInStudies", d.study_ids AS "studyIds",
            (SELECT max(am.data_type) FROM attribute_master am WHERE am.attribute_name = n.attribute_name AND am.is_deleted = 0) AS "dataType",
            -- A status of a workflow on this entity, or on one stored in the same tables.
            EXISTS (SELECT 1 FROM workflow_assignment wa JOIN workflows w ON w.workflow_id = wa.workflow_id AND w.is_deleted = 0
                     WHERE wa.is_deleted = 0 AND w.entity_name IN (:sharing) ${claimScope}
                       AND wa.status_attribute_name = n.attribute_name) AS "isStatusAttribute"
       FROM names n
       LEFT JOIN declared d ON d.attribute_name = n.attribute_name
      ORDER BY n.attribute_name`,
    { ...SELECT, replacements: { entityName, studyIds, sharing: entitiesSharingRecords(entityName) } });
  const attributes = rows.map((r) => ({
    fieldSource: 'ENTITY_ATTRIBUTE',
    fieldName: r.fieldName,
    // Labelled so the picker shows the value is a workflow position, not data.
    displayName: r.isStatusAttribute ? `${r.displayName || r.fieldName} (status)` : r.displayName,
    dataType: r.dataType,
    // Declared with no study_id: defined in every study, so in all of these.
    availableInStudies: !scoped ? 0 : r.isGlobal ? studyIds.length : r.availableInStudies,
    totalStudies: studyIds.length,
    // bigint[] arrives as strings; null where no study defines it.
    studyIds: !scoped ? [] : r.isGlobal ? [...studyIds] : (r.studyIds || []).map(Number),
    isStatusAttribute: r.isStatusAttribute
  }));
  return [...columns, ...attributes];
}

/**
 * Status-attribute candidates for (study, entity), each flagged with the
 * workflow that already tracks status in it. A claim only counts when the
 * claiming workflow governs the same entity: (study, entity, attribute) is
 * the collision rule.
 *
 * Every attribute the study has, which includes the rows with no study_id —
 * those define the attribute in every study. One row per name, the study's
 * own label preferred. The assign dialog checks a study against the worklists
 * from this same list.
 */
async function fetchStatusAttributeCandidates(studyId, entityName) {
  return (await fetchStatusAttributeCandidatesMany([studyId], entityName)).get(studyId) || [];
}

/**
 * The same candidates for a list of studies, keyed by study id — what the
 * assignment dialog needs when planning across a selection, in one round trip
 * and one usage classification instead of one request per study.
 *
 * A row with no study_id declares the attribute in every study; the study's
 * own declaration wins over it, and among several the earliest. Built as
 * "own rows + the global ones the study does not override" so the global
 * declarations are deduplicated once, not once per study: joining them to
 * every study first and deduplicating after made ~100k rows for ~5k answers
 * (1.6 s for the 115 storage studies on workflow_v2_icore, 23 ms this way).
 * Claims are joined as a set for the same reason, not looked up per row.
 */
async function fetchStatusAttributeCandidatesMany(studyIds, entityName) {
  if (!studyIds.length) return new Map();
  const rows = await seqInst.query(
    `WITH wanted AS (SELECT s.study_id FROM study s WHERE s.study_id IN (:studyIds) AND s.is_deleted = 0),
     own AS (
       SELECT DISTINCT ON (sa.study_id, sa.attribute_name) sa.study_id, sa.attribute_name, sa.display_name
         FROM study_attribute sa JOIN wanted t ON t.study_id = sa.study_id
        WHERE sa.entity = :entityName AND sa.is_deleted = 0
        ORDER BY sa.study_id, sa.attribute_name, sa.study_attribute_id
     ), glob AS (
       SELECT DISTINCT ON (sa.attribute_name) sa.attribute_name, sa.display_name
         FROM study_attribute sa
        WHERE sa.entity = :entityName AND sa.is_deleted = 0 AND sa.study_id IS NULL
        ORDER BY sa.attribute_name, sa.study_attribute_id
     ), cand AS (
       SELECT study_id, attribute_name, display_name FROM own
       UNION ALL
       SELECT t.study_id, g.attribute_name, g.display_name
         FROM wanted t CROSS JOIN glob g
        WHERE NOT EXISTS (SELECT 1 FROM own o WHERE o.study_id = t.study_id AND o.attribute_name = g.attribute_name)
     ), claims AS (
       -- (study, records, attribute) is the collision rule: a workflow on this
       -- entity claims, and so does one on an entity stored in the same tables.
       SELECT DISTINCT ON (wa.study_id, wa.status_attribute_name) wa.study_id, wa.status_attribute_name, w.workflow_id, w.workflow_name
         FROM workflow_assignment wa
         JOIN workflows w ON w.workflow_id = wa.workflow_id AND w.is_deleted = 0 AND w.entity_name IN (:sharing)
        WHERE wa.is_deleted = 0 AND wa.study_id IN (SELECT study_id FROM wanted)
        ORDER BY wa.study_id, wa.status_attribute_name, wa.workflow_assignment_id
     )
     SELECT c.study_id AS "studyId", c.attribute_name AS "attributeName", c.display_name AS "displayName",
            cl.workflow_id AS "claimedBy", cl.workflow_name AS "claimedByName"
       FROM cand c
       LEFT JOIN claims cl ON cl.study_id = c.study_id AND cl.status_attribute_name = c.attribute_name
      ORDER BY c.study_id, c.attribute_name`,
    { ...SELECT, replacements: { studyIds, entityName, sharing: entitiesSharingRecords(entityName) } });
  // Usage is a fact about the entity, not a study: one pass over the distinct names.
  const usage = await classifyAttributeUsage(entityName, rows.map((r) => r.attributeName));
  const out = new Map();
  for (const r of rows) {
    const key = Number(r.studyId);
    if (!out.has(key)) out.set(key, []);
    out.get(key).push({
      attributeName: r.attributeName,
      displayName: r.displayName,
      claimedBy: r.claimedBy === null ? null : Number(r.claimedBy),
      claimedByName: r.claimedByName,
      usage: usage.get(r.attributeName)
    });
  }
  return out;
}

/** The ids among `studyIds` that name a live study. */
async function fetchExistingStudyIds(studyIds) {
  if (!studyIds.length) return new Set();
  const rows = await seqInst.query(
    'SELECT study_id AS id FROM study WHERE study_id IN (:studyIds) AND is_deleted = 0',
    { ...SELECT, replacements: { studyIds } });
  return new Set(rows.map((r) => Number(r.id)));
}

/** Whether each EAV table exists here; a standalone dev database lacks most. */
const avTablePresent = new Map();
async function hasAvTable(avTable, options = {}) {
  if (!avTablePresent.has(avTable)) {
    const [row] = await seqInst.query(
      `SELECT to_regclass(quote_ident(current_schema()) || '.' || quote_ident(:t)) IS NOT NULL AS present`,
      { ...SELECT, replacements: { t: avTable }, transaction: options.transaction });
    avTablePresent.set(avTable, row.present);
  }
  return avTablePresent.get(avTable);
}

/** Logical entities stored in the same EAV table as `entityName` — the status guard's TG_ARGV. */
function entitiesSharingAvTable(entityName) {
  return { avTable: resolveEntity(entityName).avTable, sharing: entitiesSharingRecords(entityName) };
}

/**
 * Predicate: `valueExpr` is a value no workflow tracking status in the
 * attribute `:${nameParam}` could have written — it is not the id of any
 * status (live or deleted: a record may still sit in a status deleted since)
 * of a live workflow on an entity sharing the EAV table that holds a live
 * assignment with this attribute. Needs `:sharing` bound.
 *
 * With no such workflow the id set is empty and every value is foreign, so
 * for an unclaimed attribute this is exactly "holds a value".
 */
function foreignValuePredicate(valueExpr, nameParam) {
  return `${valueExpr} NOT IN (
            SELECT CAST(ws.workflow_status_id AS text)
              FROM workflow_status ws
              JOIN workflows w ON w.workflow_id = ws.workflow_id AND w.is_deleted = 0 AND w.entity_name IN (:sharing)
             WHERE EXISTS (SELECT 1 FROM workflow_assignment wa
                            WHERE wa.workflow_id = w.workflow_id AND wa.is_deleted = 0
                              AND wa.status_attribute_name = :${nameParam}))`;
}

/**
 * What each attribute name already is on the entity's EAV table, which is what
 * decides whether it may hold a workflow status:
 *
 *  - STATUS — a live assignment already tracks status in it, on this entity or
 *    another one stored in the same EAV table, and every value it holds is a
 *    status id of such a workflow. The status guard already locks it
 *    everywhere, so reusing it changes nothing for anyone else.
 *  - UNUSED — no record holds a value in it yet.
 *  - DATA   — records hold values in it that no workflow wrote: either no
 *    workflow governs the attribute, or one does but the attribute also holds
 *    values from before it (a legacy status name, say). Choosing it would put
 *    every one of those values, in every study, behind the status guard (the
 *    guard matches on entity + attribute name, not study), the queue could not
 *    read them as a status, and an entry transition would overwrite them.
 *
 * Being claimed used to be enough for STATUS on its own. It is not: one
 * assignment made before this check existed (or around it) would otherwise
 * launder every legacy value in the attribute into "status", and each later
 * workflow would take the attribute on that strength.
 *
 * Checked by name across all studies, for the same reason as the guard.
 */
async function classifyAttributeUsage(entityName, attributeNames, options = {}) {
  const names = [...new Set(attributeNames)];
  if (!names.length) return new Map();
  const { avTable, sharing } = entitiesSharingAvTable(entityName);
  const present = await hasAvTable(avTable, options);
  /*
   * One uncorrelated EXISTS per name, each naming its attribute as a literal
   * (replacements are inlined). Correlated on a column instead, the planner
   * cannot see which name it is probing, guesses a quick hit, and seq-scans
   * the whole EAV table for every name that has no values — 40 s for one
   * study's list on a real storage_attribute_value. With the literal it reads
   * the column statistics and takes the attribute_name index where that pays.
   *
   * For an unclaimed name the NOT IN set is empty, so the probe stops at the
   * first value as before. For a claimed one whose values are all status ids
   * it reads every row of that attribute to prove it: a hashed anti-join over
   * one attribute's rows, paid only by names a workflow already tracks.
   */
  const replacements = { sharing };
  const probes = names.map((name, i) => {
    replacements[`n${i}`] = name;
    const foreign = present
      ? `EXISTS (SELECT 1 FROM ${avTable} v WHERE v.attribute_name = :n${i} AND v.is_deleted = 0 AND v.attribute_value IS NOT NULL
                   AND ${foreignValuePredicate('v.attribute_value', `n${i}`)})`
      : 'false';
    return `SELECT CAST(:n${i} AS text) AS name, ${foreign} AS foreign_held`;
  });
  const rows = await seqInst.query(
    `SELECT p.name AS "attributeName",
            CASE
              WHEN p.foreign_held THEN 'DATA'
              WHEN EXISTS (SELECT 1 FROM workflow_assignment wa
                             JOIN workflows w ON w.workflow_id = wa.workflow_id AND w.is_deleted = 0
                            WHERE wa.is_deleted = 0 AND w.entity_name IN (:sharing) AND wa.status_attribute_name = p.name)
                THEN 'STATUS'
              ELSE 'UNUSED'
            END AS usage
       FROM (${probes.join('\n UNION ALL ')}) p`,
    { ...SELECT, replacements, transaction: options.transaction });
  return new Map(rows.map((r) => [r.attributeName, r.usage]));
}

/**
 * For the refusal message of a DATA attribute: how many live values no
 * workflow wrote, a few of them, and the workflows that already track status
 * in the attribute (empty unless it was claimed over data).
 */
async function sampleAttributeValues(entityName, attributeName, options = {}) {
  const { avTable, sharing } = entitiesSharingAvTable(entityName);
  const replacements = { attributeName, sharing };
  const trackedBy = (await seqInst.query(
    `SELECT DISTINCT w.workflow_id AS "workflowId", w.workflow_name AS "workflowName"
       FROM workflow_assignment wa
       JOIN workflows w ON w.workflow_id = wa.workflow_id AND w.is_deleted = 0 AND w.entity_name IN (:sharing)
      WHERE wa.is_deleted = 0 AND wa.status_attribute_name = :attributeName
      ORDER BY w.workflow_id`,
    { ...SELECT, replacements, transaction: options.transaction }))
    .map((r) => ({ workflowId: Number(r.workflowId), workflowName: r.workflowName }));
  if (!(await hasAvTable(avTable, options))) return { count: 0, examples: [], trackedBy };
  const foreign = `attribute_name = :attributeName AND is_deleted = 0 AND attribute_value IS NOT NULL
                   AND ${foreignValuePredicate('attribute_value', 'attributeName')}`;
  const [counted] = await seqInst.query(
    `SELECT count(*)::int AS n FROM ${avTable} WHERE ${foreign}`,
    { ...SELECT, replacements, transaction: options.transaction });
  const examples = await seqInst.query(
    `SELECT DISTINCT attribute_value AS v FROM (
       SELECT attribute_value FROM ${avTable} WHERE ${foreign} LIMIT 200) s
      LIMIT 3`,
    { ...SELECT, replacements, transaction: options.transaction });
  return { count: counted.n, examples: examples.map((e) => e.v), trackedBy };
}

/**
 * The entity registry as the studio needs it: every entity a workflow can
 * govern, with the columns it may use as ENTITY_COLUMN fields, and whether
 * this database actually carries the records.
 *
 * `isAvailable` is false where the record table is absent — a standalone dev
 * database only installs `storage` — which is the difference between an
 * entity a workflow can be authored on and one it can be assigned a study on.
 */
async function fetchEntities() {
  const names = Object.keys(ENTITIES);
  const tables = names.map((name) => ENTITIES[name].table);
  const rows = await seqInst.query(
    `SELECT t AS name, to_regclass(quote_ident(current_schema()) || '.' || quote_ident(t)) IS NOT NULL AS present
       FROM unnest(ARRAY[:tables]::text[]) AS t`,
    { ...SELECT, replacements: { tables } });
  const present = new Map(rows.map((r) => [r.name, r.present === true]));
  return names.map((entityName) => ({
    entityName,
    recordTable: ENTITIES[entityName].table,
    isAvailable: present.get(ENTITIES[entityName].table) === true,
    columns: entityColumns(entityName)
  }));
}

module.exports = {
  fetchWorkflows,
  findWorkflowByName,
  insertWorkflow,
  setWorkflowState,
  deleteWorkflowCascade,
  fetchColumnTypes,
  fetchAvailableFields,
  fetchStatusAttributeCandidates,
  fetchStatusAttributeCandidatesMany,
  fetchExistingStudyIds,
  classifyAttributeUsage,
  sampleAttributeValues,
  fetchEntities
};
