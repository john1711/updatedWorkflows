/*
 * Pure (DB-free) logic for the workflow document: normalisation, whole-graph
 * validation and the replace-set diff used by PUT /workflows/:id.
 *
 * A workflow governs exactly one entity (workflow.entity_name). Worklists,
 * their fields and their filters inherit it, so none of them carries one.
 *
 * Everything in the document is referenced by name: statuses, roles,
 * worklists, fields by (fieldSource, fieldName), filters by (role, fieldSource,
 * fieldName, operator). A status/transition/worklist may carry `newName` to
 * rename in place; every reference elsewhere in the document uses the final
 * name (newName when present).
 *
 * The file reads top to bottom in three parts:
 *   1. Small value helpers and the allowed vocabularies.
 *   2. normalizeDocument  - raw client JSON  -> canonical shape.
 *   3. validateDocument   - canonical shape  -> list of problems.
 *   4. planChanges        - stored vs incoming -> list of DB operations.
 */

/* ------------------------------------------------------------------ */
/* Allowed values                                                     */
/* ------------------------------------------------------------------ */

const FIELD_SOURCES = ['ENTITY_COLUMN', 'ENTITY_ATTRIBUTE'];
const WORKLIST_TYPES = ['SYSTEM', 'CUSTOM'];
const FILTER_TYPES = ['text', 'number', 'date'];

/* worklist_filter: server-applied row predicates (design doc 10.1). */
const FILTER_OPERATORS = ['EQ', 'NOT_EQ', 'IN', 'IS_NOT_EMPTY'];
const FILTER_VALUE_SOURCES = ['CURRENT_USER_NAME', 'CURRENT_USER_ID', 'CURRENT_USER_FULLNAME', 'LITERAL'];
/** The one operator that tests presence rather than comparing against the caller. */
const PRESENCE_OPERATOR = 'IS_NOT_EMPTY';
/** The one value source that is authored rather than resolved from the caller. */
const LITERAL_VALUE_SOURCE = 'LITERAL';
/** An exclusion: must bind every role (ck_worklist_filter_not_eq_all_roles). */
const EXCLUSION_OPERATOR = 'NOT_EQ';

/* ------------------------------------------------------------------ */
/* Value helpers                                                      */
/* ------------------------------------------------------------------ */

/** True for a string with at least one non-space character. */
function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * Reads a flag the client may have omitted, sent as a boolean, or sent as the
 * string "true" (query strings and some form encoders do the latter).
 * An omitted flag falls back to `defaultValue`; anything else that is not
 * `true` / "true" is false.
 */
function readBoolean(value, defaultValue) {
  if (value === undefined || value === null) return defaultValue;
  return value === true || value === 'true';
}

/** Trims a string; leaves any other type (number, null, undefined) untouched. */
function trimIfString(value) {
  return typeof value === 'string' ? value.trim() : value;
}

/** A trimmed string, or null when the value is missing or blank. */
function toTextOrNull(value) {
  return isNonEmptyString(value) ? value.trim() : null;
}

/**
 * The name an item will have after the save: `newName` when the author is
 * renaming it, otherwise the name it already has. Every reference elsewhere in
 * the document is written against this name.
 */
function finalName(item) {
  return isNonEmptyString(item.newName) ? item.newName.trim() : item.name.trim();
}

/** Always an array, even when the client sent null or omitted the key. */
function toArray(value) {
  return Array.isArray(value) ? value : [];
}

/** Identity of a field - matches uk_wklf_field (worklist_id, field_source, field_name). */
function fieldKey(field) {
  return [field.fieldSource, field.fieldName].join('|');
}

/**
 * Identity of a predicate - matches idx_uk_wklx_predicate, so the diff and the
 * DB agree on what counts as a duplicate. A filter with no role (it applies to
 * every role) keys on an empty string.
 */
function filterKey(filter) {
  const role = filter.role === null || filter.role === undefined ? '' : filter.role;
  return [role, filter.fieldSource, filter.fieldName, filter.operator].join('|');
}

/* ------------------------------------------------------------------ */
/* 1. Normalisation: raw client JSON -> canonical shape               */
/* ------------------------------------------------------------------ */

function normalizeStatus(status, index) {
  return {
    name: trimIfString(status.name),
    newName: status.newName,
    // Author-defined grouping, free text. Purely presentational: it names the
    // swimlane the studio draws the status in and has no runtime meaning, so
    // it is neither required nor constrained to a vocabulary.
    stage: toTextOrNull(status.stage),
    // Position in the state machine. Defaults to the order they arrived in.
    sequenceOrder: status.sequenceOrder === undefined || status.sequenceOrder === null
      ? index + 1
      : Number(status.sequenceOrder),
    isInitial: readBoolean(status.isInitial, false),
    isFinal: readBoolean(status.isFinal, false)
  };
}

function normalizeTransition(transition) {
  return {
    name: trimIfString(transition.name),
    newName: transition.newName,
    // A null fromStatus marks an *entry* transition: it takes a record that is
    // not in the workflow yet.
    fromStatus: transition.fromStatus === undefined || transition.fromStatus === ''
      ? null
      : transition.fromStatus,
    toStatus: transition.toStatus,
    requiresApproval: readBoolean(transition.requiresApproval, false),
    roles: toArray(transition.roles)
  };
}

function normalizeField(field, index) {
  return {
    fieldSource: field.fieldSource,
    fieldName: trimIfString(field.fieldName),
    displayName: toTextOrNull(field.displayName),
    displayOrder: field.displayOrder === undefined || field.displayOrder === null
      ? index + 1
      : Number(field.displayOrder),
    isVisible: readBoolean(field.isVisible, true),
    // On by default, like isVisible and like the studio's own field picker:
    // a field put on a worklist is wanted, and a column nobody can filter
    // is the rarer intent. The server defaulting it false while the studio
    // defaulted it true meant the same omitted flag meant two things.
    isFilter: readBoolean(field.isFilter, true),
    // Likewise on by default: every rendered column was sortable before the
    // flag existed, so an omitted flag keeps that behaviour.
    isSortable: readBoolean(field.isSortable, true),
    filterType: field.filterType === undefined || field.filterType === '' ? null : field.filterType
  };
}

