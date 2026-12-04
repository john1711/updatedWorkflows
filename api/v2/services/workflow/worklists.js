/*
 * The end-user runtime: /api/v2/worklists/*.
 *
 * Every endpoint starts by resolving the caller's "legal scope" — what they
 * are allowed to see — and then reads or writes strictly inside it. Nothing
 * below resolveLegalScope trusts the request for which records or studies are
 * reachable.
 *
 * Layout: helpers for scope, then helpers for columns/filters/sorting, then
 * the endpoints themselves.
 */

const path = require('path');
const serviceHelper = require(path.resolve(__dirname, '../../../../utils/serviceHelper'));
const logger = require(path.resolve(__dirname, '../../../../utils/logger')).logger;

const runtime = require('../../models/workflow/worklistRuntime');
const { resolveEntity } = require('../../models/workflow/entityRegistry');
const { getHandler } = require('../../utils/worklistHelper');
const errors = require('../../utils/workflowErrors');

const MAX_BULK_RECORDS = 500;
const RESERVED_SORT_KEYS = ['recordId', 'status'];

/* ------------------------------------------------------------------ */
/* Plumbing                                                           */
/* ------------------------------------------------------------------ */

/**
 * Adapts an async function to the (options, callback) shape icorev5 services
 * expose: resolve -> callback(null, result), throw -> callback(errorResponse).
 */
function run(fn) {
  return async (options, callback) => {
    try {
      callback(null, await fn(options));
    } catch (err) {
      callback(serviceHelper.getErrorResponse(err), undefined);
    }
  };
}

function positiveInt(value, name) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw errors.badRequest(`${name} must be a positive integer`);
  }
  return parsed;
}

/* ------------------------------------------------------------------ */
/* Scope: what this caller is allowed to see                          */
/* ------------------------------------------------------------------ */

/**
 * Auto-entry shows records the workflow does not hold yet at the initial
 * status, so they are in the queue as soon as they exist. Three conditions:
 *
 *  - Active. A Draft workflow is not live, a Retired one takes no new
 *    entries — its in-flight records keep moving, but nothing new arrives —
 *    and a paused (Inactive) one never gets this far: its queues do not open.
 *  - SYSTEM. A CUSTOM handler resolves rows that are already in the workflow
 *    (see getEntryCandidates), so it has no business inventing them.
 *  - this queue lists the initial status. A record at the initial status
 *    belongs in the queues that asked for that status, and no others.
 *
 * Both the queue and the "my queues" badge decide it here, so a badge can
 * never promise a count the queue does not show.
 */
function isAutoEntryEnabled({ workflowState, worklistType, initialStatus, statusIds }) {
  return workflowState === 'Active'
    && worklistType === 'SYSTEM'
    && initialStatus !== null
    && statusIds.includes(initialStatus.id);
}

/**
 * The caller's bound values for the value sources this worklist's filters name.
 * `cache` lets one request resolve the full name once however many worklists
 * ask for it ("my queues" asks per worklist).
 */
async function resolveIdentity(reqUser, filters, cache = {}) {
  const identity = {
    userName: reqUser.user_name,
    userId: reqUser.user_master_id,
    userFullName: null
  };

  // Only paid for when a predicate actually asks for the full name.
  if (filters.some((f) => f.valueSource === 'CURRENT_USER_FULLNAME')) {
    if (cache.fullName === undefined) cache.fullName = await runtime.fetchUserFullName(reqUser.user_name);
    identity.userFullName = cache.fullName;
  }
  return identity;
}

/**
 * Access -> scope -> queue -> narrowing (design doc 3, "the whole engine is
 * four lookups", plus the row predicates of 10.1). Every runtime endpoint
 * starts here; nothing below it trusts the request for which records or
 * studies are reachable.
 *
 * The row grain is the workflow's entity. CUSTOM worklists carry no filters —
 * a handler writes its own predicates, and the engine intersects whatever it
 * returns against this scope anyway (6.5).
 *
 * Returns the bag of facts the endpoints below all need:
 *   worklist, entity, statuses, statusIds, workflowStatusIds, initialStatus,
 *   autoEntry, assignments, filters, identity
 */
