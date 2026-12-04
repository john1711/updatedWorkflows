/*
 * SQL for the worklist runtime: reading queue metadata, building the queue
 * query, and moving a record through a transition.
 *
 * Two rules hold everywhere in this file:
 *
 *  - **Every user-supplied value is bound**, never interpolated. Bound values
 *    are collected in a plain object (named `boundValues` below) and handed to
 *    Sequelize as `replacements`, which turns `:name` into a real parameter.
 *  - **The only interpolated identifiers** (table names, column names) come
 *    from `entityRegistry`, which is a static list, or from an entity's column
 *    whitelist, which is checked before use. Nothing from the request reaches
 *    the SQL text itself.
 *
 * Layout: metadata reads, then column resolution, then the row predicates
 * ("narrowing"), then the queue query itself, then transitions.
 */

const path = require('path');
const { seqInst } = require(path.resolve(__dirname, '../../../../db/sequelize'));
const { entitiesSharingRecords, studyScope } = require('./entityRegistry');
const { fetchColumnTypes } = require('./workflows');

/** Spread into every read so Sequelize returns plain rows instead of metadata. */
const SELECT_OPTIONS = { type: seqInst.QueryTypes.SELECT };

/**
 * Workflow states whose worklists can actually be opened.
 *
 * Inactive is deliberately absent: pausing a workflow takes its queues out of
 * "my queues" and out of every runtime read in one move, which is what makes
 * the pause total rather than a set of rules each caller has to remember.
 * Retired stays runnable because its in-flight records still have to be worked
 * off; only new entries are refused.
 */
const RUNTIME_STATES = ['Active', 'Retired'];

/** Runs a read-only query and returns its rows. */
function select(sql, replacements) {
  return seqInst.query(sql, { ...SELECT_OPTIONS, replacements });
}

/* ===================================================================== */
/* Worklist metadata                                                     */
/* ===================================================================== */

/** A worklist with its workflow; `entityName` is the workflow's anchor. */
async function fetchWorklist(worklistId) {
  const rows = await select(
    `SELECT l.worklist_id AS "worklistId", l.worklist_name AS "worklistName", w.entity_name AS "entityName",
            l.worklist_type AS "worklistType", l.handler_name AS "handlerName", l.is_active AS "isActive",
            l.status_attribute_name AS "worklistStatusAttribute",
            w.workflow_id AS "workflowId", w.workflow_name AS "workflowName", w.workflow_state AS "workflowState"
       FROM worklist l JOIN workflows w ON w.workflow_id = l.workflow_id AND w.is_deleted = 0
      WHERE l.worklist_id = :worklistId AND l.is_deleted = 0`,
    { worklistId });

  if (!rows[0]) return null;
  return {
    ...rows[0],
    worklistId: Number(rows[0].worklistId),
    workflowId: Number(rows[0].workflowId)
  };
}

async function roleCanOpenWorklist(worklistId, roleId) {
  const rows = await select(
    'SELECT 1 FROM worklist_role WHERE worklist_id = :worklistId AND role_id = :roleId AND is_deleted = 0',
    { worklistId, roleId });
  return rows.length > 0;
}

async function fetchQueueStatuses(worklistId) {
  const rows = await select(
    `SELECT s.workflow_status_id AS id, s.status_name AS name, s.sequence_order AS "sequenceOrder"
       FROM worklist_status ws JOIN workflow_status s ON s.workflow_status_id = ws.workflow_status_id AND s.is_deleted = 0
      WHERE ws.worklist_id = :worklistId AND ws.is_deleted = 0
      ORDER BY s.sequence_order`,
    { worklistId });
  return rows.map((row) => ({ ...row, id: Number(row.id) }));
}

/**
 * The workflow's initial status, or null if it has none. Auto-entry needs it:
 * it is where a record that the workflow does not yet hold is shown to be.
 */
async function fetchInitialStatus(workflowId) {
  const rows = await select(
    `SELECT workflow_status_id AS id, status_name AS name FROM workflow_status
      WHERE workflow_id = :workflowId AND is_deleted = 0 AND is_initial = true
      ORDER BY workflow_status_id LIMIT 1`,
    { workflowId });
  return rows[0] ? { id: Number(rows[0].id), name: rows[0].name } : null;
}

/**
 * The live status ids of the workflow — what "this record is in this workflow"
 * means when reading a status attribute.
 *
 * The attribute holds a workflow_status_id as text, and the same attribute on
 * the same records may already hold ids from a workflow that governed them
 * before (an icorev5 database carries values written by the pre-v2 schema).
 * Such a value belongs to no status of this workflow, so the record is not in
 * it, and the entry transition is what brings it in.
 */
async function fetchWorkflowStatusIds(workflowId) {
  const rows = await select(
    'SELECT workflow_status_id AS id FROM workflow_status WHERE workflow_id = :workflowId AND is_deleted = 0',
    { workflowId });
  return rows.map((row) => Number(row.id));
}

/** Every status name of the workflow, including soft-deleted ones (history needs them). */
async function fetchStatusNames(workflowId) {
  const rows = await select(
    'SELECT workflow_status_id AS id, status_name AS name FROM workflow_status WHERE workflow_id = :workflowId',
    { workflowId });
  return new Map(rows.map((row) => [Number(row.id), row.name]));
}

/** Scope (design doc 3, lookup 2): the workflow's live assignments, i.e. its studies. */
async function fetchAssignments(workflowId) {
  const rows = await select(
    `SELECT wa.workflow_assignment_id AS "assignmentId", wa.study_id AS "studyId", NULLIF(st.short_name, '') AS "studyName",
            st.study_identifier AS "studyIdentifier", w.entity_name AS "entityName", wa.status_attribute_name AS "statusAttributeName"
       FROM workflow_assignment wa
       JOIN workflows w ON w.workflow_id = wa.workflow_id
       LEFT JOIN study st ON st.study_id = wa.study_id
      WHERE wa.workflow_id = :workflowId AND wa.is_deleted = 0
      ORDER BY wa.study_id`,
    { workflowId });
  return rows.map((row) => ({
    ...row,
    assignmentId: Number(row.assignmentId),
    studyId: Number(row.studyId)
  }));
}

/**
 * The workflow's live assignments a worklist covers: those keeping their
 * status in the worklist's status attribute, or all of them when it names
 * none. The one place the runtime decides which studies a worklist spans, so
 * the records list, counts, single record, transitions and history all agree.
 */
function scopeAssignments(worklist, assignments) {
  if (!worklist.worklistStatusAttribute) return assignments;
  return assignments.filter((assignment) => assignment.statusAttributeName === worklist.worklistStatusAttribute);
}