function normalizeFilter(filter) {
  // A presence test binds to nothing; anything else without a source is
  // left as null so validation can name the omission.
  const bindsToNothing = filter.operator === PRESENCE_OPERATOR;
  const sourceOmitted = filter.valueSource === undefined || filter.valueSource === '';
  const valueSource = bindsToNothing || sourceOmitted ? null : filter.valueSource;

  return {
    role: toTextOrNull(filter.role),
    fieldSource: filter.fieldSource,
    fieldName: trimIfString(filter.fieldName),
    operator: filter.operator,
    valueSource,
    // Only a literal carries a value of its own; every other source
    // resolves one from the caller, so the column stays null.
    valueLiteral: valueSource === LITERAL_VALUE_SOURCE ? toTextOrNull(filter.valueLiteral) : null
  };
}

function normalizeWorklist(worklist) {
  return {
    name: trimIfString(worklist.name),
    newName: worklist.newName,
    worklistType: worklist.worklistType || 'SYSTEM',
    handlerName: worklist.handlerName === undefined || worklist.handlerName === ''
      ? null
      : worklist.handlerName,
    isActive: readBoolean(worklist.isActive, true),
    // The one status attribute the worklist works with (null = every study).
    // Left undefined when the client did not send it: inheritStatusAttribute
    // then keeps what is stored, so a client that predates it cannot reset it.
    // A blank string reads as null; any other non-string is kept for
    // validation to reject rather than silently cleared.
    statusAttributeName: worklist.statusAttributeName === undefined || worklist.statusAttributeName === null
      ? worklist.statusAttributeName
      : (typeof worklist.statusAttributeName === 'string'
        ? toTextOrNull(worklist.statusAttributeName)
        : worklist.statusAttributeName),
    statuses: toArray(worklist.statuses),
    roles: toArray(worklist.roles),
    fields: toArray(worklist.fields).map(normalizeField),
    filters: toArray(worklist.filters).map(normalizeFilter)
  };
}

/**
 * Fills each worklist's statusAttributeName the client left out: from the
 * stored worklist of the same (current) name, or null for a new one. Mutates
 * and returns `next`.
 */
function inheritStatusAttribute(current, next) {
  const storedByName = new Map(((current && current.worklists) || []).map((w) => [w.name, w]));
  next.worklists.forEach((worklist) => {
    if (worklist.statusAttributeName !== undefined) return;
    const stored = storedByName.get(worklist.name);
    worklist.statusAttributeName = stored ? stored.statusAttributeName || null : null;
  });
  return next;
}

/**
 * The assignments a worklist covers: the studies that keep their status in
 * the worklist's status attribute, or every assignment when it names none.
 * Membership follows the attribute, so a study assigned later with it joins
 * on its own, and one with another attribute never does.
 */
function assignmentsInScope(worklist, assignments) {
  if (!worklist.statusAttributeName) return assignments;
  return assignments.filter((assignment) => assignment.statusAttributeName === worklist.statusAttributeName);
}

/** Normalises the client payload into the canonical in-memory shape. */
function normalizeDocument(body) {
  const document = body || {};
  return {
    workflowName: trimIfString(document.workflowName),
    entityName: trimIfString(document.entityName),
    description: toTextOrNull(document.description),
    statuses: toArray(document.statuses).map(normalizeStatus),
    transitions: toArray(document.transitions).map(normalizeTransition),
    worklists: toArray(document.worklists).map(normalizeWorklist)
  };
}

/* ------------------------------------------------------------------ */
/* 2. Validation: canonical shape -> list of problems                 */
/* ------------------------------------------------------------------ */

/**
 * Collects { path, message } problems while the checks below run.
 * `path` points at the offending spot in the document, e.g.
 * "worklists[0].filters[2].valueSource".
 */
function createProblemList() {
  const problems = [];
  return {
    problems,
    add(path, message) {
      problems.push({ path, message });
    }
  };
}

/** Header fields: the workflow's own name and the entity it governs. */
function validateHeader(doc, report, ctx) {
  if (!isNonEmptyString(doc.workflowName)) {
    report.add('workflowName', 'workflowName is required');
  }

  if (!isNonEmptyString(doc.entityName)) {
    report.add('entityName', 'entityName (anchor entity) is required');
    return false;
  }
  if (ctx.isSupportedEntity && !ctx.isSupportedEntity(doc.entityName)) {
    report.add('entityName', `entity '${doc.entityName}' is not supported`);
    return false;
  }
  return true;
}

/**
 * Checks every status and returns the set of names the rest of the document
 * may reference (final names, so a rename is already applied).
 */
function validateStatuses(doc, report) {
  const finalNames = new Set();
  const namesSeen = new Set();

  doc.statuses.forEach((status, index) => {
    const path = `statuses[${index}]`;

    if (!isNonEmptyString(status.name)) {
      report.add(`${path}.name`, 'name is required');
      return;
    }
    if (status.newName !== undefined && !isNonEmptyString(status.newName)) {
      report.add(`${path}.newName`, 'newName must be a non-empty string');
    }
    if (namesSeen.has(status.name)) {
      report.add(`${path}.name`, `duplicate status '${status.name}'`);
    }
    namesSeen.add(status.name);

    const name = finalName(status);
    if (finalNames.has(name)) report.add(path, `duplicate status name '${name}'`);
    finalNames.add(name);

    if (!Number.isInteger(status.sequenceOrder)) {
      report.add(`${path}.sequenceOrder`, 'sequenceOrder must be an integer');
    }
    if (status.isInitial && status.isFinal) {
      report.add(path, `status '${name}' cannot be both initial and final`);
    }
  });

  // A state machine needs exactly one way in. An empty document is still being
  // authored, so it is left alone until deploy (see validateForDeploy).
  const initialCount = doc.statuses.filter((s) => s.isInitial).length;
  if (doc.statuses.length > 0 && initialCount !== 1) {
    report.add('statuses', `exactly one status must be initial (found ${initialCount})`);
  }

  return finalNames;
}