async function resolveLegalScope(worklistIdRaw, reqUser) {
  const worklistId = positiveInt(worklistIdRaw, 'worklistId');

  // 1. Does the worklist exist and is it runnable?
  const worklist = await runtime.fetchWorklist(worklistId);

  // A paused workflow is answered before the generic refusal below. Everything
  // else RUNTIME_STATES excludes is a queue the caller was never shown and has
  // no business knowing about, so it reads as "does not exist"; a pause is a
  // deliberate, reversible act on a queue the caller was working in yesterday,
  // and "this is paused" is the only answer that tells them what to do about
  // it. It leaks nothing they did not already have: the id is one they held.
  if (worklist && worklist.workflowState === 'Inactive') {
    throw errors.conflict({
      code: 'WORKFLOW_INACTIVE',
      workflowName: worklist.workflowName,
      message: `Workflow '${worklist.workflowName}' is paused. Its queues stay closed until it is set back to Active.`
    });
  }

  const runnable = worklist && worklist.isActive && runtime.RUNTIME_STATES.includes(worklist.workflowState);
  if (!runnable) throw errors.notFound(`Worklist with id ${worklistId} does not exist.`);

  // 2. May this role open it?
  if (!(await runtime.roleCanOpenWorklist(worklistId, reqUser.role_id))) {
    throw errors.forbidden('Your role cannot open this worklist.');
  }

  // 3. Which statuses and studies does it cover?
  const statuses = await runtime.fetchQueueStatuses(worklistId);
  // The queue's statuses are a subset of the workflow's; "is this record in
  // the workflow at all" is answered by the whole set, not by this queue.
  const workflowStatusIds = await runtime.fetchWorkflowStatusIds(worklist.workflowId);
  // The worklist's own studies: those using its status attribute, or all of them.
  const assignments = runtime.scopeAssignments(worklist, await runtime.fetchAssignments(worklist.workflowId));
  const initialStatus = await runtime.fetchInitialStatus(worklist.workflowId);
  const statusIds = statuses.map((s) => s.id);

  // 4. Which row predicates apply to this caller?
  // All-roles rows plus the caller's role's own rows, ANDed.
  const filters = worklist.worklistType === 'SYSTEM'
    ? await runtime.fetchWorklistFilters(worklistId, reqUser.role_id)
    : [];

  return {
    worklist,
    entity: resolveEntity(worklist.entityName),
    statuses,
    statusIds,
    workflowStatusIds,
    initialStatus,
    autoEntry: isAutoEntryEnabled({
      workflowState: worklist.workflowState,
      worklistType: worklist.worklistType,
      initialStatus,
      statusIds
    }),
    assignments,
    filters,
    // Resolved once per request.
    identity: await resolveIdentity(reqUser, filters)
  };
}

/** The narrowing to apply for one assignment, or null when the caller has no filters. */
function narrowingFor(scope, assignment) {
  if (!scope.filters.length) return null;
  return runtime.buildNarrowing(scope.entity, assignment, scope.filters, scope.identity);
}

/** Human-readable account of what the server is hiding, for the queue header. */
function describeNarrowing(scope) {
  const VERB = { EQ: 'is', NOT_EQ: 'is not', IN: 'includes', IS_NOT_EMPTY: 'is set' };
  const IDENTITY_LABEL = {
    CURRENT_USER_NAME: 'your username',
    CURRENT_USER_ID: 'your user id',
    CURRENT_USER_FULLNAME: 'your full name'
  };

  // A literal is named outright: the same narrowing applies to everyone, so
  // there is nothing to keep back by calling it "a fixed value".
  function describeValue(filter) {
    if (filter.valueSource === 'LITERAL') return `"${filter.valueLiteral}"`;
    return IDENTITY_LABEL[filter.valueSource] || filter.valueSource;
  }

  return scope.filters.map((filter) => {
    // IS_NOT_EMPTY has no value source: "actioned_by is set".
    const value = filter.valueSource ? ` ${describeValue(filter)}` : '';
    return `${filter.fieldName} ${VERB[filter.operator]}${value}`;
  });
}

/** The assignment for the requested study; defaults to the only one when a worklist spans a single study. */
function pickAssignment(scope, studyIdRaw) {
  const studyRequested = studyIdRaw !== undefined && studyIdRaw !== null && studyIdRaw !== '';

  if (studyRequested) {
    const studyId = positiveInt(studyIdRaw, 'studyId');
    const assignment = scope.assignments.find((a) => a.studyId === studyId);
    if (!assignment) throw errors.notFound(`Study ${studyId} is not in the scope of this worklist.`);
    return assignment;
  }

  if (scope.assignments.length === 1) return scope.assignments[0];
  if (scope.assignments.length === 0) throw errors.notFound('This worklist has no study assignments.');

  const studyIds = scope.assignments.map((a) => a.studyId).join(', ');
  throw errors.badRequest(`studyId is required; this worklist spans studies ${studyIds}.`);
}

/**
 * Finds the assignment whose study contains the record, or throws 404.
 * Narrowed, so a record the worklist's filters hide is out of scope here too —
 * the 404 is deliberately the same one an out-of-study id gets.
 */
async function assignmentForRecord(scope, recordId, studyIdRaw) {
  const candidates = studyIdRaw ? [pickAssignment(scope, studyIdRaw)] : scope.assignments;

  for (const assignment of candidates) {
    const narrowing = await narrowingFor(scope, assignment);
    const found = await runtime.filterRecordsInStudy(scope.entity, assignment, [recordId], narrowing);
    if (found.length) return assignment;
  }
  throw errors.notFound(`Record ${recordId} is not in the scope of this worklist.`);
}

function studiesOf(scope) {
  return scope.assignments.map(({ studyId, studyName, studyIdentifier }) =>
    ({ studyId, studyName, studyIdentifier }));
}