/** "My queues": active worklists of runnable workflows the role may open. */
async function fetchWorklistsForRole(roleId) {
  const rows = await select(
    `SELECT l.worklist_id AS "worklistId", l.worklist_name AS "worklistName", w.entity_name AS "entityName",
            l.worklist_type AS "worklistType", l.status_attribute_name AS "worklistStatusAttribute",
            w.workflow_id AS "workflowId", w.workflow_name AS "workflowName",
            w.workflow_state AS "workflowState"
       FROM worklist l
       JOIN workflows w ON w.workflow_id = l.workflow_id AND w.is_deleted = 0 AND w.workflow_state IN (:states)
      WHERE l.is_deleted = 0 AND l.is_active = true
        AND EXISTS (SELECT 1 FROM worklist_role wr WHERE wr.worklist_id = l.worklist_id AND wr.role_id = :roleId AND wr.is_deleted = 0)
      ORDER BY w.workflow_name, l.worklist_name`,
    { roleId, states: RUNTIME_STATES });
  return rows.map((row) => ({
    ...row,
    worklistId: Number(row.worklistId),
    workflowId: Number(row.workflowId)
  }));
}

/* ===================================================================== */
/* Columns                                                               */
/* ===================================================================== */

/** Design doc 3, query 4: int/numeric/number -> number, date -> date, else text. */
function deriveFilterType(dataType) {
  const type = (dataType || '').toLowerCase();
  if (/int|numeric|number/.test(type)) return 'number';
  if (type.includes('date')) return 'date';
  return 'text';
}

/**
 * Resolved columns of a SYSTEM worklist for one study (design doc 3, query 4).
 * One field list serves every study; `studyId` only decides availability.
 * Returns every configured field, hidden ones included — callers pick
 * `isVisible` for the SELECT list, `isFilter` for accepted filter keys and
 * `isSortable` for accepted sort keys.
 *
 * A study_attribute row with no study_id declares the attribute for the
 * entity in every study, so it makes the field available here too; the
 * study's own row, when it has one, still supplies the label.
 */
async function resolveColumns(worklistId, studyId, entityName) {
  const rows = await select(
    `SELECT wf.field_source AS "fieldSource", wf.field_name AS "fieldName", wf.display_name AS "displayName",
            wf.display_order AS "displayOrder", wf.is_visible AS "isVisible", wf.is_filter AS "isFilter",
            wf.is_sortable AS "isSortable", wf.filter_type AS "filterType", am.data_type AS "dataType", sa.display_name AS "studyDisplayName",
            (wf.field_source = 'ENTITY_COLUMN' OR sa.attribute_name IS NOT NULL) AS "isAvailable"
       FROM worklist_field wf
       LEFT JOIN LATERAL (SELECT s.attribute_name, s.display_name FROM study_attribute s
                           WHERE wf.field_source = 'ENTITY_ATTRIBUTE' AND (s.study_id = :studyId OR s.study_id IS NULL)
                             AND s.entity = :entityName AND s.attribute_name = wf.field_name AND s.is_deleted = 0
                           ORDER BY s.study_id IS NULL, s.study_attribute_id LIMIT 1) sa ON true
       LEFT JOIN LATERAL (SELECT m.data_type FROM attribute_master m
                           WHERE wf.field_source = 'ENTITY_ATTRIBUTE' AND m.attribute_name = wf.field_name AND m.is_deleted = 0
                           ORDER BY m.attribute_master_id LIMIT 1) am ON true
      WHERE wf.worklist_id = :worklistId AND wf.is_deleted = 0
      ORDER BY wf.display_order, wf.worklist_field_id`,
    { worklistId, studyId, entityName });

  // Only worth a round trip when at least one field is a real table column.
  const hasEntityColumn = rows.some((row) => row.fieldSource === 'ENTITY_COLUMN');
  const columnTypes = hasEntityColumn ? await fetchColumnTypes(entityName) : new Map();

  return rows.map((row) => {
    const sourceType = row.fieldSource === 'ENTITY_COLUMN'
      ? columnTypes.get(row.fieldName)
      : row.dataType;

    return {
      fieldName: row.fieldName,
      fieldSource: row.fieldSource,
      // The author's label wins, then the study's, then the raw name.
      displayName: row.displayName || row.studyDisplayName || row.fieldName,
      displayOrder: row.displayOrder,
      isVisible: row.isVisible,
      isFilter: row.isFilter,
      isSortable: row.isSortable,
      filterType: row.filterType || deriveFilterType(sourceType),
      isAvailable: row.isAvailable
    };
  });
}

/**
 * How the assignment's status attribute is labelled for one study.
 *
 * The queue always has a status column, and what it is called belongs to the
 * study: the same workflow tracks status in `image_status` for one and in
 * `abbvie_demo_464_image_status` for another, each with its own
 * `study_attribute.display_name`. Falls back to the attribute name, which is
 * what the picker shows when a study never set a label.
 */
async function fetchStatusAttributeDisplay(studyId, entityName, attributeName) {
  const rows = await select(
    `SELECT NULLIF(sa.display_name, '') AS "displayName" FROM study_attribute sa
      WHERE (sa.study_id = :studyId OR sa.study_id IS NULL) AND sa.entity = :entityName
        AND sa.attribute_name = :attr AND sa.is_deleted = 0
      ORDER BY sa.study_id IS NULL, sa.study_attribute_id LIMIT 1`,
    { studyId, entityName, attr: attributeName });
  return (rows[0] && rows[0].displayName) || attributeName;
}

/**
 * Status attributes live on (study, entity), each owned by one workflow. A
 * stored value is a workflow_status_id, so any column naming one is shown —
 * and filtered — by status name (design doc 2), including the status of a
 * *different* workflow governing the same records — including one on an
 * entity stored in the same tables (a pipeline workflow over storage rows).
 * Returns Map(attributeName -> { workflowId, byId: Map(id -> name), byName: Map(name -> id) }).
 */
async function fetchStatusAttributeLabels(studyId, entityName) {
  const rows = await select(
    `SELECT wa.status_attribute_name AS attr, w.workflow_id AS "workflowId", s.workflow_status_id AS id, s.status_name AS name, s.is_deleted AS "isDeleted"
       FROM workflow_assignment wa
       JOIN workflows w ON w.workflow_id = wa.workflow_id AND w.is_deleted = 0 AND w.entity_name IN (:sharing)
       JOIN workflow_status s ON s.workflow_id = w.workflow_id
      WHERE wa.study_id = :studyId AND wa.is_deleted = 0`,
    { studyId, sharing: entitiesSharingRecords(entityName) });

  const labelsByAttribute = new Map();
  for (const row of rows) {
    if (!labelsByAttribute.has(row.attr)) {
      labelsByAttribute.set(row.attr, {
        workflowId: Number(row.workflowId),
        byId: new Map(),
        byName: new Map()
      });
    }
    const labels = labelsByAttribute.get(row.attr);

    // Reading a stored value needs the deleted statuses too; offering a name
    // to filter by does not, so only live ones go into byName.
    labels.byId.set(Number(row.id), row.name);
    if (row.isDeleted === 0) labels.byName.set(row.name, Number(row.id));
  }
  return labelsByAttribute;
}