/** One role name. Returns false when it is not even a usable string. */
function validateRole(roleName, path, report, ctx) {
  if (!isNonEmptyString(roleName)) {
    report.add(path, 'role name must be a non-empty string');
    return false;
  }
  if (ctx.knownRoles && !ctx.knownRoles.has(roleName)) {
    report.add(path, `unknown role '${roleName}'`);
  }
  return true;
}

/** A list of role names, rejecting duplicates within the list. */
function validateRoleList(roles, path, report, ctx) {
  const seen = new Set();
  roles.forEach((roleName, index) => {
    if (!validateRole(roleName, `${path}[${index}]`, report, ctx)) return;
    if (seen.has(roleName)) report.add(`${path}[${index}]`, `duplicate role '${roleName}'`);
    seen.add(roleName);
  });
}

/**
 * An ENTITY_COLUMN field must name a real column of the entity. Attributes are
 * not checked here: they are per-study and only resolvable at runtime.
 */
function validateFieldColumn(field, path, report, allowedColumns, entityName) {
  if (field.fieldSource !== 'ENTITY_COLUMN') return;
  if (!allowedColumns) return;
  if (!allowedColumns.includes(field.fieldName)) {
    report.add(path, `'${field.fieldName}' is not an allowed column of '${entityName}'`);
  }
}

function validateTransitions(doc, report, ctx, statusNames) {
  const finalNames = new Set();
  const namesSeen = new Set();
  // One edge per (fromStatus -> toStatus) pair; two transitions along the same
  // edge would make the runtime's choice arbitrary.
  const edgesSeen = new Set();

  doc.transitions.forEach((transition, index) => {
    const path = `transitions[${index}]`;

    if (!isNonEmptyString(transition.name)) {
      report.add(`${path}.name`, 'name is required');
      return;
    }
    if (transition.newName !== undefined && !isNonEmptyString(transition.newName)) {
      report.add(`${path}.newName`, 'newName must be a non-empty string');
    }
    if (namesSeen.has(transition.name)) {
      report.add(`${path}.name`, `duplicate transition '${transition.name}'`);
    }
    namesSeen.add(transition.name);

    const name = finalName(transition);
    if (finalNames.has(name)) report.add(path, `duplicate transition name '${name}'`);
    finalNames.add(name);

    const isEntry = transition.fromStatus === null;
    if (!isEntry && !statusNames.has(transition.fromStatus)) {
      report.add(`${path}.fromStatus`, `unknown status '${transition.fromStatus}'`);
    }
    if (!isNonEmptyString(transition.toStatus) || !statusNames.has(transition.toStatus)) {
      report.add(`${path}.toStatus`, `unknown status '${transition.toStatus}'`);
    }
    if (!isEntry && transition.fromStatus === transition.toStatus) {
      report.add(path, 'fromStatus and toStatus must differ');
    }

    const edge = `${isEntry ? '' : transition.fromStatus}->${transition.toStatus}`;
    if (edgesSeen.has(edge)) {
      const from = isEntry ? '(entry)' : `'${transition.fromStatus}'`;
      report.add(path, `duplicate transition ${from} -> '${transition.toStatus}'`);
    }
    edgesSeen.add(edge);

    validateRoleList(transition.roles, `${path}.roles`, report, ctx);
  });
}

/** SYSTEM worklists author columns; CUSTOM ones declare them in their handler. */
function validateWorklistType(worklist, path, report, ctx) {
  if (!WORKLIST_TYPES.includes(worklist.worklistType)) {
    report.add(`${path}.worklistType`, `worklistType must be one of ${WORKLIST_TYPES.join(', ')}`);
  }

  if (worklist.worklistType === 'CUSTOM') {
    // The handler is not authored in the admin UI and the registry ships
    // empty, so neither its presence nor its registration gates a save: a
    // CUSTOM worklist is stored as it stands and the runtime refuses to serve
    // it (501) until a handler is wired up. Import still reports a handler
    // this environment does not have (buildImportReport.missingHandlers),
    // since there the document is arriving from one that did.
    if (worklist.fields.length > 0) {
      report.add(`${path}.fields`, 'CUSTOM worklists declare their columns in the handler and must not have fields');
    }
  } else if (worklist.handlerName !== null) {
    report.add(`${path}.handlerName`, 'handlerName is only allowed for CUSTOM worklists');
  }
}

/** The statuses whose records this queue lists. */
function validateWorklistStatuses(worklist, path, report, statusNames) {
  const seen = new Set();
  worklist.statuses.forEach((statusName, index) => {
    if (!statusNames.has(statusName)) {
      report.add(`${path}.statuses[${index}]`, `unknown status '${statusName}'`);
    }
    if (seen.has(statusName)) {
      report.add(`${path}.statuses[${index}]`, `duplicate status '${statusName}'`);
    }
    seen.add(statusName);
  });
}