/* ------------------------------------------------------------------ */
/* Columns, filters and sorting                                       */
/* ------------------------------------------------------------------ */

/** Resolved columns for one study: worklist_field rows (SYSTEM) or the handler's declaration (CUSTOM). */
async function columnsFor(scope, assignment) {
  if (scope.worklist.worklistType !== 'CUSTOM') {
    return runtime.resolveColumns(scope.worklist.worklistId, assignment.studyId, scope.worklist.entityName);
  }

  const handler = getHandler(scope.worklist.handlerName);
  if (!handler) {
    throw errors.notImplemented(scope.worklist.handlerName
      ? `Worklist handler '${scope.worklist.handlerName}' is not deployed in this environment.`
      : 'This CUSTOM worklist has no handler, so it cannot be served yet.');
  }
  return handler.columns.map((column, index) => ({
    fieldName: column.name,
    fieldSource: 'HANDLER',
    displayName: column.label || column.name,
    displayOrder: index + 1,
    isVisible: true,
    isFilter: !!column.filterable,
    isSortable: !!column.sortable,
    filterType: column.type || 'text',
    isAvailable: true
  }));
}

/**
 * The queue's status column, named after the attribute this study keeps the
 * status in. Always present — a record's status is the one thing every queue
 * shows — so it is described here rather than being authored as a field. The
 * field list is one per workflow and the attribute is per study, so a field
 * row could only ever name one study's attribute and would read "not defined
 * for this study" in all the others.
 */
async function statusColumnFor(scope, assignment) {
  return {
    attributeName: assignment.statusAttributeName,
    displayName: await runtime.fetchStatusAttributeDisplay(
      assignment.studyId, scope.worklist.entityName, assignment.statusAttributeName
    )
  };
}

/** Visible columns are selected; hidden ones exist only to be filtered on (design doc 3). */
function visibleColumns(columns) {
  return columns.filter((column) => column.isVisible);
}

/** ENTITY_COLUMN names to select: visible ones only. */
function selectedColumns(columns) {
  return visibleColumns(columns)
    .filter((column) => column.fieldSource === 'ENTITY_COLUMN')
    .map((column) => column.fieldName);
}

/** Comma-separated or repeated values -> trimmed, non-empty strings. */
function toNameList(value) {
  const raw = Array.isArray(value) ? value : String(value).split(',');
  return raw.map((name) => String(name).trim()).filter(Boolean);
}

/** Status names the caller typed -> this workflow's status ids. */
function statusNamesToIds(scope, value) {
  return toNameList(value).map((name) => {
    const status = scope.statuses.find((s) => s.name === name);
    if (!status) {
      const allowed = scope.statuses.map((s) => s.name).join(', ');
      throw errors.badRequest(`Unknown status '${name}' for this worklist. Allowed: ${allowed}`);
    }
    return status.id;
  });
}

/**
 * A column that names *another* workflow's status attribute stores status ids,
 * so the caller filters it by status name too. Translates those names to the
 * ids actually stored.
 */
function foreignStatusNamesToIds(key, value, labels) {
  return toNameList(value).map((name) => {
    if (!labels.byName.has(name)) {
      const allowed = [...labels.byName.keys()].join(', ');
      throw errors.badRequest(`Unknown status '${name}' for '${key}'. Allowed: ${allowed}`);
    }
    return labels.byName.get(name);
  });
}

/**
 * Turns ?filters[<field>]=value into bound filter specs; unknown, non-filterable
 * and unavailable fields are a 400, never zero rows (design doc 3).
 *
 * The reserved key `status` — and the assignment's own status attribute —
 * filter by status name. A column naming *another* workflow's status
 * attribute takes that workflow's status names too, since its stored value is
 * a status id nobody should have to know.
 */
function buildFilters(scope, assignment, columns, rawFilters, statusLabels) {
  const filters = [];

  for (const [key, value] of Object.entries(rawFilters || {})) {
    if (value === undefined || value === null || value === '') continue;

    // This workflow's own status, under either name.
    if (key === 'status' || key === assignment.statusAttributeName) {
      filters.push({ fieldSource: 'STATUS', value: statusNamesToIds(scope, value) });
      continue;
    }

    const column = columns.find((c) => c.fieldName === key);
    if (!column) throw errors.badRequest(`Unknown filter '${key}'.`);
    if (!column.isFilter) throw errors.badRequest(`Field '${key}' is not filterable on this worklist.`);
    if (!column.isAvailable) {
      throw errors.badRequest(`Attribute '${key}' is not defined for study ${assignment.studyId}; it cannot be filtered.`);
    }
    if (Array.isArray(value) || typeof value === 'object') {
      throw errors.badRequest(`Filter '${key}' takes a single value.`);
    }

    // Another workflow's status attribute: compare against its ids, by name.
    const foreignLabels = column.fieldSource === 'ENTITY_ATTRIBUTE' ? statusLabels.get(key) : null;
    if (foreignLabels) {
      filters.push({
        fieldSource: 'ATTRIBUTE_IN',
        fieldName: key,
        value: foreignStatusNamesToIds(key, value, foreignLabels)
      });
      continue;
    }

    filters.push({
      fieldSource: column.fieldSource,
      fieldName: key,
      filterType: column.filterType,
      value: String(value)
    });
  }

  return filters;
}