/* ===================================================================== */
/* Narrowing: worklist_filter                                            */
/* ===================================================================== */

/**
 * Predicates in force for this caller (design doc 10.1): every all-roles row
 * plus the rows scoped to the caller's role, ANDed together.
 */
async function fetchWorklistFilters(worklistId, roleId) {
  const rows = await select(
    `SELECT worklist_filter_id AS id, role_id AS "roleId", field_source AS "fieldSource", field_name AS "fieldName",
            operator, value_source AS "valueSource", value_literal AS "valueLiteral"
       FROM worklist_filter
      WHERE worklist_id = :worklistId AND is_deleted = 0 AND (role_id IS NULL OR role_id = :roleId)
      ORDER BY role_id NULLS FIRST, worklist_filter_id`,
    { worklistId, roleId });
  return rows.map((row) => ({
    ...row,
    id: Number(row.id),
    roleId: row.roleId === null ? null : Number(row.roleId)
  }));
}

/**
 * The caller's full name, for CURRENT_USER_FULLNAME. Same shape v1 builds
 * everywhere it needs one (api/v1/models/subjects.js), so a predicate written
 * against a `physician_name`-style attribute matches the values that path
 * already stores. Null when the row is missing or unnamed.
 */
async function fetchUserFullName(userName) {
  if (!userName) return null;
  const rows = await select(
    `SELECT btrim(concat_ws(' ', title, name, mname, lname)) AS "fullName"
       FROM user_master WHERE is_deleted = 0 AND user_name = :userName`,
    { userName });
  return rows[0] && rows[0].fullName ? rows[0].fullName : null;
}

/**
 * Resolvers for the right-hand side of a predicate. Every one but LITERAL
 * answers from the caller's identity; LITERAL answers from the row itself,
 * which is what makes it a fixed scope restriction rather than an
 * identity-bound one.
 */
const VALUE_SOURCES = {
  CURRENT_USER_NAME: (identity) => identity.userName,
  CURRENT_USER_ID: (identity) => (
    identity.userId === undefined || identity.userId === null ? null : String(identity.userId)
  ),
  CURRENT_USER_FULLNAME: (identity) => identity.userFullName,
  LITERAL: (identity, filter) => filter.valueLiteral
};

/**
 * Attribute names among `names` that this study actually defines for the
 * entity — its own rows, or a row with no study_id, which defines it in every
 * study.
 */
async function fetchDefinedAttributes(studyId, entityName, names) {
  if (!names.length) return new Set();
  const rows = await select(
    `SELECT DISTINCT attribute_name AS name FROM study_attribute
      WHERE (study_id = :studyId OR study_id IS NULL) AND entity = :entityName
        AND attribute_name IN (:names) AND is_deleted = 0`,
    { studyId, entityName, names });
  return new Set(rows.map((row) => row.name));
}

/**
 * A narrowing that matches nothing, with the reason why. `where: ['false']`
 * means callers need no special case: the fragment simply returns no rows.
 */
function blockEverything(reason) {
  return { where: ['false'], replacements: {}, blocked: reason };
}

/**
 * SQL testing whether the bound value `:param` appears in a comma-delimited
 * stored value. With no delimiter present it degenerates to equality, so IN is
 * a strict superset of EQ.
 */
function listContains(valueExpression, param) {
  return `:${param} = ANY(ARRAY(SELECT btrim(e) FROM unnest(string_to_array(${valueExpression}, ',')) e))`;
}

/**
 * The value a predicate compares against, resolved from the caller's identity
 * (or read off the row, for LITERAL). Returns null when it cannot be resolved,
 * which is what makes the queue fail closed.
 */
function resolveFilterValue(filter, identity) {
  const resolve = VALUE_SOURCES[filter.valueSource];
  if (!resolve) return null;
  const value = resolve(identity, filter);
  if (value === null || value === undefined || value === '') return null;
  return String(value);
}

/** Why a predicate we could not resolve empties the queue, in words. */
function unresolvedValueReason(filter) {
  // A literal that arrived empty is a broken row, not a user we cannot
  // resolve — either way the queue fails closed rather than fails open.
  if (filter.valueSource === 'LITERAL') {
    return `'${filter.fieldName}' is bound to a literal that carries no value.`;
  }
  return `'${filter.fieldName}' is bound to ${filter.valueSource}, which could not be resolved for this user.`;
}

/**
 * One predicate against a real column of the entity table (alias `t`).
 * Returns the SQL fragment.
 */
function columnPredicate(filter, columnName, param) {
  const column = `t."${columnName}"`;
  if (filter.operator === 'EQ') return `CAST(${column} AS text) = :${param}`;
  // IS DISTINCT FROM, so a record holding no value reads as not-equal —
  // matching what NOT EXISTS does on the attribute side.
  if (filter.operator === 'NOT_EQ') return `CAST(${column} AS text) IS DISTINCT FROM :${param}`;
  if (filter.operator === 'IN') return listContains(`CAST(${column} AS text)`, param);
  return `${column} IS NOT NULL AND CAST(${column} AS text) <> ''`;
}

/**
 * One predicate against an EAV attribute row. Compares via EXISTS / NOT EXISTS
 * rather than against a joined row — see the note on buildNarrowing.
 */
function attributePredicate(entity, filter, param) {
  const attributeRow = `SELECT 1 FROM ${entity.avTable} nx WHERE nx.${entity.avFk} = t.${entity.pk}
                  AND nx.is_deleted = 0 AND nx.attribute_name = :${param}n`;

  if (filter.operator === 'EQ') return `EXISTS (${attributeRow} AND nx.attribute_value = :${param})`;
  if (filter.operator === 'NOT_EQ') return `NOT EXISTS (${attributeRow} AND nx.attribute_value = :${param})`;
  if (filter.operator === 'IN') return `EXISTS (${attributeRow} AND ${listContains('nx.attribute_value', param)})`;
  return `EXISTS (${attributeRow} AND nx.attribute_value IS NOT NULL AND nx.attribute_value <> '')`;
}