/** The queue's columns. */
function validateWorklistFields(worklist, path, report, allowedColumns, entityName) {
  const seen = new Set();

  worklist.fields.forEach((field, index) => {
    const fieldPath = `${path}.fields[${index}]`;

    if (!FIELD_SOURCES.includes(field.fieldSource)) {
      report.add(`${fieldPath}.fieldSource`, `fieldSource must be one of ${FIELD_SOURCES.join(', ')}`);
    }
    if (!isNonEmptyString(field.fieldName)) {
      report.add(`${fieldPath}.fieldName`, 'fieldName is required');
    } else {
      validateFieldColumn(field, `${fieldPath}.fieldName`, report, allowedColumns, entityName);
    }
    if (!Number.isInteger(field.displayOrder)) {
      report.add(`${fieldPath}.displayOrder`, 'displayOrder must be an integer');
    }
    if (field.filterType !== null && !FILTER_TYPES.includes(field.filterType)) {
      report.add(`${fieldPath}.filterType`, `filterType must be one of ${FILTER_TYPES.join(', ')}`);
    }

    const key = fieldKey(field);
    if (seen.has(key)) report.add(fieldPath, `duplicate field '${field.fieldName}'`);
    seen.add(key);
  });
}

/** The role a predicate is scoped to, when it has one. */
function validateFilterRole(filter, filterPath, report, ctx, worklistRoles) {
  if (filter.role === null) return;

  validateRole(filter.role, `${filterPath}.role`, report, ctx);

  // ck_worklist_filter_not_eq_all_roles: an exclusion scoped to one role
  // exempts every other role from the control, which defeats it.
  if (filter.operator === EXCLUSION_OPERATOR) {
    report.add(`${filterPath}.role`, 'an exclusion (NOT_EQ) must apply to every role; scoping it to one exempts the others');
  }
  if (!worklistRoles.has(filter.role)) {
    report.add(`${filterPath}.role`, `role '${filter.role}' cannot open this worklist, so a filter for it is dead config`);
  }
}

/** What a predicate compares against: the caller's identity, or a fixed literal. */
function validateFilterValue(filter, filterPath, report) {
  if (!FILTER_OPERATORS.includes(filter.operator)) {
    report.add(`${filterPath}.operator`, `operator must be one of ${FILTER_OPERATORS.join(', ')}`);
  } else if (filter.operator === PRESENCE_OPERATOR) {
    if (filter.valueSource !== null) {
      report.add(`${filterPath}.valueSource`, `${PRESENCE_OPERATOR} tests presence and takes no valueSource`);
    }
  } else if (!FILTER_VALUE_SOURCES.includes(filter.valueSource)) {
    report.add(`${filterPath}.valueSource`, `valueSource must be one of ${FILTER_VALUE_SOURCES.join(', ')}`);
  }

  // ck_wklx_value_literal. LITERAL is the one source not resolved from the
  // caller: a fixed scope restriction the end user cannot clear, which is
  // what worklist_field.isFilter cannot express.
  if (filter.valueSource === LITERAL_VALUE_SOURCE) {
    if (!isNonEmptyString(filter.valueLiteral)) {
      report.add(`${filterPath}.valueLiteral`, `${LITERAL_VALUE_SOURCE} needs a valueLiteral to compare against`);
    }
  } else if (filter.valueLiteral !== null && filter.valueLiteral !== undefined) {
    report.add(`${filterPath}.valueLiteral`, `valueLiteral belongs to ${LITERAL_VALUE_SOURCE} only`);
  }
}

/**
 * worklist_filter: narrowing, not shape and not access. SYSTEM only - a
 * CUSTOM handler writes its own predicates, and the engine intersects its
 * rows against the legal set regardless (design doc 6.5).
 */
function validateWorklistFilters(worklist, path, report, ctx, allowedColumns, entityName) {
  if (worklist.worklistType === 'CUSTOM' && worklist.filters.length > 0) {
    report.add(`${path}.filters`, 'CUSTOM worklists express their own predicates in the handler and must not have filters');
  }

  const worklistRoles = new Set(worklist.roles);
  const seen = new Set();

  worklist.filters.forEach((filter, index) => {
    const filterPath = `${path}.filters[${index}]`;

    if (!FIELD_SOURCES.includes(filter.fieldSource)) {
      report.add(`${filterPath}.fieldSource`, `fieldSource must be one of ${FIELD_SOURCES.join(', ')}`);
    }
    if (!isNonEmptyString(filter.fieldName)) {
      report.add(`${filterPath}.fieldName`, 'fieldName is required');
    } else {
      validateFieldColumn(filter, `${filterPath}.fieldName`, report, allowedColumns, entityName);
    }

    validateFilterRole(filter, filterPath, report, ctx, worklistRoles);
    validateFilterValue(filter, filterPath, report);

    const key = filterKey(filter);
    if (seen.has(key)) {
      const scope = filter.role ? ` for ${filter.role}` : '';
      report.add(filterPath, `duplicate filter '${filter.fieldName}' ${filter.operator}${scope}`);
    }
    seen.add(key);
  });
}

function validateWorklists(doc, report, ctx, statusNames, allowedColumns) {
  const finalNames = new Set();
  const namesSeen = new Set();

  doc.worklists.forEach((worklist, index) => {
    const path = `worklists[${index}]`;

    if (!isNonEmptyString(worklist.name)) {
      report.add(`${path}.name`, 'name is required');
      return;
    }
    if (worklist.newName !== undefined && !isNonEmptyString(worklist.newName)) {
      report.add(`${path}.newName`, 'newName must be a non-empty string');
    }
    if (namesSeen.has(worklist.name)) {
      report.add(`${path}.name`, `duplicate worklist '${worklist.name}'`);
    }
    namesSeen.add(worklist.name);

    const name = finalName(worklist);
    if (finalNames.has(name)) report.add(path, `duplicate worklist name '${name}'`);
    finalNames.add(name);

    validateWorklistType(worklist, path, report, ctx);
    validateWorklistStatuses(worklist, path, report, statusNames);
    validateRoleList(worklist.roles, `${path}.roles`, report, ctx);
    if (worklist.statusAttributeName !== undefined && worklist.statusAttributeName !== null
      && !isNonEmptyString(worklist.statusAttributeName)) {
      report.add(`${path}.statusAttributeName`, 'statusAttributeName must be a non-empty string or null');
    }
    validateWorklistFields(worklist, path, report, allowedColumns, doc.entityName);
    validateWorklistFilters(worklist, path, report, ctx, allowedColumns, doc.entityName);
  });
}