/**
 * Sort keys are the reserved ones or a visible, available, sortable column.
 * `reserved` narrows them (entry candidates have no status).
 *
 * is_sortable defaults true, so a field configured before the flag existed is
 * still sortable; turning it off is how an author takes a column out of the
 * sort menu without hiding it.
 */
function buildSort(columns, sortBy, assignment, reserved = RESERVED_SORT_KEYS) {
  if (!sortBy || sortBy === 'recordId') return { key: 'recordId' };
  if (sortBy === 'status' || sortBy === assignment.statusAttributeName) return { key: 'status' };

  const isSortable = (column) => column.isVisible
    && column.isSortable
    && column.isAvailable
    && column.fieldSource !== 'HANDLER';

  const column = columns.find((c) => c.fieldName === sortBy);
  if (!column || !isSortable(column)) {
    const offered = columns.filter(isSortable).map((c) => c.fieldName);
    throw errors.badRequest(`Cannot sort by '${sortBy}'. Use one of: ${[...reserved, ...offered].join(', ')}`);
  }
  return { fieldSource: column.fieldSource, fieldName: column.fieldName };
}

/* ------------------------------------------------------------------ */
/* Turning query rows into grid rows                                  */
/* ------------------------------------------------------------------ */

/**
 * An ENTITY_COLUMN value from a base row. The primary key is never selected
 * under its own name (the runtime aliases it to recordId), so a column naming
 * it reads recordId instead of coming back null.
 */
function entityColumnValue(scope, row, fieldName) {
  return fieldName === scope.entity.pk ? row.recordId : row[fieldName];
}

/** One cell: the raw value, shown by status name where the column holds a status id. */
function readCellValue(scope, column, row, attributesForRecord, statusLabels) {
  if (!column.isAvailable) return null;

  const raw = column.fieldSource === 'ENTITY_COLUMN'
    ? entityColumnValue(scope, row, column.fieldName)
    : attributesForRecord[column.fieldName];

  const labels = column.fieldSource === 'ENTITY_ATTRIBUTE' ? statusLabels.get(column.fieldName) : null;
  if (labels && raw !== undefined && raw !== null) {
    // Fall back to the stored id when it names no status we know.
    return labels.byId.get(Number(raw)) || raw;
  }
  return raw === undefined ? null : raw;
}

/**
 * One value per visible column, keyed by fieldName. An unavailable column is
 * null; a status attribute — this workflow's or another's — is shown by name.
 */
async function columnValues(scope, columns, baseRows, statusLabels) {
  const shown = visibleColumns(columns);
  const recordIds = baseRows.map((row) => row.recordId);
  const attributeNames = shown
    .filter((column) => column.fieldSource === 'ENTITY_ATTRIBUTE' && column.isAvailable)
    .map((column) => column.fieldName);

  const attributesByRecord = await runtime.fetchAttributeValues(scope.entity, recordIds, attributeNames);

  return baseRows.map((row) => {
    const attributes = attributesByRecord[row.recordId] || {};
    const values = {};
    for (const column of shown) {
      values[column.fieldName] = readCellValue(scope, column, row, attributes, statusLabels);
    }
    return values;
  });
}

/** Grid rows: status object + one value per visible column. */
async function hydrateRows(scope, columns, baseRows, statusNames, statusLabels) {
  const values = await columnValues(scope, columns, baseRows, statusLabels);

  return baseRows.map((row, index) => ({
    recordId: row.recordId,
    status: { id: row.statusId, name: statusNames.get(row.statusId) || null },
    values: values[index],
    // Above 1 where the entity table holds several rows under this record id.
    // Sent rather than swallowed: the queue dedupes to keep the grid honest,
    // and the flag is what stops that looking like the data is fine.
    ...(row.duplicateRows > 1 ? { duplicateRows: row.duplicateRows } : {})
  }));
}

/* ------------------------------------------------------------------ */
/* Endpoints                                                          */
/* ------------------------------------------------------------------ */

/**
 * Per-workflow facts "my queues" needs, fetched once however many of that
 * workflow's worklists the caller can open.
 */
function createWorkflowCache() {
  const assignments = new Map();
  const shapes = new Map();

  return {
    async assignmentsFor(workflowId) {
      if (!assignments.has(workflowId)) {
        assignments.set(workflowId, await runtime.fetchAssignments(workflowId));
      }
      return assignments.get(workflowId);
    },
    async shapeFor(workflowId) {
      if (!shapes.has(workflowId)) {
        shapes.set(workflowId, {
          workflowStatusIds: await runtime.fetchWorkflowStatusIds(workflowId),
          initialStatus: await runtime.fetchInitialStatus(workflowId)
        });
      }
      return shapes.get(workflowId);
    }
  };
}