/**
 * Turns the caller's filters into WHERE fragments against alias `t` for one
 * assignment. The result belongs in the engine's legal-anchor-ID set, not in
 * one endpoint: the records list, the queue counts, the single-record read and
 * the transition endpoint all narrow through this, or a caller who cannot see
 * a record can still transition it by id.
 *
 * Two rules the design is explicit about (doc 10.1):
 *
 * - **ENTITY_ATTRIBUTE compares via EXISTS / NOT EXISTS, never on a joined
 *   row.** `attribute_value <> :v` drops every record holding no row for that
 *   attribute, which for a segregation-of-duties filter hides exactly the
 *   untouched records it exists to surface. NOT EXISTS keeps them.
 * - **Fail closed.** A predicate naming an attribute the study does not define,
 *   or bound to an identity value we cannot resolve, empties the queue for that
 *   study. Skipping it would fail open and silently drop the control; reusing
 *   the `is_available` display logic here would do the same.
 *
 * Returns { where, replacements, blocked }. When `blocked` is set the fragment
 * is already `false`, so callers need no special case to return nothing.
 */
async function buildNarrowing(entity, assignment, filters, identity) {
  const where = [];
  const boundValues = {};
  if (!filters || !filters.length) return { where, replacements: boundValues, blocked: null };

  // Which of the attributes these predicates name does the study actually
  // define? One round trip for all of them.
  const attributeNames = [...new Set(
    filters.filter((f) => f.fieldSource === 'ENTITY_ATTRIBUTE').map((f) => f.fieldName)
  )];
  const definedAttributes = await fetchDefinedAttributes(assignment.studyId, entity.entityName, attributeNames);
  const allowedColumns = new Set(entity.columns);

  for (let i = 0; i < filters.length; i += 1) {
    const filter = filters[i];
    // Prefix `x` keeps these parameter names clear of applyFilters', which uses `f`.
    const param = `x${i}`;
    const testsPresenceOnly = filter.operator === 'IS_NOT_EMPTY';

    if (!testsPresenceOnly) {
      const value = resolveFilterValue(filter, identity);
      if (value === null) return blockEverything(unresolvedValueReason(filter));
      boundValues[param] = value;
    }

    if (filter.fieldSource === 'ENTITY_COLUMN') {
      if (!allowedColumns.has(filter.fieldName)) {
        return blockEverything(`'${filter.fieldName}' is not a column of '${entity.entityName}'.`);
      }
      where.push(columnPredicate(filter, filter.fieldName, param));
      continue;
    }

    if (!definedAttributes.has(filter.fieldName)) {
      return blockEverything(`attribute '${filter.fieldName}' is not defined for study ${assignment.studyId}.`);
    }
    boundValues[`${param}n`] = filter.fieldName;
    where.push(attributePredicate(entity, filter, param));
  }

  return { where, replacements: boundValues, blocked: null };
}

/**
 * Folds a narrowing result into a query's WHERE list and replacements.
 * Appends to both arguments in place.
 */
function applyNarrowing(narrowing, whereConditions, boundValues) {
  if (!narrowing) return;
  whereConditions.push(...narrowing.where);
  Object.assign(boundValues, narrowing.replacements);
}

/* ===================================================================== */
/* Queue query                                                           */
/* ===================================================================== */

/**
 * How a user-supplied filter value is compared, by the field's declared type:
 * text does a substring match, date matches the calendar day (YYYY-MM-DD) and
 * anything else compares exactly.
 * Returns the value to bind plus a function building the SQL for an expression.
 */
function comparisonFor(filterType, value, param) {
  if (filterType === 'text') {
    return {
      boundValue: `%${value}%`,
      compare: (expression) => `CAST(${expression} AS text) ILIKE :${param}`
    };
  }
  if (filterType === 'date') {
    return {
      boundValue: String(value).slice(0, 10),
      compare: (expression) => `left(CAST(${expression} AS text), 10) = :${param}`
    };
  }
  return {
    boundValue: String(value),
    compare: (expression) => `CAST(${expression} AS text) = :${param}`
  };
}

/**
 * Translates bound filter specs into WHERE fragments against alias `t`,
 * appending the fragments to `whereConditions` and their values to
 * `boundValues`. Shared by the queue and the entry-candidate query.
 *
 * A STATUS filter compares the joined status row, so it only means anything
 * where that join exists; a caller that does not join it must reject those
 * filters before getting here. `statusExpr` is how that status is read — the
 * queue passes one that falls back to the initial status, so filtering by the
 * initial status finds auto-entered records too. An ATTRIBUTE_IN filter is a
 * pre-resolved set of stored values (another workflow's status ids, translated
 * from names).
 */
function applyFilters(entity, allowedColumns, filters, whereConditions, boundValues, statusExpr = 'sv.attribute_value') {
  (filters || []).forEach((filter, i) => {
    // Prefix `f` keeps these parameter names clear of buildNarrowing's, which uses `x`.
    const param = `f${i}`;

    if (filter.fieldSource === 'STATUS') {
      boundValues[param] = filter.value.map(String);
      whereConditions.push(`${statusExpr} IN (:${param})`);
      return;
    }

    if (filter.fieldSource === 'ATTRIBUTE_IN') {
      boundValues[param] = filter.value.map(String);
      boundValues[`${param}n`] = filter.fieldName;
      whereConditions.push(
        `EXISTS (SELECT 1 FROM ${entity.avTable} fa WHERE fa.${entity.avFk} = t.${entity.pk} AND fa.is_deleted = 0
                           AND fa.attribute_name = :${param}n AND fa.attribute_value IN (:${param}))`);
      return;
    }

    const { boundValue, compare } = comparisonFor(filter.filterType, filter.value, param);
    boundValues[param] = boundValue;

    if (filter.fieldSource === 'ENTITY_COLUMN') {
      if (!allowedColumns.has(filter.fieldName)) throw new Error(`column ${filter.fieldName} not allowed`);
      whereConditions.push(compare(`t."${filter.fieldName}"`));
      return;
    }

    boundValues[`${param}n`] = filter.fieldName;
    whereConditions.push(
      `EXISTS (SELECT 1 FROM ${entity.avTable} fa WHERE fa.${entity.avFk} = t.${entity.pk} AND fa.is_deleted = 0
                           AND fa.attribute_name = :${param}n AND ${compare('fa.attribute_value')})`);
  });
}

/** ORDER BY expression for a field sort against alias `t`; falls back to the pk. */
function sortExpression(entity, allowedColumns, sort, boundValues) {
  const spec = sort || {};

  if (spec.fieldSource === 'ENTITY_COLUMN' && allowedColumns.has(spec.fieldName)) {
    return `t."${spec.fieldName}"`;
  }
  if (spec.fieldSource === 'ENTITY_ATTRIBUTE') {
    boundValues.sortAttr = spec.fieldName;
    // max() because the EAV table can in principle hold more than one row.
    return `(SELECT max(so.attribute_value) FROM ${entity.avTable} so WHERE so.${entity.avFk} = t.${entity.pk} AND so.attribute_name = :sortAttr AND so.is_deleted = 0)`;
  }
  return `t.${entity.pk}`;
}