/**
 * Validates the whole graph before any write.
 * ctx: {
 *   knownRoles: Set<string>            live role names
 *   isSupportedEntity(name): boolean
 *   entityColumns(name): string[]      whitelisted ENTITY_COLUMN names
 * }
 * Every key is optional; a missing one skips that class of check.
 * Returns an array of { path, message }; empty when valid.
 */
function validateDocument(doc, ctx = {}) {
  const report = createProblemList();

  const entityOk = validateHeader(doc, report, ctx);
  // Column checks need a resolvable entity; without one the entityName error
  // already says why, so we skip them rather than pile on.
  const allowedColumns = entityOk && ctx.entityColumns ? ctx.entityColumns(doc.entityName) : null;

  const statusNames = validateStatuses(doc, report);
  validateTransitions(doc, report, ctx, statusNames);
  validateWorklists(doc, report, ctx, statusNames, allowedColumns);

  return report.problems;
}

/** Checks that make a workflow runnable; applied on deploy. */
function validateForDeploy(doc, assignments) {
  const report = createProblemList();

  if (doc.statuses.length === 0) {
    report.add('statuses', 'at least one status is required');
  }
  if (!assignments || assignments.length === 0) {
    report.add('assignments', 'at least one study assignment is required');
  }
  doc.worklists.forEach((worklist, index) => {
    const path = `worklists[${index}]`;
    if (worklist.statuses.length === 0) {
      report.add(`${path}.statuses`, `worklist '${worklist.name}' needs at least one status`);
    }
    if (worklist.roles.length === 0) {
      report.add(`${path}.roles`, `worklist '${worklist.name}' needs at least one role`);
    }
  });

  return report.problems;
}

/* ------------------------------------------------------------------ */
/* 3. Diff: stored document vs incoming document                      */
/* ------------------------------------------------------------------ */

/** What to add and what to drop to turn the `current` set into the `next` one. */
function setDiff(current, next) {
  return {
    add: [...next].filter((item) => !current.has(item)),
    remove: [...current].filter((item) => !next.has(item))
  };
}

/** True when two values differ, treating undefined and '' as null. */
function differs(a, b) {
  return (a || null) !== (b || null);
}

function fieldChanged(current, next) {
  return differs(current.displayName, next.displayName)
    || current.displayOrder !== next.displayOrder
    || current.isVisible !== next.isVisible
    || current.isFilter !== next.isFilter
    || current.isSortable !== next.isSortable
    || differs(current.filterType, next.filterType);
}

function statusChanged(current, next) {
  return current.name !== next.name
    || differs(current.stage, next.stage)
    || current.sequenceOrder !== next.sequenceOrder
    || current.isInitial !== next.isInitial
    || current.isFinal !== next.isFinal;
}

function worklistHeaderChanged(current, next) {
  return current.name !== next.name
    || current.worklistType !== next.worklistType
    || differs(current.handlerName, next.handlerName)
    || current.isActive !== next.isActive
    || differs(current.statusAttributeName, next.statusAttributeName);
}

/** Statuses are matched by their *current* name and saved under their final one. */
function planStatuses(current, next, plan) {
  const currentByName = new Map(current.statuses.map((s) => [s.name, s]));
  const kept = new Set();

  for (const status of next.statuses) {
    const target = {
      name: finalName(status),
      stage: status.stage,
      sequenceOrder: status.sequenceOrder,
      isInitial: status.isInitial,
      isFinal: status.isFinal
    };
    const stored = currentByName.get(status.name);

    if (!stored) {
      plan.statuses.insert.push(target);
      continue;
    }
    kept.add(status.name);
    if (statusChanged(stored, target)) {
      plan.statuses.update.push({ id: stored.id, ...target });
    }
  }

  for (const status of current.statuses) {
    if (!kept.has(status.name)) plan.statuses.remove.push({ id: status.id, name: status.name });
  }

  return currentByName;
}

/**
 * Builds a lookup from a stored status name to the name it will have after the
 * save, or null when it is being removed. Transitions and worklists reference
 * statuses by name, so both sides of the comparison have to be final names or a
 * rename would read as "dropped the old one, added a new one".
 */
function buildStatusRenameLookup(current, next, currentByName) {
  const finalNameById = new Map();
  for (const stored of current.statuses) {
    const incoming = next.statuses.find((s) => s.name === stored.name);
    finalNameById.set(stored.id, incoming ? finalName(incoming) : null);
  }

  return function finalNameOf(storedName) {
    const stored = currentByName.get(storedName);
    return stored ? finalNameById.get(stored.id) : null;
  };
}