/**
 * GET /worklists — the caller's queues with live counts per study.
 *
 * The counts narrow exactly as the queue does. A count that ignored the
 * filters would advertise work the caller then cannot see, which for a
 * segregation-of-duties filter is the whole population of the queue.
 */
const getMyWorklists = run(async (options) => {
  const roleId = options.reqUser.role_id;
  const worklists = await runtime.fetchWorklistsForRole(roleId);
  const workflows = createWorkflowCache();
  const identityCache = {};
  const data = [];

  for (const worklist of worklists) {
    const statuses = await runtime.fetchQueueStatuses(worklist.worklistId);
    const statusIds = statuses.map((s) => s.id);
    const assignments = runtime.scopeAssignments(worklist, await workflows.assignmentsFor(worklist.workflowId));
    const shape = await workflows.shapeFor(worklist.workflowId);
    const entity = resolveEntity(worklist.entityName);

    // The badge has to count what opening the queue would actually show.
    const autoEntry = isAutoEntryEnabled({
      workflowState: worklist.workflowState,
      worklistType: worklist.worklistType,
      initialStatus: shape.initialStatus,
      statusIds
    });

    const filters = worklist.worklistType === 'SYSTEM'
      ? await runtime.fetchWorklistFilters(worklist.worklistId, roleId)
      : [];
    const identity = await resolveIdentity(options.reqUser, filters, identityCache);

    const studies = [];
    for (const assignment of assignments) {
      const narrowing = filters.length
        ? await runtime.buildNarrowing(entity, assignment, filters, identity)
        : null;
      studies.push({
        studyId: assignment.studyId,
        studyName: assignment.studyName,
        count: await runtime.countQueueRecords(entity, assignment, statusIds, narrowing, {
          autoEntry,
          workflowStatusIds: shape.workflowStatusIds
        })
      });
    }

    data.push({
      ...worklist,
      statuses: statuses.map((s) => s.name),
      studies,
      totalCount: studies.reduce((total, study) => total + study.count, 0)
    });
  }

  return { data };
});

/** GET /worklists/:id?studyId= — queue metadata and resolved columns. */
const getWorklist = run(async (options) => {
  const scope = await resolveLegalScope(options.worklistId, options.reqUser);
  const retired = scope.worklist.workflowState === 'Retired';

  const transitions = (await runtime.fetchRoleTransitions(scope.worklist.workflowId, options.reqUser.role_id))
    // A retired workflow takes no new records, so its entry transitions are not offered.
    .filter((transition) => !(retired && transition.fromStatus === null));

  const base = {
    ...scope.worklist,
    statuses: scope.statuses.map(({ id, name }) => ({ id, name })),
    studies: studiesOf(scope),
    // What the server is hiding and why. The predicates are not defeasible, so
    // without this the grid reads as a short queue rather than a narrowed one.
    narrowedBy: describeNarrowing(scope),
    transitions
  };

  // Multi-study worklist with no study picked yet: no columns to resolve.
  if (!options.studyId && scope.assignments.length !== 1) {
    return {
      ...base,
      studyId: null,
      requiresStudySelection: scope.assignments.length > 1,
      columns: null
    };
  }

  const assignment = pickAssignment(scope, options.studyId);
  return {
    ...base,
    studyId: assignment.studyId,
    requiresStudySelection: false,
    statusAttributeName: assignment.statusAttributeName,
    statusColumn: await statusColumnFor(scope, assignment),
    columns: await columnsFor(scope, assignment)
  };
});

/** GET /worklists/:id/records — one page of the queue for one study. */
const getRecords = run(async (options) => {
  const scope = await resolveLegalScope(options.worklistId, options.reqUser);
  const assignment = pickAssignment(scope, options.studyId);
  const columns = await columnsFor(scope, assignment);
  const statusNames = new Map(scope.statuses.map((s) => [s.id, s.name]));

  // A queue listing no statuses can hold nothing.
  if (!scope.statusIds.length) {
    return { studyId: assignment.studyId, columns, data: [], totalCount: 0, page: 1, count: 0 };
  }

  if (scope.worklist.worklistType === 'CUSTOM') {
    return customRecords(scope, assignment, columns, statusNames, options);
  }

  const statusLabels = await runtime.fetchStatusAttributeLabels(assignment.studyId, scope.worklist.entityName);
  const filters = buildFilters(scope, assignment, columns, options.filters, statusLabels);
  const sort = buildSort(columns, options.sortBy, assignment);

  const result = await runtime.queryQueue({
    entity: scope.entity,
    assignment,
    statusIds: scope.statusIds,
    workflowStatusIds: scope.workflowStatusIds,
    autoEntry: scope.autoEntry,
    initialStatusId: scope.initialStatus ? scope.initialStatus.id : null,
    columnFields: selectedColumns(columns),
    filters,
    narrowing: await narrowingFor(scope, assignment),
    sort,
    sortOrder: options.sortOrder,
    page: options.page,
    count: options.count
  });

  return {
    studyId: assignment.studyId,
    statusColumn: await statusColumnFor(scope, assignment),
    columns,
    data: await hydrateRows(scope, columns, result.rows, statusNames, statusLabels),
    totalCount: result.totalCount,
    page: result.page,
    count: result.count
  };
});