/** ASC unless DESC was explicitly asked for. */
function sortDirection(sortOrder) {
  return String(sortOrder).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
}

/** The ENTITY_COLUMN names worth selecting: whitelisted, and not the pk. */
function selectableColumns(entity, allowedColumns, columnFields) {
  return (columnFields || []).filter((name) => allowedColumns.has(name) && name !== entity.pk);
}

/** `, t."col" AS "col"` per whitelisted ENTITY_COLUMN; the pk is selected already. */
function columnSelect(entity, allowedColumns, columnFields) {
  return selectableColumns(entity, allowedColumns, columnFields)
    .map((name) => `, t."${name}" AS "${name}"`)
    .join('');
}

/** The same columns read back by alias, for selecting out of a wrapping subquery. */
function columnRefs(entity, allowedColumns, columnFields) {
  return selectableColumns(entity, allowedColumns, columnFields)
    .map((name) => `, "${name}"`)
    .join('');
}

/** LIMIT/OFFSET replacements, clamped the same way for every paged query. */
function paginate(spec, boundValues) {
  const count = Math.min(Math.max(+spec.count || 50, 1), 1000);
  const page = Math.max(+spec.page || 1, 1);
  boundValues.limit = count;
  boundValues.offset = (page - 1) * count;
  return { page, count };
}

/**
 * The status ids that mean "this workflow holds the record". Never empty:
 * `IN ()` is a syntax error, and a workflow with no statuses holds nothing, so
 * matching nothing is the right answer.
 */
function heldStatusIds(workflowStatusIds, fallbackStatusIds) {
  const ids = (workflowStatusIds || fallbackStatusIds).map(String);
  return ids.length ? ids : ['-1'];
}

/**
 * Builds the SYSTEM queue query for one assignment (design doc 3, lookup 3).
 * All user input is bound; the only interpolated identifiers come from
 * entityRegistry (static) or the column whitelist (validated when the field
 * was saved and again here via `allowedColumns`).
 *
 * spec: {
 *   entity, assignment, statusIds: number[], workflowStatusIds: number[],
 *   columnFields: string[]                      visible ENTITY_COLUMN names to select
 *   filters: [{ fieldSource, fieldName, filterType, value }]
 *   sort: { fieldSource, fieldName } | { key: 'recordId' | 'status' }, sortOrder
 *   page, count, candidateIds?: number[]        (CUSTOM candidate mode)
 *   narrowing?                                  from buildNarrowing
 *   autoEntry?: boolean, initialStatusId?: number
 * }
 *
 * Auto-entry (`autoEntry`): a record of an assigned study that this workflow
 * does not hold sits at the initial status without a row being written for it,
 * so it is in the queue from the moment it exists. The status row is written by
 * the first transition it is put through (`executeTransition`).
 *
 * "Does not hold" is the entry-candidate predicate: no value in the status
 * attribute, or one that is not a status of this workflow. Hence the join is on
 * `workflowStatusIds` rather than this queue's own `statusIds` — a record
 * parked in another status of the same workflow IS in the workflow and merely
 * not in this queue, which is a different thing from never having entered.
 */
async function buildQueueQuery(spec) {
  const { entity, assignment } = spec;
  const scope = await studyScope(entity);
  const allowedColumns = new Set(entity.columns);
  const autoEntry = spec.autoEntry === true;

  const boundValues = {
    studyId: assignment.studyId,
    statusAttr: assignment.statusAttributeName,
    statusIds: spec.statusIds.map(String),
    workflowStatusIds: heldStatusIds(spec.workflowStatusIds, spec.statusIds)
  };

  // Read the status through the join: no row means the workflow does not hold
  // the record, which under auto-entry is the initial status.
  const statusExpr = autoEntry ? 'COALESCE(sv.attribute_value, :initialStatusId)' : 'sv.attribute_value';
  if (autoEntry) boundValues.initialStatusId = String(spec.initialStatusId);

  const whereConditions = [
    't.is_deleted = 0',
    `t.${entity.pk} IN (SELECT t.${entity.pk} ${scope.fromClause} WHERE ${scope.whereClause})`,
    // In this queue, or — with auto-entry — held by no status of this workflow
    // at all. With auto-entry off this is exactly the inner join it replaces.
    autoEntry
      ? `(sv.${entity.avPk} IS NULL OR sv.attribute_value IN (:statusIds))`
      : `sv.${entity.avPk} IS NOT NULL AND sv.attribute_value IN (:statusIds)`
  ];

  applyFilters(entity, allowedColumns, spec.filters, whereConditions, boundValues, statusExpr);
  applyNarrowing(spec.narrowing, whereConditions, boundValues);

  if (spec.candidateIds) {
    boundValues.candidateIds = spec.candidateIds.length ? spec.candidateIds : [-1];
    whereConditions.push(`t.${entity.pk} IN (:candidateIds)`);
  }

  const fromAndWhere = `FROM ${entity.table} t
       LEFT JOIN ${entity.avTable} sv ON sv.${entity.avFk} = t.${entity.pk} AND sv.attribute_name = :statusAttr
                                 AND sv.is_deleted = 0 AND sv.attribute_value IN (:workflowStatusIds)
      WHERE ${whereConditions.join('\n        AND ')}`;

  const direction = sortDirection(spec.sortOrder);
  const orderExpr = (spec.sort || {}).key === 'status'
    ? `(SELECT ws.sequence_order FROM workflow_status ws WHERE CAST(ws.workflow_status_id AS text) = ${statusExpr})`
    : sortExpression(entity, allowedColumns, spec.sort, boundValues);

  const innerColumns = columnSelect(entity, allowedColumns, spec.columnFields);
  const outerColumns = columnRefs(entity, allowedColumns, spec.columnFields);
  const { page, count } = paginate(spec, boundValues);

  /*
   * One row per record id, even when the entity table holds several rows
   * carrying it.
   *
   * `entityRegistry` declares a pk per entity and the whole runtime treats it
   * as the record's identity — it is what the status attribute hangs off, what
   * a transition names, and what the queue reports. Some platform tables do not
   * enforce it (icorev5's `accession` has no primary key, and its
   * `accession_id` repeats), so the same id can arrive on two physical rows.
   * Listing both is indefensible: they share one status row, so they always
   * showed the same status and a transition on either moved "both".
   *
   * So the window dedupes to the first row per id and reports how many there
   * were in `duplicateRows`, which the queue flags rather than hides — the
   * duplication is a real defect in the data and the column values of the row
   * that lost (an accession_number, say) are genuinely different.
   */
  return {
    rowsSql: `SELECT "recordId", "statusId"${outerColumns}, "duplicateRows"
      FROM (
        SELECT t.${entity.pk} AS "recordId", ${statusExpr} AS "statusId"${innerColumns},
               count(*) OVER (PARTITION BY t.${entity.pk}) AS "duplicateRows",
               row_number() OVER (PARTITION BY t.${entity.pk} ORDER BY ${orderExpr} ${direction} NULLS LAST) AS "rn",
               ${orderExpr} AS "sortKey"
        ${fromAndWhere}
      ) d
      WHERE "rn" = 1
      ORDER BY "sortKey" ${direction} NULLS LAST, "recordId" ${direction}
      LIMIT :limit OFFSET :offset`,
    countSql: `SELECT count(DISTINCT t.${entity.pk})::int AS count ${fromAndWhere}`,
    replacements: boundValues,
    page,
    count
  };
}