function planTransitions(current, next, plan, finalStatusNameOf) {
  const currentByName = new Map(current.transitions.map((t) => [t.name, t]));
  const kept = new Set();

  for (const transition of next.transitions) {
    const target = {
      name: finalName(transition),
      fromStatus: transition.fromStatus,
      toStatus: transition.toStatus,
      requiresApproval: transition.requiresApproval
    };
    const stored = currentByName.get(transition.name);

    if (!stored) {
      plan.transitions.insert.push(target);
      plan.transitions.roles.push({
        transition: target.name,
        add: [...new Set(transition.roles)],
        remove: []
      });
      continue;
    }
    kept.add(transition.name);

    const storedFrom = stored.fromStatus === null ? null : finalStatusNameOf(stored.fromStatus);
    const storedTo = finalStatusNameOf(stored.toStatus);
    const changed = stored.name !== target.name
      || storedFrom !== target.fromStatus
      || storedTo !== target.toStatus
      || stored.requiresApproval !== target.requiresApproval;
    if (changed) plan.transitions.update.push({ id: stored.id, ...target });

    const roleDiff = setDiff(new Set(stored.roles), new Set(transition.roles));
    if (roleDiff.add.length || roleDiff.remove.length) {
      plan.transitions.roles.push({ transition: target.name, transitionId: stored.id, ...roleDiff });
    }
  }

  for (const transition of current.transitions) {
    if (!kept.has(transition.name)) {
      plan.transitions.remove.push({ id: transition.id, name: transition.name });
    }
  }
}

/**
 * Everything a brand-new worklist needs written, in one go.
 *
 * Each list is de-duplicated on the way in - by value for statuses and roles,
 * by natural key for fields and filters - so the insert matches what the
 * unique indexes will accept. Validation already rejects duplicates, so this
 * only matters for a document that reached here without it (import).
 */
function planNewWorklist(worklist, target, plan) {
  const statuses = [...new Set(worklist.statuses)];
  const roles = [...new Set(worklist.roles)];
  const fields = [...new Map(worklist.fields.map((f) => [fieldKey(f), f])).values()];
  const filters = [...new Map(worklist.filters.map((f) => [filterKey(f), f])).values()];

  plan.worklists.insert.push(target);
  plan.worklists.statuses.push({ worklist: target.name, add: statuses, remove: [] });
  plan.worklists.roles.push({ worklist: target.name, add: roles, remove: [] });
  plan.worklists.fields.push({ worklist: target.name, insert: fields, update: [], remove: [] });
  if (filters.length) {
    plan.worklists.filters.push({ worklist: target.name, insert: filters, update: [], remove: [] });
  }
}

/** Fields are matched by (fieldSource, fieldName), never by position. */
function planWorklistFields(stored, incomingFields, target, plan) {
  const currentByKey = new Map(stored.fields.map((f) => [fieldKey(f), f]));
  const nextByKey = new Map(incomingFields.map((f) => [fieldKey(f), f]));
  const ops = { worklist: target.name, worklistId: stored.id, insert: [], update: [], remove: [] };

  for (const [key, field] of nextByKey) {
    const storedField = currentByKey.get(key);
    if (!storedField) ops.insert.push(field);
    else if (fieldChanged(storedField, field)) ops.update.push({ id: storedField.id, ...field });
  }
  for (const [key, storedField] of currentByKey) {
    if (!nextByKey.has(key)) ops.remove.push({ id: storedField.id, fieldName: storedField.fieldName });
  }

  if (ops.insert.length || ops.update.length || ops.remove.length) plan.worklists.fields.push(ops);
}

/**
 * Filters are matched by (role, fieldSource, fieldName, operator), so
 * valueSource and the literal it carries are the only columns an existing
 * row can change.
 */
function planWorklistFilters(stored, incomingFilters, target, plan) {
  const currentByKey = new Map((stored.filters || []).map((f) => [filterKey(f), f]));
  const nextByKey = new Map(incomingFilters.map((f) => [filterKey(f), f]));
  const ops = { worklist: target.name, worklistId: stored.id, insert: [], update: [], remove: [] };

  for (const [key, filter] of nextByKey) {
    const storedFilter = currentByKey.get(key);
    if (!storedFilter) {
      ops.insert.push(filter);
    } else if (differs(storedFilter.valueSource, filter.valueSource)
            || differs(storedFilter.valueLiteral, filter.valueLiteral)) {
      ops.update.push({ id: storedFilter.id, ...filter });
    }
  }
  for (const [key, storedFilter] of currentByKey) {
    if (!nextByKey.has(key)) {
      ops.remove.push({
        id: storedFilter.id,
        role: storedFilter.role,
        fieldName: storedFilter.fieldName,
        operator: storedFilter.operator
      });
    }
  }

  if (ops.insert.length || ops.update.length || ops.remove.length) plan.worklists.filters.push(ops);
}

function planWorklists(current, next, plan, finalStatusNameOf) {
  const currentByName = new Map(current.worklists.map((w) => [w.name, w]));
  const kept = new Set();

  for (const worklist of next.worklists) {
    const target = {
      name: finalName(worklist),
      worklistType: worklist.worklistType,
      handlerName: worklist.handlerName,
      isActive: worklist.isActive,
      statusAttributeName: worklist.statusAttributeName || null
    };
    const stored = currentByName.get(worklist.name);

    if (!stored) {
      planNewWorklist(worklist, target, plan);
      continue;
    }
    kept.add(worklist.name);

    if (worklistHeaderChanged(stored, target)) {
      plan.worklists.update.push({ id: stored.id, ...target });
    }

    // Stored worklist statuses are current status names; compare by final ones.
    const storedStatuses = new Set(
      stored.statuses.map((name) => finalStatusNameOf(name)).filter((name) => name !== null)
    );
    const statusDiff = setDiff(storedStatuses, new Set(worklist.statuses));
    if (statusDiff.add.length || statusDiff.remove.length) {
      plan.worklists.statuses.push({ worklist: target.name, worklistId: stored.id, ...statusDiff });
    }

    const roleDiff = setDiff(new Set(stored.roles), new Set(worklist.roles));
    if (roleDiff.add.length || roleDiff.remove.length) {
      plan.worklists.roles.push({ worklist: target.name, worklistId: stored.id, ...roleDiff });
    }

    planWorklistFields(stored, worklist.fields, target, plan);
    planWorklistFilters(stored, worklist.filters, target, plan);
  }

  for (const worklist of current.worklists) {
    if (!kept.has(worklist.name)) {
      plan.worklists.remove.push({ id: worklist.id, name: worklist.name });
    }
  }
}