/**
 * CUSTOM worklists: the handler widens, the engine intersects (design doc 6.5).
 * widen: engine pages the legal set, handler adds columns for those IDs only.
 * candidates: handler proposes IDs, engine keeps only legal ones and pages them.
 */
async function customRecords(scope, assignment, columns, statusNames, options) {
  const handler = getHandler(scope.worklist.handlerName);
  const handlerContext = {
    worklistId: scope.worklist.worklistId,
    entityName: scope.worklist.entityName,
    studyId: assignment.studyId,
    assignment,
    statusIds: scope.statusIds,
    roleId: options.reqUser.role_id,
    userId: options.reqUser.user_master_id,
    filters: options.filters || {},
    page: options.page,
    count: options.count,
    sortBy: options.sortBy,
    sortOrder: options.sortOrder
  };

  let result;
  let extraValuesById;

  if (handler.mode === 'candidates') {
    // The handler proposes ids; the engine keeps only the legal ones.
    const proposed = await handler.fetch(handlerContext);
    result = await runtime.queryQueue({
      entity: scope.entity,
      assignment,
      statusIds: scope.statusIds,
      candidateIds: (proposed.ids || []).map(Number),
      page: options.page,
      count: options.count,
      sortOrder: options.sortOrder
    });
    extraValuesById = proposed.rowsById || {};
  } else {
    // The engine pages the legal set; the handler decorates that page only.
    result = await runtime.queryQueue({
      entity: scope.entity,
      assignment,
      statusIds: scope.statusIds,
      page: options.page,
      count: options.count,
      sortOrder: options.sortOrder
    });
    const anchorIds = result.rows.map((row) => row.recordId);
    const decorated = await handler.fetch({ ...handlerContext, anchorIds });
    extraValuesById = decorated.rowsById || {};
  }

  const data = result.rows.map((row) => {
    const extra = extraValuesById[row.recordId] || {};
    return {
      recordId: row.recordId,
      status: { id: row.statusId, name: statusNames.get(row.statusId) || null },
      values: Object.fromEntries(columns.map((column) => [
        column.fieldName,
        extra[column.fieldName] === undefined ? null : extra[column.fieldName]
      ]))
    };
  });

  return {
    studyId: assignment.studyId,
    columns,
    data,
    totalCount: result.totalCount,
    page: result.page,
    count: result.count
  };
}

/**
 * GET /worklists/:id/entry-candidates — records an entry transition can take.
 *
 * Access, study scope, narrowing and column resolution are the queue's,
 * unchanged; only the status predicate is inverted.
 *
 * Auto-entry has made this listing redundant for the common case: an Active
 * SYSTEM worklist that lists the initial status already shows these records,
 * and the studio no longer has an "add records" screen to call it from. It
 * stays for the explicit path — running an entry transition by id, on a queue
 * that does not list the initial status, or on a workflow whose entry
 * transition targets some other status.
 */
const getEntryCandidates = run(async (options) => {
  const scope = await resolveLegalScope(options.worklistId, options.reqUser);
  const assignment = pickAssignment(scope, options.studyId);

  if (scope.worklist.worklistType === 'CUSTOM') {
    throw errors.notImplemented('Entry candidates are not available for a CUSTOM worklist: its handler resolves rows that are already in the workflow.');
  }

  const columns = await columnsFor(scope, assignment);
  const statusLabels = await runtime.fetchStatusAttributeLabels(assignment.studyId, scope.worklist.entityName);

  // No status row exists yet, so the two status affordances the queue offers
  // cannot mean anything here. Refusing beats silently ignoring them.
  const filters = buildFilters(scope, assignment, columns, options.filters, statusLabels);
  if (filters.some((filter) => filter.fieldSource === 'STATUS')) {
    throw errors.badRequest('Entry candidates have no status yet; they cannot be filtered by status.');
  }
  const sort = buildSort(columns, options.sortBy, assignment, ['recordId']);
  if (sort.key === 'status') {
    throw errors.badRequest('Entry candidates have no status yet; they cannot be sorted by status.');
  }

  const result = await runtime.queryEntryCandidates({
    entity: scope.entity,
    assignment,
    workflowStatusIds: scope.workflowStatusIds,
    columnFields: selectedColumns(columns),
    filters,
    // Entry candidates are not in the queue yet, but they are still records
    // offered to this caller, and POST /transitions narrows entries the same
    // way — so what is listed here is what an entry will accept.
    narrowing: await narrowingFor(scope, assignment),
    sort,
    sortOrder: options.sortOrder,
    page: options.page,
    count: options.count
  });

  const values = await columnValues(scope, columns, result.rows, statusLabels);
  return {
    studyId: assignment.studyId,
    statusAttributeName: assignment.statusAttributeName,
    statusColumn: await statusColumnFor(scope, assignment),
    // The transitions that can actually take these records; empty means the
    // caller's role has no way into this workflow, which is worth showing.
    entryTransitions: scope.worklist.workflowState === 'Retired'
      ? []
      : await runtime.fetchAvailableTransitions(scope.worklist.workflowId, options.reqUser.role_id, null),
    columns,
    data: result.rows.map((row, index) => ({ recordId: row.recordId, values: values[index] })),
    totalCount: result.totalCount,
    page: result.page,
    count: result.count
  };
});