/** Runs a built query's rows and count together and shapes the result. */
async function runPagedQuery(query, mapRow) {
  const [rows, totals] = await Promise.all([
    select(query.rowsSql, query.replacements),
    select(query.countSql, query.replacements)
  ]);
  return {
    rows: rows.map(mapRow),
    totalCount: totals[0].count,
    page: query.page,
    count: query.count
  };
}

async function queryQueue(spec) {
  const query = await buildQueueQuery(spec);
  return runPagedQuery(query, (row) => ({
    ...row,
    recordId: Number(row.recordId),
    statusId: Number(row.statusId),
    duplicateRows: Number(row.duplicateRows || 1)
  }));
}

/**
 * Records an entry transition would accept: in the assignment's study, but with
 * no status row under the assignment's status attribute, so in no queue yet.
 * This is the queue query with the status join replaced by its negation — the
 * design's `LEFT JOIN … WHERE sv.<entity>_attribute_value_id IS NULL`.
 *
 * The NOT EXISTS mirrors the guard `executeTransition` re-checks under the row
 * lock (`currentStatusId !== null` -> ALREADY_IN_WORKFLOW), so what this lists
 * is what an entry transition will actually take.
 */
async function buildEntryCandidateQuery(spec) {
  const { entity, assignment } = spec;
  const scope = await studyScope(entity);
  const allowedColumns = new Set(entity.columns);

  const boundValues = {
    studyId: assignment.studyId,
    statusAttr: assignment.statusAttributeName,
    workflowStatusIds: heldStatusIds(spec.workflowStatusIds, [])
  };

  const whereConditions = [
    't.is_deleted = 0',
    `t.${entity.pk} IN (SELECT t.${entity.pk} ${scope.fromClause} WHERE ${scope.whereClause})`,
    // A candidate is a record this workflow does not hold: no value in the
    // status attribute, or one that is not a status of this workflow (a
    // leftover from whatever governed the attribute before). Entering
    // overwrites it; the audit trail keeps the old value.
    `NOT EXISTS (SELECT 1 FROM ${entity.avTable} sv WHERE sv.${entity.avFk} = t.${entity.pk}
                      AND sv.attribute_name = :statusAttr AND sv.is_deleted = 0
                      AND sv.attribute_value IN (:workflowStatusIds))`
  ];

  applyFilters(entity, allowedColumns, spec.filters, whereConditions, boundValues);
  applyNarrowing(spec.narrowing, whereConditions, boundValues);

  const fromAndWhere = `FROM ${entity.table} t
      WHERE ${whereConditions.join('\n        AND ')}`;

  const direction = sortDirection(spec.sortOrder);
  const orderExpr = sortExpression(entity, allowedColumns, spec.sort, boundValues);
  const innerColumns = columnSelect(entity, allowedColumns, spec.columnFields);
  const { page, count } = paginate(spec, boundValues);

  return {
    rowsSql: `SELECT t.${entity.pk} AS "recordId"${innerColumns}
      ${fromAndWhere}
      ORDER BY ${orderExpr} ${direction} NULLS LAST, t.${entity.pk} ${direction}
      LIMIT :limit OFFSET :offset`,
    countSql: `SELECT count(*)::int AS count ${fromAndWhere}`,
    replacements: boundValues,
    page,
    count
  };
}

async function queryEntryCandidates(spec) {
  const query = await buildEntryCandidateQuery(spec);
  return runPagedQuery(query, (row) => ({ ...row, recordId: Number(row.recordId) }));
}

/** EAV values for a page of records: { [recordId]: { [attributeName]: value } }. */
async function fetchAttributeValues(entity, recordIds, attributeNames) {
  if (!recordIds.length || !attributeNames.length) return {};
  const rows = await select(
    `SELECT ${entity.avFk} AS id, attribute_name AS name, attribute_value AS value
       FROM ${entity.avTable}
      WHERE ${entity.avFk} IN (:ids) AND attribute_name IN (:names) AND is_deleted = 0
      ORDER BY ${entity.avPk}`,
    { ids: recordIds, names: attributeNames });

  const valuesByRecord = {};
  for (const row of rows) {
    const recordId = Number(row.id);
    if (!valuesByRecord[recordId]) valuesByRecord[recordId] = {};
    valuesByRecord[recordId][row.name] = row.value;
  }
  return valuesByRecord;
}

/** ENTITY_COLUMN values for specific records (record detail). */
async function fetchColumnValues(entity, recordIds, columns) {
  const allowed = columns.filter((name) => entity.columns.includes(name) && name !== entity.pk);
  if (!recordIds.length) return {};
  const columnList = allowed.map((name) => `, t."${name}" AS "${name}"`).join('');
  const rows = await select(
    `SELECT t.${entity.pk} AS "recordId"${columnList}
       FROM ${entity.table} t WHERE t.${entity.pk} IN (:ids) AND t.is_deleted = 0`,
    { ids: recordIds });
  return Object.fromEntries(rows.map((row) => [Number(row.recordId), row]));
}

/**
 * The first `limit` record ids of the entity in one study, lowest id first —
 * the studio's queue preview. Study scope only: a draft's statuses and filters
 * are not saved yet, so there is no queue to narrow by.
 */
async function fetchSampleRecordIds(entity, studyId, limit) {
  const scope = await studyScope(entity);
  const rows = await select(
    `SELECT DISTINCT t.${entity.pk} AS id ${scope.fromClause} WHERE ${scope.whereClause}
      ORDER BY id LIMIT :limit`,
    { studyId, limit });
  return rows.map((row) => Number(row.id));
}