/**
 * Computes the replace-set diff between the stored document and the incoming
 * one. `current` has the same shape as a normalised document, where each
 * status/transition/worklist/field/filter additionally carries its surrogate
 * `id`. Nothing here touches IDs of new rows; the model layer resolves names.
 */
function planChanges(current, next) {
  const plan = {
    workflow: null,
    statuses: { insert: [], update: [], remove: [] },
    transitions: { insert: [], update: [], remove: [], roles: [] },
    worklists: { insert: [], update: [], remove: [], statuses: [], roles: [], fields: [], filters: [] }
  };

  const headerChanged = current.workflowName !== next.workflowName
    || current.entityName !== next.entityName
    || differs(current.description, next.description);
  if (headerChanged) {
    plan.workflow = {
      workflowName: next.workflowName,
      entityName: next.entityName,
      description: next.description
    };
  }

  const currentStatusByName = planStatuses(current, next, plan);
  const finalStatusNameOf = buildStatusRenameLookup(current, next, currentStatusByName);
  planTransitions(current, next, plan, finalStatusNameOf);
  planWorklists(current, next, plan, finalStatusNameOf);

  return plan;
}

function isEmptyPlan(plan) {
  if (plan.workflow) return false;

  const lists = [
    plan.statuses.insert, plan.statuses.update, plan.statuses.remove,
    plan.transitions.insert, plan.transitions.update, plan.transitions.remove,
    plan.transitions.roles,
    plan.worklists.insert, plan.worklists.update, plan.worklists.remove,
    plan.worklists.statuses, plan.worklists.roles, plan.worklists.fields, plan.worklists.filters
  ];
  return lists.every((list) => list.length === 0);
}

/* ------------------------------------------------------------------ */
/* 4. Portability: export / import                                    */
/* ------------------------------------------------------------------ */

/**
 * Portable form (design doc 6.4): no surrogate IDs, no version, no
 * assignments. A worklist's status attribute is a name, so it ports: the
 * target's studies join it by the attribute they are assigned with.
 */
function toPortable(doc) {
  return {
    workflowName: doc.workflowName,
    entityName: doc.entityName,
    description: doc.description,
    statuses: doc.statuses.map(({ name, stage, sequenceOrder, isInitial, isFinal }) =>
      ({ name, stage, sequenceOrder, isInitial, isFinal })),
    transitions: doc.transitions.map(({ name, fromStatus, toStatus, requiresApproval, roles }) =>
      ({ name, fromStatus, toStatus, requiresApproval, roles })),
    worklists: doc.worklists.map((worklist) => ({
      name: worklist.name,
      worklistType: worklist.worklistType,
      handlerName: worklist.handlerName,
      isActive: worklist.isActive,
      statusAttributeName: worklist.statusAttributeName || null,
      statuses: worklist.statuses,
      roles: worklist.roles,
      fields: worklist.fields.map(({ fieldSource, fieldName, displayName, displayOrder, isVisible, isFilter, isSortable, filterType }) =>
        ({ fieldSource, fieldName, displayName, displayOrder, isVisible, isFilter, isSortable, filterType })),
      // Filters carry no surrogate key - they port as-is, and dropping them
      // would silently relax a compliance control on import.
      filters: (worklist.filters || []).map(({ role, fieldSource, fieldName, operator, valueSource, valueLiteral }) =>
        ({ role, fieldSource, fieldName, operator, valueSource, valueLiteral: valueLiteral === undefined ? null : valueLiteral }))
    }))
  };
}

/** Rewrites role names in a document through { sourceName: targetName }. */
function applyRoleMapping(doc, roleMapping) {
  if (!roleMapping) return doc;

  function mapRole(roleName) {
    if (roleName === null) return roleName;
    return Object.prototype.hasOwnProperty.call(roleMapping, roleName) ? roleMapping[roleName] : roleName;
  }

  return {
    ...doc,
    transitions: doc.transitions.map((transition) => ({
      ...transition,
      roles: transition.roles.map(mapRole)
    })),
    worklists: doc.worklists.map((worklist) => ({
      ...worklist,
      roles: worklist.roles.map(mapRole),
      filters: worklist.filters.map((filter) => ({ ...filter, role: mapRole(filter.role) }))
    }))
  };
}

/**
 * Every ENTITY_ATTRIBUTE the worklists read — as a field, or in a SYSTEM
 * worklist's row filter — with the final names of the worklists reading it:
 * [{ attributeName, worklists }], sorted. A study assigned to the workflow
 * must define all of them (ATTRIBUTES_MISSING); CUSTOM worklists keep their
 * predicates in the handler, so only their fields count.
 */
function attributesRead(doc) {
  const byName = new Map();
  const use = (attributeName, worklistName) => {
    if (!byName.has(attributeName)) byName.set(attributeName, new Set());
    byName.get(attributeName).add(worklistName);
  };
  doc.worklists.forEach((worklist) => {
    const name = finalName(worklist);
    worklist.fields
      .filter((field) => field.fieldSource === 'ENTITY_ATTRIBUTE')
      .forEach((field) => use(field.fieldName, name));
    if (worklist.worklistType !== 'SYSTEM') return;
    worklist.filters
      .filter((filter) => filter.fieldSource === 'ENTITY_ATTRIBUTE')
      .forEach((filter) => use(filter.fieldName, name));
  });
  return [...byName.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([attributeName, worklists]) => ({ attributeName, worklists: [...worklists].sort() }));
}

/**
 * The ENTITY_ATTRIBUTE names one worklist reads: its fields, and its row
 * filters when it is SYSTEM (a CUSTOM handler keeps its predicates in code).
 */