/** GET /worklists/:id/records/:recordId — record, current status and the caller's available transitions. */
const getRecord = run(async (options) => {
  const scope = await resolveLegalScope(options.worklistId, options.reqUser);
  const recordId = positiveInt(options.recordId, 'recordId');
  const assignment = await assignmentForRecord(scope, recordId, options.studyId);

  const storedStatusId = await runtime.fetchCurrentStatus(scope.entity, assignment, recordId);
  // Not held by this workflow — no row, or a value left by whatever governed
  // the attribute before — means the initial status once auto-entry is on.
  const heldByWorkflow = storedStatusId !== null && scope.workflowStatusIds.includes(storedStatusId);
  const currentStatusId = !heldByWorkflow && scope.autoEntry ? scope.initialStatus.id : storedStatusId;

  if (currentStatusId === null || !scope.statusIds.includes(currentStatusId)) {
    throw errors.notFound(`Record ${recordId} is not in this worklist's queue.`);
  }

  const statusNames = await runtime.fetchStatusNames(scope.worklist.workflowId);

  // A CUSTOM worklist's columns come from its handler, which is not consulted
  // for a single record, so none are reported here.
  let columns = [];
  let values = {};
  if (scope.worklist.worklistType === 'SYSTEM') {
    columns = await columnsFor(scope, assignment);
    const statusLabels = await runtime.fetchStatusAttributeLabels(assignment.studyId, scope.worklist.entityName);
    const columnsByRecord = await runtime.fetchColumnValues(scope.entity, [recordId], selectedColumns(columns));
    const baseRow = { recordId, ...(columnsByRecord[recordId] || {}) };
    [values] = await columnValues(scope, columns, [baseRow], statusLabels);
  }

  return {
    recordId,
    studyId: assignment.studyId,
    entityName: scope.worklist.entityName,
    status: { id: currentStatusId, name: statusNames.get(currentStatusId) || null },
    statusColumn: await statusColumnFor(scope, assignment),
    columns,
    values,
    availableTransitions: await runtime.fetchAvailableTransitions(
      scope.worklist.workflowId, options.reqUser.role_id, currentStatusId
    )
  };
});

/** Validates the transition request body and returns its parts. */
function readTransitionRequest(body) {
  const transitionId = positiveInt(body.transitionId, 'transitionId');

  if (!Array.isArray(body.recordIds) || body.recordIds.length === 0) {
    throw errors.badRequest('recordIds must be a non-empty array');
  }
  const recordIds = [...new Set(body.recordIds.map((id) => positiveInt(id, 'recordIds[]')))];
  if (recordIds.length > MAX_BULK_RECORDS) {
    throw errors.badRequest(`At most ${MAX_BULK_RECORDS} records per request`);
  }

  const changeReasonDetail = typeof body.changeReasonDetail === 'string' ? body.changeReasonDetail.trim() : '';
  if (!changeReasonDetail) throw errors.badRequest('changeReasonDetail is required');

  return { transitionId, recordIds, changeReasonDetail };
}

/** Refuses the whole request when the transition itself is not runnable here. */
async function assertTransitionRunnable(scope, transition, transitionId, body, roleId) {
  if (!(await runtime.roleCanExecute(transitionId, roleId))) {
    throw errors.forbidden(`Your role cannot execute transition '${transition.transitionName}'.`);
  }
  // Only Retired can reach this: a paused workflow is refused at
  // resolveLegalScope, before any transition is looked at.
  if (transition.fromStatusId === null && scope.worklist.workflowState !== 'Active') {
    throw errors.conflict({ code: 'WORKFLOW_RETIRED', message: 'Records cannot enter a retired workflow.' });
  }
  if (transition.requiresApproval && body.confirm !== true) {
    throw errors.conflict({
      code: 'CONFIRMATION_REQUIRED',
      transitionName: transition.transitionName,
      message: `"${transition.transitionName}" requires approval; resend with "confirm": true.`
    });
  }
}

/**
 * Which assignment (study) each record belongs to; anything else is out of
 * scope. Narrowed, so a record the worklist's filters hide cannot be
 * transitioned by id — without this the predicate would be a decoration on
 * the grid rather than a control.
 */