/**
 * Subset of recordIds that belong to the assignment's study and survive the
 * worklist's narrowing. Both the single-record read and the transition
 * endpoint resolve a record's assignment through here, so a record the filters
 * hide is out of scope for reading and for transitioning alike — which is what
 * stops the predicate from being decoration a caller can step around by id.
 */
async function filterRecordsInStudy(entity, assignment, recordIds, narrowing) {
  if (!recordIds.length) return [];
  const scope = await studyScope(entity);
  const whereConditions = [scope.whereClause, `t.${entity.pk} IN (:ids)`];
  const boundValues = { studyId: assignment.studyId, ids: recordIds };
  applyNarrowing(narrowing, whereConditions, boundValues);

  const rows = await select(
    `SELECT DISTINCT t.${entity.pk} AS id ${scope.fromClause} WHERE ${whereConditions.join(' AND ')}`,
    boundValues);
  return rows.map((row) => Number(row.id));
}

/**
 * How many records the queue holds for one assignment, narrowing included.
 * "My queues" counts what the caller can actually open; the studio's in-use
 * counts deliberately do not narrow, since those answer whether a status still
 * holds records at all.
 *
 * Counts what `buildQueueQuery` lists, auto-entry included — a badge that left
 * the auto-entered records out would disagree with the queue it labels.
 */
async function countQueueRecords(entity, assignment, statusIds, narrowing, opts = {}) {
  if (!statusIds.length) return 0;
  const scope = await studyScope(entity);
  const autoEntry = opts.autoEntry === true;

  const whereConditions = [
    't.is_deleted = 0',
    `t.${entity.pk} IN (SELECT t.${entity.pk} ${scope.fromClause} WHERE ${scope.whereClause})`,
    autoEntry
      ? `(sv.${entity.avPk} IS NULL OR sv.attribute_value IN (:statusIds))`
      : `sv.${entity.avPk} IS NOT NULL AND sv.attribute_value IN (:statusIds)`
  ];
  const boundValues = {
    studyId: assignment.studyId,
    statusAttr: assignment.statusAttributeName,
    statusIds: statusIds.map(String),
    workflowStatusIds: heldStatusIds(opts.workflowStatusIds, statusIds)
  };
  applyNarrowing(narrowing, whereConditions, boundValues);

  const rows = await select(
    // DISTINCT for the same reason the queue dedupes: one record id can sit on
    // several physical rows where the entity table does not enforce its pk.
    `SELECT count(DISTINCT t.${entity.pk})::int AS count
       FROM ${entity.table} t
       LEFT JOIN ${entity.avTable} sv ON sv.${entity.avFk} = t.${entity.pk} AND sv.attribute_name = :statusAttr
                                 AND sv.is_deleted = 0 AND sv.attribute_value IN (:workflowStatusIds)
      WHERE ${whereConditions.join('\n        AND ')}`,
    boundValues);
  return rows[0].count;
}

/** Current status id of a record under an assignment, or null when it has not entered the workflow. */
async function fetchCurrentStatus(entity, assignment, recordId) {
  const rows = await select(
    `SELECT attribute_value AS value FROM ${entity.avTable}
      WHERE ${entity.avFk} = :recordId AND attribute_name = :attr AND is_deleted = 0
      ORDER BY ${entity.avPk}`,
    { recordId, attr: assignment.statusAttributeName });
  return rows.length ? Number(rows[0].value) : null;
}

/* ===================================================================== */
/* Transitions                                                           */
/* ===================================================================== */

async function fetchTransition(workflowId, transitionId) {
  const rows = await select(
    `SELECT workflow_transition_id AS "transitionId", transition_name AS "transitionName", from_status_id AS "fromStatusId",
            to_status_id AS "toStatusId", requires_approval AS "requiresApproval"
       FROM workflow_transition WHERE workflow_transition_id = :transitionId AND workflow_id = :workflowId AND is_deleted = 0`,
    { workflowId, transitionId });

  if (!rows[0]) return null;
  const transition = rows[0];
  return {
    ...transition,
    transitionId: Number(transition.transitionId),
    // Null means an entry transition: it takes a record not yet in the workflow.
    fromStatusId: transition.fromStatusId === null ? null : Number(transition.fromStatusId),
    toStatusId: Number(transition.toStatusId)
  };
}

async function roleCanExecute(transitionId, roleId) {
  const rows = await select(
    'SELECT 1 FROM transition_role WHERE workflow_transition_id = :transitionId AND role_id = :roleId AND is_deleted = 0',
    { transitionId, roleId });
  return rows.length > 0;
}

/** Transitions the role may run from `currentStatusId` (NULL = entry transitions). */
async function fetchAvailableTransitions(workflowId, roleId, currentStatusId) {
  const fromClause = currentStatusId === null
    ? 't.from_status_id IS NULL'
    : 't.from_status_id = :currentStatusId';

  const rows = await select(
    `SELECT t.workflow_transition_id AS "transitionId", t.transition_name AS "transitionName",
            t.to_status_id AS "toStatusId", s.status_name AS "toStatus", t.requires_approval AS "requiresApproval"
       FROM workflow_transition t
       JOIN transition_role tr ON tr.workflow_transition_id = t.workflow_transition_id AND tr.role_id = :roleId AND tr.is_deleted = 0
       JOIN workflow_status s ON s.workflow_status_id = t.to_status_id
      WHERE t.workflow_id = :workflowId AND t.is_deleted = 0
        AND ${fromClause}
      ORDER BY s.sequence_order, t.transition_name`,
    { workflowId, roleId, currentStatusId });

  return rows.map((row) => ({
    ...row,
    transitionId: Number(row.transitionId),
    toStatusId: Number(row.toStatusId)
  }));
}

/** Every transition of the workflow the role may run (for bulk actions and entry into the workflow). */
async function fetchRoleTransitions(workflowId, roleId) {
  const rows = await select(
    `SELECT t.workflow_transition_id AS "transitionId", t.transition_name AS "transitionName",
            fs.status_name AS "fromStatus", ts.status_name AS "toStatus", t.requires_approval AS "requiresApproval"
       FROM workflow_transition t
       JOIN transition_role tr ON tr.workflow_transition_id = t.workflow_transition_id AND tr.role_id = :roleId AND tr.is_deleted = 0
       LEFT JOIN workflow_status fs ON fs.workflow_status_id = t.from_status_id
       JOIN workflow_status ts ON ts.workflow_status_id = t.to_status_id
      WHERE t.workflow_id = :workflowId AND t.is_deleted = 0
      ORDER BY fs.sequence_order NULLS FIRST, ts.sequence_order, t.transition_name`,
    { workflowId, roleId });
  return rows.map((row) => ({ ...row, transitionId: Number(row.transitionId) }));
}