function attributesReadByWorklist(worklist) {
  const names = new Set(worklist.fields
    .filter((field) => field.fieldSource === 'ENTITY_ATTRIBUTE')
    .map((field) => field.fieldName));
  if (worklist.worklistType === 'SYSTEM') {
    worklist.filters
      .filter((filter) => filter.fieldSource === 'ENTITY_ATTRIBUTE')
      .forEach((filter) => names.add(filter.fieldName));
  }
  return names;
}

/**
 * STATUS_ATTRIBUTE_MISMATCH. A status attribute is any assignment's
 * statusAttributeName or any worklist's own one. A worklist may read (as a
 * field or a row filter) only one status attribute: its own when it names
 * one, which every study it covers uses by construction. A worklist naming
 * none covers every study, so it may read a status attribute only while all
 * of them keep their status there.
 *
 * assignments: [{ studyId, statusAttributeName, studyName?, studyIdentifier? }]
 * Returns [{ worklist, worklistStatusAttribute, attributeName,
 *            studies: [{ studyId, studyName, statusAttributeName }] }]; empty when consistent.
 */
function statusAttributeMismatches(doc, assignments) {
  const statusAttributes = new Set([
    ...assignments.map((a) => a.statusAttributeName),
    ...doc.worklists.map((w) => w.statusAttributeName).filter(Boolean)
  ]);
  if (!statusAttributes.size) return [];
  const label = (a) => ({
    studyId: a.studyId,
    studyName: a.studyName || a.studyIdentifier || `Study ${a.studyId}`,
    statusAttributeName: a.statusAttributeName
  });
  const out = [];
  doc.worklists.forEach((worklist) => {
    const own = worklist.statusAttributeName || null;
    const covered = assignmentsInScope(worklist, assignments);
    [...attributesReadByWorklist(worklist)]
      .filter((name) => statusAttributes.has(name))
      .sort()
      .forEach((attributeName) => {
        if (own) {
          if (attributeName !== own) {
            out.push({ worklist: finalName(worklist), worklistStatusAttribute: own, attributeName, studies: [] });
          }
          return;
        }
        const studies = covered.filter((a) => a.statusAttributeName !== attributeName).map(label);
        if (studies.length) out.push({ worklist: finalName(worklist), worklistStatusAttribute: null, attributeName, studies });
      });
  });
  return out;
}

/** One sentence per mismatch, for the 409 message. */
function describeStatusAttributeMismatches(mismatches) {
  return mismatches.map((m) => {
    if (m.worklistStatusAttribute) {
      return `worklist '${m.worklist}' works with status attribute '${m.worklistStatusAttribute}', so it cannot read the status attribute '${m.attributeName}'`;
    }
    const others = m.studies.map((s) => `${s.studyName} (status in '${s.statusAttributeName}')`).join(', ');
    return `worklist '${m.worklist}' reads status attribute '${m.attributeName}' and covers every study, including ${others}`;
  }).join('; ');
}

/**
 * Studies come first: a worklist's status attribute is one an assigned study
 * keeps its status in. Returns the worklists of `next` that set a status
 * attribute (new, or changed from what `current` stores) no assignment uses:
 * [{worklist, statusAttributeName}]. One already stored is left alone, so
 * releasing the last study that used it does not make the document unsavable.
 */
function unassignedStatusAttributes(current, next, assignments) {
  const storedByName = new Map(((current && current.worklists) || []).map((w) => [w.name, w]));
  const assigned = new Set(assignments.map((a) => a.statusAttributeName));
  return next.worklists
    .filter((worklist) => {
      if (!worklist.statusAttributeName || assigned.has(worklist.statusAttributeName)) return false;
      const stored = storedByName.get(worklist.name);
      return !stored || stored.statusAttributeName !== worklist.statusAttributeName;
    })
    .map((worklist) => ({ worklist: worklist.newName || worklist.name, statusAttributeName: worklist.statusAttributeName }));
}

/**
 * A worklist's type is fixed at its first save: SYSTEM generates its query
 * from the fields and row filters stored under it, CUSTOM runs a handler and
 * stores neither, so switching one into the other silently reinterprets (or
 * discards) everything beneath it. Remove the worklist and add it back as the
 * other type instead. Returns the worklists of `next` that change the type
 * `current` stores: [{worklist, from, to}]. A worklist being added is free to
 * pick either, since nothing is stored under it yet.
 */
function worklistTypeChanges(current, next) {
  const storedByName = new Map(((current && current.worklists) || []).map((w) => [w.name, w]));
  return next.worklists
    .map((worklist) => ({ worklist, stored: storedByName.get(worklist.name) }))
    .filter(({ worklist, stored }) => stored && stored.worklistType !== worklist.worklistType)
    .map(({ worklist, stored }) => ({
      worklist: finalName(worklist),
      from: stored.worklistType,
      to: worklist.worklistType
    }));
}

/** Role names referenced anywhere in the document, row filters included. */
function referencedRoles(doc) {
  const roles = new Set();
  doc.transitions.forEach((transition) => {
    transition.roles.forEach((role) => roles.add(role));
  });
  doc.worklists.forEach((worklist) => {
    worklist.roles.forEach((role) => roles.add(role));
    worklist.filters.forEach((filter) => {
      if (filter.role !== null) roles.add(filter.role);
    });
  });
  return [...roles];
}

module.exports = {
  FIELD_SOURCES,
  WORKLIST_TYPES,
  normalizeDocument,
  inheritStatusAttribute,
  assignmentsInScope,
  validateDocument,
  validateForDeploy,
  planChanges,
  isEmptyPlan,
  toPortable,
  applyRoleMapping,
  attributesRead,
  attributesReadByWorklist,
  statusAttributeMismatches,
  describeStatusAttributeMismatches,
  unassignedStatusAttributes,
  worklistTypeChanges,
  referencedRoles
};