async function resolveAssignmentsByRecord(scope, recordIds) {
  const assignmentOf = new Map();
  let unresolved = recordIds;

  for (const assignment of scope.assignments) {
    if (!unresolved.length) break;
    const narrowing = await narrowingFor(scope, assignment);
    const found = await runtime.filterRecordsInStudy(scope.entity, assignment, unresolved, narrowing);
    found.forEach((id) => assignmentOf.set(id, assignment));
    unresolved = unresolved.filter((id) => !assignmentOf.has(id));
  }
  return assignmentOf;
}

/** POST /worklists/:id/transitions — single and bulk; one result per record. */
const executeTransitions = run(async (options) => {
  const body = options.body || {};
  const scope = await resolveLegalScope(options.worklistId, options.reqUser);
  const { transitionId, recordIds, changeReasonDetail } = readTransitionRequest(body);

  const transition = await runtime.fetchTransition(scope.worklist.workflowId, transitionId);
  if (!transition) throw errors.notFound(`Transition ${transitionId} does not belong to this worklist's workflow.`);
  await assertTransitionRunnable(scope, transition, transitionId, body, options.reqUser.role_id);

  const assignmentOf = await resolveAssignmentsByRecord(scope, recordIds);
  const statusNames = await runtime.fetchStatusNames(scope.worklist.workflowId);
  const reason = body.comment ? `${changeReasonDetail} | Comment: ${body.comment}` : changeReasonDetail;

  // One record at a time: each gets its own transaction, so a refusal on one
  // record does not roll back the ones that already moved.
  const results = [];
  for (const recordId of recordIds) {
    const assignment = assignmentOf.get(recordId);
    if (!assignment) {
      results.push({ recordId, ok: false, code: 'NOT_IN_SCOPE', httpStatus: 404, currentStatus: null });
      continue;
    }

    try {
      const outcome = await runtime.executeTransition({
        entity: scope.entity,
        assignment,
        recordId,
        transition,
        queueStatusIds: scope.statusIds,
        workflowStatusIds: scope.workflowStatusIds,
        autoEntry: scope.autoEntry,
        initialStatusId: scope.initialStatus ? scope.initialStatus.id : null,
        user: options.reqUser.user_name,
        reason
      });

      if (outcome.ok) {
        results.push({
          recordId,
          ok: true,
          studyId: assignment.studyId,
          fromStatus: outcome.fromStatusId === null ? null : statusNames.get(outcome.fromStatusId) || null,
          toStatus: statusNames.get(transition.toStatusId)
        });
      } else {
        results.push({
          recordId,
          ok: false,
          studyId: assignment.studyId,
          code: outcome.code,
          httpStatus: outcome.httpStatus,
          currentStatus: outcome.currentStatusId ? statusNames.get(outcome.currentStatusId) || null : null
        });
      }
    } catch (err) {
      logger.error(`Workflow transition ${transitionId} failed for record ${recordId}: ${err.message}`);
      results.push({
        recordId, ok: false, studyId: assignment.studyId,
        code: 'TRANSITION_FAILED', httpStatus: 500, currentStatus: null
      });
    }
  }

  const succeeded = results.filter((result) => result.ok).length;
  return {
    transitionId,
    transitionName: transition.transitionName,
    toStatus: statusNames.get(transition.toStatusId),
    succeeded,
    failed: results.length - succeeded,
    results
  };
});

/** GET /worklists/:id/records/:recordId/history — status trail (Part 11: who moved it, when, why). */
const getRecordHistory = run(async (options) => {
  const scope = await resolveLegalScope(options.worklistId, options.reqUser);
  const recordId = positiveInt(options.recordId, 'recordId');
  const assignment = await assignmentForRecord(scope, recordId, options.studyId);

  const rows = await runtime.fetchStatusHistory(scope.entity, assignment, recordId);
  const statusNames = await runtime.fetchStatusNames(scope.worklist.workflowId);

  // change_reason codes written by the generated taiu_* audit triggers
  const ACTIONS = { ADD: 'ENTERED', MOD: 'CHANGED', DEL: 'REMOVED' };
  const nameOf = (id) => (id === null ? null : statusNames.get(id) || String(id));

  // The audit table records the value after each change, so "where it came
  // from" is simply the previous row's value.
  let previousStatusId = null;
  const data = rows.map((row) => {
    const removed = row.changeReason === 'DEL';
    const statusId = row.statusId === null || row.statusId === undefined ? null : Number(row.statusId);

    const entry = {
      dateChanged: row.dateChanged,
      changedBy: row.changedBy,
      action: ACTIONS[row.changeReason] || row.changeReason,
      fromStatus: removed ? nameOf(statusId) : nameOf(previousStatusId),
      toStatus: removed ? null : nameOf(statusId),
      changeReasonDetail: row.changeReasonDetail
    };
    previousStatusId = removed ? null : statusId;
    return entry;
  });

  return {
    recordId,
    studyId: assignment.studyId,
    statusAttributeName: assignment.statusAttributeName,
    data
  };
});

module.exports = {
  getMyWorklists,
  getWorklist,
  getRecords,
  getEntryCandidates,
  getRecord,
  executeTransitions,
  getRecordHistory
};