/**
 * Decides whether the transition may run, given what the record's status row
 * says under the lock. Returns null when it may, or the failure to report.
 */
function checkTransitionAllowed(transition, { currentStatusId, effectiveStatusId, queueStatusIds }) {
  if (transition.fromStatusId === null) {
    // An entry transition only applies to a record the workflow does not hold.
    if (currentStatusId !== null) {
      return { ok: false, code: 'ALREADY_IN_WORKFLOW', httpStatus: 409, currentStatusId };
    }
    return null;
  }

  if (effectiveStatusId !== transition.fromStatusId) {
    return { ok: false, code: 'STATUS_MISMATCH', httpStatus: 409, currentStatusId: effectiveStatusId };
  }
  if (!queueStatusIds.includes(effectiveStatusId)) {
    return { ok: false, code: 'NOT_IN_QUEUE', httpStatus: 404, currentStatusId: effectiveStatusId };
  }
  return null;
}

/**
 * Moves one record through one transition in its own DB transaction.
 * The anchor row is locked first so concurrent transitions (including two
 * entry transitions) serialise; the from-status is re-checked under the lock.
 * set_config marks the write as workflow-managed so the status-attribute
 * guard trigger lets it through (transaction-local).
 * Returns { ok: true, fromStatusId } or { ok: false, code, currentStatusId }.
 */
async function executeTransition({
  entity, assignment, recordId, transition, queueStatusIds, workflowStatusIds,
  user, reason, autoEntry, initialStatusId
}) {
  return seqInst.transaction(async (transaction) => {
    const run = (sql, replacements, type) => seqInst.query(sql, {
      replacements,
      transaction,
      ...(type ? { type } : {})
    });
    const selectInTransaction = (sql, replacements) => run(sql, replacements, seqInst.QueryTypes.SELECT);

    // 1. Lock the record so two concurrent transitions serialise.
    const lockedRows = await selectInTransaction(
      `SELECT 1 FROM ${entity.table} WHERE ${entity.pk} = :recordId AND is_deleted = 0 FOR UPDATE`,
      { recordId });
    if (!lockedRows.length) return { ok: false, code: 'RECORD_NOT_FOUND', httpStatus: 404 };

    // 2. Re-read the status row under that lock.
    const statusRows = await selectInTransaction(
      `SELECT ${entity.avPk} AS id, attribute_value AS value FROM ${entity.avTable}
        WHERE ${entity.avFk} = :recordId AND attribute_name = :attr AND is_deleted = 0 FOR UPDATE`,
      { recordId, attr: assignment.statusAttributeName });
    if (statusRows.length > 1) return { ok: false, code: 'MULTIPLE_STATUS_ROWS', httpStatus: 409 };

    const storedStatusId = statusRows.length ? Number(statusRows[0].value) : null;
    // Same rule the entry-candidate listing applies: a value that is not one
    // of this workflow's statuses does not put the record in it. Without this
    // the listing would offer a record the write then refused.
    const currentStatusId = storedStatusId !== null && workflowStatusIds.includes(storedStatusId)
      ? storedStatusId
      : null;
    // Auto-entry: a record the workflow does not hold is at the initial status,
    // so a transition out of it applies and the INSERT below writes the first
    // row. The entry branch still reads the stored row, not this — an explicit
    // entry transition is about never having entered, which stays true here.
    const effectiveStatusId = currentStatusId === null && autoEntry === true
      ? initialStatusId
      : currentStatusId;

    // 3. Check the move is legal from where the record actually is.
    const refusal = checkTransitionAllowed(transition, {
      currentStatusId,
      effectiveStatusId,
      queueStatusIds
    });
    if (refusal) return refusal;

    // 4. Write the new status. set_config tells the guard trigger this write
    //    comes from the workflow and is transaction-local.
    await selectInTransaction("SELECT set_config('icore.workflow_transition', 'on', true)", {});
    const now = new Date();
    const newValue = String(transition.toStatusId);

    // Branch on the row, not on the status: an entry over a foreign value has
    // no current status but does have a row, and inserting a second one would
    // leave the record with MULTIPLE_STATUS_ROWS.
    if (!statusRows.length) {
      await run(
        `INSERT INTO ${entity.avTable} (${entity.avFk}, attribute_name, attribute_value, is_deleted, change_reason_detail, created_by, date_created)
               VALUES (:recordId, :attr, :value, 0, :reason, :user, :now)`,
        { recordId, attr: assignment.statusAttributeName, value: newValue, reason, user, now });
    } else {
      await run(
        `UPDATE ${entity.avTable} SET attribute_value = :value, change_reason_detail = :reason, modified_by = :user, date_modified = :now
                WHERE ${entity.avPk} = :id`,
        { value: newValue, reason, user, now, id: statusRows[0].id });
    }

    // An entry transition starts from no status by definition, so it reports
    // the stored one (none), not the initial status auto-entry showed the
    // record at — the same `null -> to` the status history records for it.
    return { ok: true, fromStatusId: transition.fromStatusId === null ? currentStatusId : effectiveStatusId };
  });
}

/** Status trail from the attribute-value audit table (one row per status change). */
async function fetchStatusHistory(entity, assignment, recordId) {
  return select(
    `SELECT a.audit_id AS "auditId", a.attribute_value AS "statusId", a.is_deleted AS "isDeleted",
            a.change_reason AS "changeReason", a.change_reason_detail AS "changeReasonDetail",
            a.changed_by AS "changedBy", a.date_changed AS "dateChanged"
       FROM aud_${entity.avTable} a
      WHERE a.${entity.avFk} = :recordId AND a.attribute_name = :attr
      ORDER BY a.date_changed, a.audit_id`,
    { recordId, attr: assignment.statusAttributeName });
}

module.exports = {
  RUNTIME_STATES,
  fetchWorklist,
  roleCanOpenWorklist,
  fetchQueueStatuses,
  fetchWorkflowStatusIds,
  fetchInitialStatus,
  fetchStatusNames,
  fetchAssignments,
  scopeAssignments,
  fetchWorklistsForRole,
  resolveColumns,
  fetchStatusAttributeLabels,
  fetchStatusAttributeDisplay,
  fetchWorklistFilters,
  fetchUserFullName,
  buildNarrowing,
  countQueueRecords,
  buildQueueQuery,
  queryQueue,
  buildEntryCandidateQuery,
  queryEntryCandidates,
  fetchAttributeValues,
  fetchColumnValues,
  fetchSampleRecordIds,
  filterRecordsInStudy,
  fetchCurrentStatus,
  fetchTransition,
  roleCanExecute,
  fetchAvailableTransitions,
  fetchRoleTransitions,
  executeTransition,
  fetchStatusHistory
};
