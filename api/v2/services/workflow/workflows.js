/*
 * The admin family: /api/v2/workflows/*.
 *
 * This is where a workflow is authored — created, edited as a whole document,
 * deployed, retired, assigned to studies, exported and imported. The pure
 * document logic (normalise / validate / diff) lives in ./workflowDocument;
 * this file is the part that talks to the database and enforces the rules
 * that need to see stored state.
 *
 * Layout: plumbing, then workflows, then assignments, then the pickers the
 * studio fills its dropdowns from, then export/import.
 */

const path = require('path');
const config = require('config');
const serviceHelper = require(path.resolve(__dirname, '../../../../utils/serviceHelper'));
const { seqInst } = require(path.resolve(__dirname, '../../../../db/sequelize'));

const doc = require('./workflowDocument');
const documentModel = require('../../models/workflow/workflowDocument');
const workflowModel = require('../../models/workflow/workflows');
const assignmentModel = require('../../models/workflow/assignments');
const studyAttributeModel = require('../../models/workflow/studyAttributes');
const runtime = require('../../models/workflow/worklistRuntime');
const { isSupportedEntity, entityColumns, resolveEntity, ENTITIES } = require('../../models/workflow/entityRegistry');
const { handlerExists } = require('../../utils/worklistHelper');
const { isValidIdentifier } = require('../../utils/helperFunction');
const errors = require('../../utils/workflowErrors');

/** Portable document format (design doc 6.4). Bumped only on an incompatible shape change. */
const FORMAT_VERSION = 1;

/*
 * The types icorev5 actually enforces (api/v1/models/entityAttributes.js
 * isValidForDataType); every other string is stored but means nothing, so the
 * endpoint does not offer it. A workflow status attribute is always `text` —
 * it holds a workflow_status_id — but the same definition call is what the
 * studio uses to create the plain attributes a worklist column reads.
 */
const DATA_TYPES = ['text', 'int', 'date', 'timestamp'];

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

/**
 * The who/when/why every write records, spread into the model call as
 * `...auditInfo`. Most endpoints require a reason from the caller; the ones
 * that do not (create, import) supply their own `fallback`.
 */
function audit(options, { required = true, fallback } = {}) {
  const reason = typeof options.changeReasonDetail === 'string' ? options.changeReasonDetail.trim() : '';
  if (!reason && required) throw errors.badRequest('changeReasonDetail is required');
  return {
    user: options.reqUser.user_name,
    date: new Date(),
    changeReasonDetail: reason || fallback || null
  };
}

function positiveInt(value, name) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw errors.badRequest(`${name} must be a positive integer`);
  }
  return parsed;
}

/** A trimmed string, or '' when the value is missing or not a string. */
function trimmedString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/** A trimmed string, or null when the value is missing or blank. */
function optionalTrimmedString(value) {
  const trimmed = trimmedString(value);
  return trimmed || null;
}

function assertSupportedEntity(entityName) {
  if (!isSupportedEntity(entityName)) {
    throw errors.badRequest(`Entity '${entityName}' is not supported by workflows. Supported: ${Object.keys(ENTITIES).join(', ')}`);
  }
  return entityName;
}

/** The live facts validateDocument checks names against. */
async function validationContext(transaction) {
  return {
    knownRoles: await documentModel.fetchAllRoleNames({ transaction }),
    isSupportedEntity,
    entityColumns
  };
}

async function loadOr404(workflowId, opts) {
  const current = await documentModel.loadDocument(workflowId, opts);
  if (!current) throw errors.notFound(`Workflow with id ${workflowId} does not exist.`);
  return current;
}

/** Refuses to drop a status that records still hold (design doc 6.2). */
async function assertStatusRemovalsAllowed(current, removedStatuses, assignments, transaction) {
  const removedIds = removedStatuses.map((status) => status.id);
  const counts = await documentModel.countRecordsByStatus(assignments, removedIds, { transaction });

  const blocked = removedStatuses.filter((status) =>
    counts.some((count) => count.statusId === status.id && count.count > 0));
  if (!blocked.length) return;

  const [first] = blocked;
  throw errors.conflict({
    code: 'STATUS_IN_USE',
    statusName: first.name,
    records: counts
      .filter((count) => count.statusId === first.id)
      .map(({ studyId, count }) => ({ studyId, count })),
    referencedBy: {
      transitions: current.transitions
        .filter((t) => t.fromStatus === first.name || t.toStatus === first.name)
        .map((t) => t.name),
      worklists: current.worklists
        .filter((w) => w.statuses.includes(first.name))
        .map((w) => w.name)
    },
    otherBlockedStatuses: blocked.slice(1).map((status) => status.name)
  });
}

/** Refuses to drop a worklist whose queue still has records (design doc 6.2). */
async function assertWorklistRemovalsAllowed(current, removedWorklists, assignments, transaction) {
  const statusIdByName = new Map(current.statuses.map((status) => [status.name, status.id]));

  for (const removal of removedWorklists) {
    const worklist = current.worklists.find((w) => w.id === removal.id);
    const statusIds = worklist.statuses.map((name) => statusIdByName.get(name));
    const counts = await documentModel.countRecordsByStatus(
      doc.assignmentsInScope(worklist, assignments), statusIds, { transaction });
    const total = counts.reduce((sum, count) => sum + count.count, 0);

    if (total > 0) {
      throw errors.conflict({
        code: 'WORKLIST_IN_USE',
        worklistName: worklist.name,
        count: total,
        records: counts.map(({ studyId, count }) => ({ studyId, count }))
      });
    }
  }
}

/**
 * Rejects removals that would strand records: a status that records still
 * hold, or a worklist whose queue still has records (design doc 6.2).
 */
async function assertRemovalsAllowed(current, plan, transaction) {
  const removedStatuses = plan.statuses.remove;
  const removedWorklists = plan.worklists.remove;
  if (!removedStatuses.length && !removedWorklists.length) return;

  const assignments = await documentModel.fetchAssignments(current.workflowId, { transaction });

  if (removedStatuses.length) {
    await assertStatusRemovalsAllowed(current, removedStatuses, assignments, transaction);
  }
  await assertWorklistRemovalsAllowed(current, removedWorklists, assignments, transaction);
}

/* ------------------------------------------------------------------ */
/* Workflows                                                          */
/* ------------------------------------------------------------------ */

const getWorkflows = run(async (options) => workflowModel.fetchWorkflows(options));

/** POST /workflows — a Draft with its anchor entity chosen once, here. */
const createWorkflow = run(async (options) => {
  const workflowName = trimmedString(options.workflowName);
  if (!workflowName) throw errors.badRequest('workflowName is required');

  const entityName = trimmedString(options.entityName);
  if (!entityName) throw errors.badRequest('entityName is required: it anchors every worklist of the workflow');
  assertSupportedEntity(entityName);

  const description = optionalTrimmedString(options.description);
  const auditInfo = audit(options, { required: false, fallback: 'Workflow created' });

  return seqInst.transaction(async (transaction) => {
    if (await workflowModel.findWorkflowByName(workflowName, { transaction })) {
      throw errors.conflict({ code: 'WORKFLOW_NAME_TAKEN', workflowName });
    }
    const id = await workflowModel.insertWorkflow(
      { workflowName, entityName, description, ...auditInfo }, { transaction });
    return { msg: `Workflow created successfully with id ${id}`, id, version: 1 };
  });
});

const getWorkflow = run(async (options) => {
  const workflowId = positiveInt(options.workflowId, 'workflowId');
  const current = await loadOr404(workflowId);
  const inUseCounts = await documentModel.fetchInUseCounts(current);
  return { ...documentModel.publicDocument(current), inUseCounts };
});

/**
 * The entity is immutable once a study is assigned: status attributes, field
 * rows and records are all resolved against it.
 */
async function assertEntityChangeAllowed(workflowId, current, next, transaction) {
  if (next.entityName === current.entityName) return;

  const assignments = await documentModel.fetchAssignments(workflowId, { transaction });
  if (!assignments.length) return;

  throw errors.conflict({
    code: 'INVALID_STATE',
    message: `entityName is immutable once a study is assigned (${assignments.length} assigned). Remove the assignments, or import a copy on '${next.entityName}'.`,
    entityName: current.entityName
  });
}

/**
 * The other half of the rule `addAssignment` enforces: the worklists apply to
 * a study only if it defines every attribute they read. Assigning checks a new
 * study against the saved worklists; this checks the worklists being saved
 * against every study already assigned, so the order an author works in does
 * not decide whether the rule holds.
 */
async function assertAttributesDefinedInAssignedStudies(workflowId, next, transaction, assignments) {
  const read = doc.attributesRead(next);
  if (!read.length) return;
  const assigned = assignments || await documentModel.fetchAssignments(workflowId, { transaction });
  if (!assigned.length) return;

  // A worklist only has to work in the studies it covers: all of them, or
  // its selected ones.
  const byFinalName = new Map(next.worklists.map((w) => [w.newName || w.name, w]));
  const coveredBy = (worklistNames) => {
    const studies = new Map();
    worklistNames.forEach((name) => {
      doc.assignmentsInScope(byFinalName.get(name), assigned).forEach((a) => studies.set(a.studyId, a));
    });
    return [...studies.values()];
  };

  const defined = await assignmentModel.fetchDefinedAttributesByStudy(
    assigned.map((a) => a.studyId), next.entityName, read.map((r) => r.attributeName), { transaction });
  const missingAttributes = read
    .map((r) => ({
      ...r,
      studies: coveredBy(r.worklists)
        .filter((a) => !defined.get(a.studyId).has(r.attributeName))
        .map((a) => ({ studyId: a.studyId, studyName: a.studyName || a.studyIdentifier || `Study ${a.studyId}` }))
    }))
    .filter((r) => r.studies.length);
  if (!missingAttributes.length) return;

  const describe = (m) => `'${m.attributeName}' (not defined in ${m.studies.map((s) => s.studyName).join(', ')})`;
  throw errors.conflict({
    code: 'ATTRIBUTES_MISSING',
    message: `The worklists read ${missingAttributes.map(describe).join('; ')} on ${next.entityName}, `
      + 'so they could not apply to every assigned study. Define the attribute(s) for those studies, or remove them from the worklists.',
    missingAttributes
  });
}

/**
 * STATUS_ATTRIBUTE_MISMATCH: a worklist reads (as a field or a row filter) at
 * most one status attribute - its own, or, when it names none, the one every
 * assigned study shares. `assignments` is the workflow's, including one about
 * to be added.
 */
function assertStatusAttributesConsistent(next, assignments) {
  const mismatches = doc.statusAttributeMismatches(next, assignments);
  if (!mismatches.length) return;
  throw errors.conflict({
    code: 'STATUS_ATTRIBUTE_MISMATCH',
    message: `${doc.describeStatusAttributeMismatches(mismatches)}. `
      + 'A worklist works with one status attribute, and covers the studies that keep their status in it. Set the worklist\'s '
      + 'statusAttributeName, and give studies that use another one a worklist of their own (or a separate workflow).',
    mismatches
  });
}

/**
 * STATUS_ATTRIBUTE_NOT_ASSIGNED: studies are assigned first, and a worklist
 * then works with the status attribute some of them use. Only a status
 * attribute being set (new worklist, or changed) is checked.
 */
function assertStatusAttributesAssigned(current, next, assignments) {
  const unassigned = doc.unassignedStatusAttributes(current, next, assignments);
  if (!unassigned.length) return;
  const used = [...new Set(assignments.map((a) => a.statusAttributeName))].sort();
  throw errors.conflict({
    code: 'STATUS_ATTRIBUTE_NOT_ASSIGNED',
    message: `${unassigned.map((u) => `worklist '${u.worklist}' works with status attribute '${u.statusAttributeName}'`).join('; ')}, `
      + 'but no assigned study keeps its status in it. Assign the studies first, then pick one of their status attributes'
      + (used.length ? ` (${used.map((n) => `'${n}'`).join(', ')}).` : '; no study is assigned yet.'),
    worklists: unassigned,
    assignedStatusAttributes: used
  });
}

/**
 * A worklist's type is chosen once, when it is created. SYSTEM stores fields
 * and row filters and generates a query from them; CUSTOM stores neither and
 * runs a handler, so switching an existing worklist would either strand what
 * is stored under it or leave it with nothing to show. The worklist is
 * removed and added back as the other type instead.
 */
function assertWorklistTypesUnchanged(current, next) {
  const changed = doc.worklistTypeChanges(current, next);
  if (!changed.length) return;

  throw errors.conflict({
    code: 'WORKLIST_TYPE_IMMUTABLE',
    message: `${changed.map((c) => `worklist '${c.worklist}' is stored as ${c.from} and cannot become ${c.to}`).join('; ')}. `
      + 'A worklist keeps the type it was created with; remove it and add a new one of the other type.',
    worklists: changed
  });
}

/** PUT /workflows/:id — replace the document in one transaction (design doc 6.2). */
const updateWorkflow = run(async (options) => {
  const workflowId = positiveInt(options.workflowId, 'workflowId');
  const auditInfo = audit(options);
  const body = options.document || {};
  if (body.version === undefined || body.version === null) throw errors.badRequest('version is required');

  return seqInst.transaction(async (transaction) => {
    const current = await loadOr404(workflowId, { transaction, lock: true });

    // Optimistic locking: the client must have been editing the latest version.
    if (Number(body.version) !== current.version) {
      throw errors.conflict({
        code: 'VERSION_CONFLICT',
        currentVersion: current.version,
        sentVersion: Number(body.version)
      });
    }
    if (current.workflowState === 'Retired') {
      throw errors.conflict({ code: 'WORKFLOW_RETIRED', message: 'A retired workflow cannot be edited.' });
    }

    // entityName may be omitted to keep it; it is the one header field with a lock.
    const next = doc.normalizeDocument({
      ...body,
      entityName: body.entityName === undefined ? current.entityName : body.entityName
    });
    await assertEntityChangeAllowed(workflowId, current, next, transaction);
    // A worklist the client sent without statusAttributeName keeps the stored one.
    doc.inheritStatusAttribute(current, next);

    const assignments = await documentModel.fetchAssignments(workflowId, { transaction });
    const validation = doc.validateDocument(next, await validationContext(transaction));
    if (validation.length) throw errors.invalidDocument(validation);

    if (next.workflowName.toLowerCase() !== current.workflowName.toLowerCase()) {
      const other = await workflowModel.findWorkflowByName(next.workflowName, { transaction });
      if (other && other.workflowId !== workflowId) {
        throw errors.conflict({ code: 'WORKFLOW_NAME_TAKEN', workflowName: next.workflowName });
      }
    }

    const plan = doc.planChanges(current, next);
    if (doc.isEmptyPlan(plan)) return { msg: 'No changes', version: current.version, changed: false };

    // What a worklist is comes before what it shows: a type change is refused
    // whatever else the save carries.
    assertWorklistTypesUnchanged(current, next);
    // Studies come first: a worklist's status attribute must be one an
    // assigned study uses.
    assertStatusAttributesAssigned(current, next, assignments);
    // The status-attribute rule first: when both apply, "this is not your
    // status attribute" is the answer to act on, not "some study lacks it".
    assertStatusAttributesConsistent(next, assignments);
    await assertAttributesDefinedInAssignedStudies(workflowId, next, transaction, assignments);
    await assertRemovalsAllowed(current, plan, transaction);
    await documentModel.applyPlan(workflowId, current, plan, auditInfo, transaction);
    const version = await documentModel.bumpVersion(workflowId, auditInfo, transaction);
    return { msg: 'Workflow saved successfully', version, changed: true };
  });
});

const deleteWorkflow = run(async (options) => {
  const workflowId = positiveInt(options.workflowId, 'workflowId');
  const auditInfo = audit(options);

  return seqInst.transaction(async (transaction) => {
    const current = await loadOr404(workflowId, { transaction, lock: true });
    const assignments = await documentModel.fetchAssignments(workflowId, { transaction });
    const statusIds = current.statuses.map((status) => status.id);
    const counts = await documentModel.countRecordsByStatus(assignments, statusIds, { transaction });

    // Deleting a workflow records still sit in would strand them.
    if (counts.some((count) => count.count > 0)) {
      throw errors.conflict({
        code: 'WORKFLOW_IN_USE',
        records: counts
          .filter((count) => count.count > 0)
          .map(({ studyId, statusId, count }) => ({
            studyId,
            statusName: current.statuses.find((status) => status.id === statusId).name,
            count
          }))
      });
    }

    await workflowModel.deleteWorkflowCascade(workflowId, auditInfo, { transaction });
    return { msg: 'Workflow deleted successfully' };
  });
});

/**
 * Draft -> Active (design doc 6.1). Validates the whole graph, requires an
 * assignment and a status and role on every worklist.
 *
 * No records are written, and none need to be: from the moment the workflow is
 * Active, every record of an assigned study that it does not already hold
 * reads as sitting at the initial status and appears in the queues that list
 * that status (`resolveLegalScope`, auto-entry). A record created afterwards is
 * in the queue as soon as it exists, which a sweep at deploy time could never
 * manage. The status row itself is written by the first transition the record
 * is put through.
 */
const deployWorkflow = run(async (options) => {
  const workflowId = positiveInt(options.workflowId, 'workflowId');
  const auditInfo = audit(options);

  return seqInst.transaction(async (transaction) => {
    const current = await loadOr404(workflowId, { transaction, lock: true });
    if (current.workflowState !== 'Draft') {
      throw errors.conflict({
        code: 'INVALID_STATE',
        message: `Only a Draft workflow can be activated (current: ${current.workflowState}).`
      });
    }

    const assignments = await documentModel.fetchAssignments(workflowId, { transaction });
    const validation = [
      ...doc.validateDocument(current, await validationContext(transaction)),
      ...doc.validateForDeploy(current, assignments)
    ];
    if (validation.length) throw errors.invalidDocument(validation);

    await workflowModel.setWorkflowState(workflowId, 'Active', auditInfo, { transaction });
    return { msg: 'Workflow activated successfully', workflowState: 'Active' };
  });
});

/**
 * Active -> Inactive: the pause. Every queue of the workflow stops being
 * runnable the moment the state is written — `RUNTIME_STATES` excludes
 * Inactive, so the worklists drop out of "my queues", refuse to open, auto-entry
 * stops and no transition can be executed, on records in flight or not.
 *
 * Nothing is written to the records themselves: a paused workflow holds every
 * record exactly where it stood, and resuming puts the same queues back with
 * the same contents. That is what makes this reversible where retiring is not.
 *
 * The definition stays editable while paused, as it is while Active — pausing
 * is a runtime switch, not a return to authoring.
 */
const deactivateWorkflow = run(async (options) => {
  const workflowId = positiveInt(options.workflowId, 'workflowId');
  const auditInfo = audit(options);

  return seqInst.transaction(async (transaction) => {
    const current = await loadOr404(workflowId, { transaction, lock: true });
    if (current.workflowState !== 'Active') {
      throw errors.conflict({
        code: 'INVALID_STATE',
        message: `Only an Active workflow can be paused (current: ${current.workflowState}).`
      });
    }
    await workflowModel.setWorkflowState(workflowId, 'Inactive', auditInfo, { transaction });
    return { msg: 'Workflow paused successfully', workflowState: 'Inactive' };
  });
});

/**
 * Inactive -> Active: the resume. Re-validated like a deploy, because the
 * document stayed editable while it was paused and may have been changed into
 * one that could not be deployed from Draft.
 */
const activateWorkflow = run(async (options) => {
  const workflowId = positiveInt(options.workflowId, 'workflowId');
  const auditInfo = audit(options);

  return seqInst.transaction(async (transaction) => {
    const current = await loadOr404(workflowId, { transaction, lock: true });
    if (current.workflowState !== 'Inactive') {
      throw errors.conflict({
        code: 'INVALID_STATE',
        message: `Only an Inactive workflow can be resumed (current: ${current.workflowState}).`
      });
    }

    const assignments = await documentModel.fetchAssignments(workflowId, { transaction });
    const validation = [
      ...doc.validateDocument(current, await validationContext(transaction)),
      ...doc.validateForDeploy(current, assignments)
    ];
    if (validation.length) throw errors.invalidDocument(validation);

    await workflowModel.setWorkflowState(workflowId, 'Active', auditInfo, { transaction });
    return { msg: 'Workflow resumed successfully', workflowState: 'Active' };
  });
});

/**
 * Active | Inactive -> Retired: no new assignments or entries; in-flight
 * records keep moving. A paused workflow can be retired without being resumed
 * first — the decision to stop for good does not need the queues reopened.
 */
const retireWorkflow = run(async (options) => {
  const workflowId = positiveInt(options.workflowId, 'workflowId');
  const auditInfo = audit(options);

  return seqInst.transaction(async (transaction) => {
    const current = await loadOr404(workflowId, { transaction, lock: true });
    if (current.workflowState !== 'Active' && current.workflowState !== 'Inactive') {
      throw errors.conflict({
        code: 'INVALID_STATE',
        message: `Only an Active or Inactive workflow can be retired (current: ${current.workflowState}).`
      });
    }
    await workflowModel.setWorkflowState(workflowId, 'Retired', auditInfo, { transaction });
    return { msg: 'Workflow retired successfully', workflowState: 'Retired' };
  });
});

/* ------------------------------------------------------------------ */
/* Assignments                                                        */
/* ------------------------------------------------------------------ */

const getAssignments = run(async (options) => {
  const workflowId = positiveInt(options.workflowId, 'workflowId');
  const current = await loadOr404(workflowId);
  const assignments = await documentModel.fetchAssignments(workflowId);

  // Auto-entry only happens on an Active workflow that has an initial status
  // to put records at; anywhere else the count would promise a queue nobody
  // can open. Kept at the workflow level deliberately — whether a *particular*
  // worklist shows them also depends on its own statuses, which is a question
  // about that worklist, not about this assignment.
  const autoEnters = current.workflowState === 'Active'
    && current.statuses.some((status) => status.isInitial);

  const data = [];
  for (const assignment of assignments) {
    data.push({
      assignmentId: assignment.assignmentId,
      studyId: assignment.studyId,
      studyIdentifier: assignment.studyIdentifier,
      studyName: assignment.studyName,
      statusAttributeName: assignment.statusAttributeName,
      // Above 0 locks the assignment: its statusAttributeName is immutable and removal is refused.
      recordCount: await assignmentModel.countRecordsWithStatus(assignment),
      // Shown, never used as a guard: these records hold no value to release.
      autoEnteredCount: autoEnters ? await assignmentModel.countAutoEnteredRecords(assignment) : 0,
      dateCreated: assignment.dateCreated,
      createdBy: assignment.createdBy
    });
  }
  return { data };
});

/**
 * POST /workflows/:id/assignments — binds a study. The entity is the
 * workflow's, so only the study and the status attribute are sent.
 *
 * Collision rule: one live (study, workflow.entity_name, status attribute),
 * so several workflows can govern the same records provided each tracks
 * status in its own attribute. It spans two tables, so it is checked here
 * under an advisory lock on the study rather than by a unique key.
 */
/**
 * Every check a (study, status attribute) binding must pass, shared by
 * `addAssignment` and `changeAssignmentAttribute` so the two cannot drift.
 * Takes the study's advisory lock, so it must run inside the caller's
 * transaction. `assignmentId` is the binding being changed: it is left out of
 * the collision check and stands in the consistency check with its new
 * attribute. Returns the worklists that will cover the study.
 */
async function assertBindingAllowed({ current, studyId, statusAttributeName, assignmentId = null, transaction }) {
  const { workflowId, entityName } = current;

  if (!(await assignmentModel.studyAttributeExists(studyId, entityName, statusAttributeName, { transaction }))) {
    throw errors.badRequest(`Attribute '${statusAttributeName}' is not defined in study_attribute for study ${studyId}, entity '${entityName}'. Create it before assigning.`);
  }
  await assertCanHoldStatus(entityName, statusAttributeName, { transaction });

  // The collision rule spans two tables, so it is serialised on the study.
  await assignmentModel.lockStudyForAssignment(studyId, { transaction });
  const collisions = (await assignmentModel.findCollisions(
    workflowId, studyId, entityName, statusAttributeName, { transaction }))
    .filter((c) => c.assignmentId !== assignmentId);

  if (collisions.length) {
    const ownAssignment = collisions.find((c) => c.reason === 'STUDY_ALREADY_ASSIGNED');
    const other = collisions[0];
    // A claim from an entity stored in the same tables (storage / pipeline)
    // says so: otherwise the refusal names an entity the author did not pick.
    const sameRows = other.entityName && other.entityName !== entityName
      ? ` (a ${other.entityName} workflow: ${other.entityName} and ${entityName} records are the same rows)`
      : '';
    throw errors.conflict({
      code: 'ASSIGNMENT_CONFLICT',
      message: ownAssignment
        ? `Study ${studyId} is already assigned to this workflow (status in '${ownAssignment.statusAttributeName}').`
        : `'${statusAttributeName}' already tracks status for workflow '${other.workflowName}'${sameRows} on study ${studyId} / ${entityName}. Pick another attribute.`,
      claimedBy: ownAssignment ? null : collisions[0].workflowId,
      collisions
    });
  }

  // The study joins the worklists working with its status attribute, and
  // those that name none. Nothing to choose: the attribute decides.
  const covering = current.worklists
    .filter((w) => doc.assignmentsInScope(w, [{ studyId, statusAttributeName }]).length > 0);

  // A worklist reading a status attribute must not take in a study that
  // keeps its status elsewhere (STATUS_ATTRIBUTE_MISMATCH).
  const assignments = await documentModel.fetchAssignments(workflowId, { transaction });
  const after = assignmentId === null
    ? [...assignments, { studyId, statusAttributeName }]
    : assignments.map((a) => (a.assignmentId === assignmentId ? { ...a, statusAttributeName } : a));
  assertStatusAttributesConsistent(current, after);

  // The worklists apply to a study only if it defines every attribute they
  // read, as a field or in a row filter. Checked against the saved document;
  // `updateWorkflow` checks the other direction.
  const read = doc.attributesRead({ worklists: covering });
  const defined = (await assignmentModel.fetchDefinedAttributesByStudy(
    [studyId], entityName, read.map((r) => r.attributeName), { transaction })).get(studyId);
  const missing = read.filter((r) => !defined.has(r.attributeName));
  if (missing.length) {
    throw errors.conflict({
      code: 'ATTRIBUTES_MISSING',
      message: `Study ${studyId} does not define ${missing.map((m) => `'${m.attributeName}'`).join(', ')} on ${entityName}, `
        + 'so the worklists cannot apply to this study. Define the attribute(s) for the study, or remove them from the worklists, then assign it.',
      studyId,
      missingAttributes: missing
    });
  }

  return covering;
}

const addAssignment = run(async (options) => {
  const workflowId = positiveInt(options.workflowId, 'workflowId');
  const studyId = positiveInt(options.studyId, 'studyId');
  const statusAttributeName = trimmedString(options.statusAttributeName);
  if (!statusAttributeName) throw errors.badRequest('statusAttributeName is required');
  const auditInfo = audit(options);

  return seqInst.transaction(async (transaction) => {
    const current = await loadOr404(workflowId, { transaction, lock: true });
    const { entityName } = current;

    if (current.workflowState === 'Retired') {
      throw errors.conflict({ code: 'WORKFLOW_RETIRED', message: 'A retired workflow cannot take new assignments.' });
    }
    if (!(await assignmentModel.studyExists(studyId, { transaction }))) {
      throw errors.notFound(`Study with id ${studyId} does not exist.`);
    }
    const covering = await assertBindingAllowed({ current, studyId, statusAttributeName, transaction });

    const id = await assignmentModel.insertAssignment(
      { workflowId, studyId, statusAttributeName, ...auditInfo }, { transaction });
    // Empty by construction now that a missing attribute refuses the
    // assignment; kept so the response shape does not change.
    const unresolvedFields = await assignmentModel.fetchUnresolvedFields(
      workflowId, studyId, entityName, { transaction });
    return {
      msg: `Assignment created successfully with id ${id}`,
      id,
      unresolvedFields,
      // Empty when no worklist works with this status attribute: the study's
      // records are in no queue until one does.
      worklists: covering.map((w) => w.name)
    };
  });
});

/**
 * DELETE /workflows/:id/assignments/:aid — refused while any record holds a
 * status under it. statusAttributeName is immutable once records carry
 * values, so rebinding is delete-and-recreate, never an update.
 */
const removeAssignment = run(async (options) => {
  const workflowId = positiveInt(options.workflowId, 'workflowId');
  const assignmentId = positiveInt(options.assignmentId, 'assignmentId');
  const auditInfo = audit(options);

  return seqInst.transaction(async (transaction) => {
    const assignment = await assignmentModel.fetchAssignmentById(workflowId, assignmentId, { transaction });
    if (!assignment) {
      throw errors.notFound(`Assignment with id ${assignmentId} does not exist on workflow ${workflowId}.`);
    }

    const count = await assignmentModel.countRecordsWithStatus(assignment, { transaction });
    /*
     * Records cannot leave a workflow on their own — every transition lands on
     * a status — so an assignment with records in flight would lock for good.
     * `releaseRecords` is the way out, and it is explicit: the default is
     * still a refusal, because dropping the status of every record in a study
     * is not something to do by accident.
     */
    if (count > 0 && options.releaseRecords !== true) {
      throw errors.conflict({ code: 'ASSIGNMENT_IN_USE', assignmentId, studyId: assignment.studyId, count });
    }

    const released = count > 0 ? await assignmentModel.releaseRecords(assignment, auditInfo, { transaction }) : 0;
    await assignmentModel.deleteAssignment(assignmentId, auditInfo, { transaction });

    return {
      msg: released > 0
        ? `Assignment deleted successfully; ${released} record(s) taken out of the workflow`
        : 'Assignment deleted successfully',
      released
    };
  });
});

/**
 * PATCH /workflows/:id/assignments/:aid — points an assignment at another
 * status attribute, while no record holds a status under it.
 *
 * Only then is there nothing to lose: the records' place in the workflow lives
 * in the old attribute, so moving the pointer once they hold one would drop
 * them to the initial status, leave their values as data no workflow claims,
 * and split their history. 409 ASSIGNMENT_IN_USE past that point, as removal
 * is; the way out is removing with `releaseRecords` and assigning again.
 *
 * Updated in place rather than deleted and recreated, so the assignment keeps
 * its id and its audit trail, and a refused change leaves the study assigned
 * as it was. The new binding passes exactly the checks a new assignment does.
 */
const changeAssignmentAttribute = run(async (options) => {
  const workflowId = positiveInt(options.workflowId, 'workflowId');
  const assignmentId = positiveInt(options.assignmentId, 'assignmentId');
  const statusAttributeName = trimmedString(options.statusAttributeName);
  if (!statusAttributeName) throw errors.badRequest('statusAttributeName is required');
  const auditInfo = audit(options);

  return seqInst.transaction(async (transaction) => {
    const current = await loadOr404(workflowId, { transaction, lock: true });
    if (current.workflowState === 'Retired') {
      throw errors.conflict({ code: 'WORKFLOW_RETIRED', message: 'A retired workflow\'s assignments cannot be rebound.' });
    }

    const assignment = await assignmentModel.fetchAssignmentById(workflowId, assignmentId, { transaction });
    if (!assignment) {
      throw errors.notFound(`Assignment with id ${assignmentId} does not exist on workflow ${workflowId}.`);
    }
    const previous = assignment.statusAttributeName;
    if (previous === statusAttributeName) {
      throw errors.badRequest(`Study ${assignment.studyId} already keeps its status in '${statusAttributeName}'.`);
    }

    // Serialise with other claims on the study before counting, so the count
    // the change is allowed on is the one it commits with.
    await assignmentModel.lockStudyForAssignment(assignment.studyId, { transaction });
    const count = await assignmentModel.countRecordsWithStatus(assignment, { transaction });
    if (count > 0) {
      throw errors.conflict({
        code: 'ASSIGNMENT_IN_USE',
        message: `${count} record(s) in study ${assignment.studyId} hold a status in '${previous}', so its status attribute can no longer change. `
          + 'Remove the assignment with releaseRecords to take them out of the workflow, then assign the study again.',
        assignmentId,
        studyId: assignment.studyId,
        count
      });
    }

    const covering = await assertBindingAllowed({
      current, studyId: assignment.studyId, statusAttributeName, assignmentId, transaction
    });
    await assignmentModel.updateAssignmentAttribute(assignmentId, statusAttributeName, auditInfo, { transaction });

    return {
      msg: `Study ${assignment.studyId} now keeps its status in '${statusAttributeName}'`,
      assignmentId,
      statusAttributeName,
      previousStatusAttributeName: previous,
      // As on POST: every worklist that now covers the study (empty: no queue yet).
      worklists: covering.map((w) => w.name)
    };
  });
});

/* ------------------------------------------------------------------ */
/* Pickers: the lists the studio fills its dropdowns from             */
/* ------------------------------------------------------------------ */

/**
 * GET /workflows/:id/available-fields[?studyId=|?studyIds=1,2] — the field
 * universe for the workflow's entity. Attribute availability is counted across
 * the assigned studies, just `studyId` when given, or the assigned studies
 * among `studyIds` (a worklist limited to selected studies). A workflow with
 * no assignment yet gets every attribute any study declares on its entity, so
 * its worklists can be authored before the studies are chosen.
 */
const getAvailableFields = run(async (options) => {
  const workflowId = positiveInt(options.workflowId, 'workflowId');
  const current = await loadOr404(workflowId);

  let studyIds;
  if (options.studyId) {
    const studyId = positiveInt(options.studyId, 'studyId');
    if (!(await assignmentModel.studyExists(studyId))) {
      throw errors.notFound(`Study with id ${studyId} does not exist.`);
    }
    studyIds = [studyId];
  } else {
    const assignments = await documentModel.fetchAssignments(workflowId);
    studyIds = [...new Set(assignments.map((assignment) => assignment.studyId))];
    if (options.studyIds !== undefined && options.studyIds !== null && options.studyIds !== '') {
      const wanted = new Set(String(options.studyIds).split(',').map((id) => positiveInt(id.trim(), 'studyIds')));
      studyIds = studyIds.filter((id) => wanted.has(id));
    }
  }

  return {
    entityName: current.entityName,
    totalStudies: studyIds.length,
    data: await workflowModel.fetchAvailableFields(current.entityName, studyIds)
  };
});

/**
 * GET /workflows/entities — the entities a workflow can govern.
 *
 * `workflow.entity_name` is chosen once, on create, and anchors everything
 * below the workflow, but the registry that decides which names are legal
 * lives here (entityRegistry.ENTITIES). Without this the studio would have to
 * hard-code the list and would disagree with the server the moment either
 * changed; `POST /workflows` validates against the same registry.
 */
const getEntities = run(async () => ({ data: await workflowModel.fetchEntities() }));

/**
 * GET /workflows/:id/candidate-studies — the studies this workflow can be
 * assigned to, i.e. the ones its entity reaches, with how many records of it
 * each holds and which are already assigned.
 *
 * The study picker cannot work this out: `/api/v1/studies` lists every study
 * in the instance, and whether `case_sample` or `storage` exists in one is a
 * question about this entity's join graph, which lives here.
 *
 * `includeAll=true` lifts that filter and lists every study, each row still
 * flagged with `reachesEntity`. The reach rule is the right default but not a
 * law: a study is routinely configured before its records land, so an operator
 * who knows the study belongs is not made to wait for the data to agree.
 * `addAssignment` is unchanged — it only ever required the status attribute to
 * exist on (study, entity) — so what this reveals is genuinely assignable
 * rather than a picker that dead-ends on a 400.
 */
const getCandidateStudies = run(async (options) => {
  const workflowId = positiveInt(options.workflowId, 'workflowId');
  const current = await loadOr404(workflowId);
  // The validator coerces the query param, but the service is also called directly.
  const includeAll = options.includeAll === true || options.includeAll === 'true';

  const assignments = await documentModel.fetchAssignments(workflowId);
  const statusAttributeByStudy = new Map(
    assignments.map((assignment) => [assignment.studyId, assignment.statusAttributeName])
  );

  const result = await assignmentModel.fetchCandidateStudies(current.entityName, {
    searchTerm: trimmedString(options.searchTerm),
    page: options.page,
    count: options.count,
    includeAll
  });

  return {
    entityName: current.entityName,
    includeAll,
    totalCount: result.totalCount,
    data: result.data.map((study) => ({
      ...study,
      // Already assigned studies are listed, not hidden: seeing that a study
      // is taken (and by which attribute) beats wondering where it went.
      assignedStatusAttributeName: statusAttributeByStudy.has(study.studyId)
        ? statusAttributeByStudy.get(study.studyId)
        : null
    }))
  };
});

/** How many records the queue preview shows. */
const SAMPLE_RECORDS = 5;

/** `a,b,c` or a repeated query param -> trimmed, de-duplicated names. */
function nameList(value, label) {
  let raw = [];
  if (Array.isArray(value)) raw = value;
  else if (typeof value === 'string') raw = value.split(',');

  const names = [...new Set(raw.map((name) => String(name).trim()).filter(Boolean))];

  // These names reach the SQL as identifiers, so they are checked, not bound.
  const invalid = names.find((name) => !isValidIdentifier(name));
  if (invalid) throw errors.badRequest(`${label} '${invalid}' is not a valid identifier.`);
  return names;
}

/**
 * GET /workflows/:id/sample-records?studyId=&columns=&attributes= — the first
 * few records of the workflow's entity in one study, with the values of the
 * named fields: what the studio's queue preview fills its rows with.
 *
 * The fields come from the request, not the saved document, because the
 * preview is of a draft the author has not saved yet. That makes the column
 * whitelist the only thing standing between the query string and the SQL, so
 * an unknown column is refused rather than skipped; attribute names are
 * always bound.
 *
 * Study scope only: the draft's statuses and row filters are not saved either,
 * so these are the study's records, not the queue's. `statusName` is set where
 * the record holds a status of this workflow under the study's assignment.
 */
const getSampleRecords = run(async (options) => {
  const workflowId = positiveInt(options.workflowId, 'workflowId');
  const studyId = positiveInt(options.studyId, 'studyId');
  const current = await loadOr404(workflowId);
  if (!(await assignmentModel.studyExists(studyId))) {
    throw errors.notFound(`Study with id ${studyId} does not exist.`);
  }

  const entity = resolveEntity(current.entityName);
  const columns = nameList(options.columns, 'Column');
  const unknownColumn = columns.find((name) => !entity.columns.includes(name));
  if (unknownColumn) {
    throw errors.badRequest(`'${unknownColumn}' is not a column of '${entity.entityName}'.`);
  }
  const attributes = nameList(options.attributes, 'Attribute');

  const assignments = await documentModel.fetchAssignments(workflowId);
  const assignment = assignments.find((a) => a.studyId === studyId) || null;
  const statusAttributeName = assignment ? assignment.statusAttributeName : null;

  const recordIds = await runtime.fetchSampleRecordIds(entity, studyId, SAMPLE_RECORDS);
  const attributesToRead = statusAttributeName ? [...attributes, statusAttributeName] : attributes;
  const [columnValues, attributeValues, statusNames] = await Promise.all([
    runtime.fetchColumnValues(entity, recordIds, columns),
    runtime.fetchAttributeValues(entity, recordIds, attributesToRead),
    statusAttributeName ? runtime.fetchStatusNames(workflowId) : new Map()
  ]);

  return {
    studyId,
    statusAttributeName,
    data: recordIds.map((recordId) => {
      const row = columnValues[recordId] || {};
      const attrs = attributeValues[recordId] || {};
      // A value that is no status of this workflow (another workflow's, or a
      // pre-v2 leftover) does not put the record in it.
      const stored = statusAttributeName ? attrs[statusAttributeName] : undefined;
      const statusName = stored === undefined ? null : statusNames.get(Number(stored)) || null;

      return {
        recordId,
        statusName,
        columns: Object.fromEntries(columns.map((name) => [name, row[name] === undefined ? null : row[name]])),
        attributes: Object.fromEntries(attributes.map((name) => [name, attrs[name] === undefined ? null : attrs[name]]))
      };
    })
  };
});

/**
 * 409 ATTRIBUTE_HOLDS_DATA when records already hold values in the attribute
 * that no workflow wrote (usage DATA, see workflowModel.classifyAttributeUsage)
 * — whether or not some workflow already tracks status in it. Taking it as a
 * status attribute would lock those values against ordinary edits in every
 * study, the queue could not read them as a status, and an entry transition
 * would overwrite them with status ids.
 */
async function assertCanHoldStatus(entityName, attributeName, options = {}) {
  const usage = (await workflowModel.classifyAttributeUsage(entityName, [attributeName], options)).get(attributeName);
  if (usage !== 'DATA') return;
  const { count, examples, trackedBy } = await workflowModel.sampleAttributeValues(entityName, attributeName, options);
  const records = `${count} ${entityName} record${count === 1 ? '' : 's'}`;
  const eg = examples.length ? ` (e.g. ${examples.map((e) => `'${e}'`).join(', ')})` : '';
  throw errors.conflict({
    code: 'ATTRIBUTE_HOLDS_DATA',
    attributeName,
    entityName,
    valueCount: count,
    examples,
    // Non-empty when the attribute was claimed over existing data: the values
    // above are not statuses of any of these workflows.
    trackedBy,
    message: trackedBy.length
      ? `'${attributeName}' holds values on ${records}${eg} that are not statuses of the workflow`
        + `${trackedBy.length === 1 ? '' : 's'} already tracking status in it (${trackedBy.map((t) => `'${t.workflowName}'`).join(', ')}). `
        + 'Create a new attribute for this workflow, or migrate those values to status ids first.'
      : `'${attributeName}' already holds data on ${records}${eg}. `
        + 'A status attribute must be new, empty, or already track a workflow status. Create a new attribute for it.'
  });
}

/** GET /workflows/:id/status-attributes?studyId= — candidates on the workflow's entity, flagged with their claimant and usage. */
const MAX_STATUS_ATTRIBUTE_BATCH = 500;
/*
 * `studyId` answers a list for one study. `studyIds` (comma separated) answers
 * a map keyed by study id in one round trip: the assignment dialog plans across
 * the whole selection, and per study that was one request per selected study —
 * 121 concurrent ones on a select-all, each classifying the same names again.
 */
const getStatusAttributes = run(async (options) => {
  const workflowId = positiveInt(options.workflowId, 'workflowId');
  const current = await loadOr404(workflowId);

  if (options.studyIds === undefined || options.studyIds === null || options.studyIds === '') {
    const studyId = positiveInt(options.studyId, 'studyId');
    if (!(await assignmentModel.studyExists(studyId))) {
      throw errors.notFound(`Study with id ${studyId} does not exist.`);
    }
    return { data: await workflowModel.fetchStatusAttributeCandidates(studyId, current.entityName) };
  }

  const raw = Array.isArray(options.studyIds) ? options.studyIds : String(options.studyIds).split(',');
  if (!raw.length) throw errors.badRequest('studyIds must name at least one study');
  if (raw.length > MAX_STATUS_ATTRIBUTE_BATCH) {
    throw errors.badRequest(`At most ${MAX_STATUS_ATTRIBUTE_BATCH} studies can be queried in one request (got ${raw.length}).`);
  }
  const studyIds = [...new Set(raw.map((id) => positiveInt(id, 'studyId')))];
  const live = await workflowModel.fetchExistingStudyIds(studyIds);
  const unknown = studyIds.find((id) => !live.has(id));
  if (unknown !== undefined) throw errors.notFound(`Study with id ${unknown} does not exist.`);

  const byStudy = await workflowModel.fetchStatusAttributeCandidatesMany(studyIds, current.entityName);
  // Every requested study gets a key, including one that declares nothing.
  return { data: Object.fromEntries(studyIds.map((id) => [id, byStudy.get(id) || []])) };
});

/** Reads and checks the body of POST /workflows/:id/status-attributes. */
function readStatusAttributeRequest(options) {
  const attributeName = trimmedString(options.attributeName);
  if (!attributeName) throw errors.badRequest('attributeName is required');
  if (!isValidIdentifier(attributeName)) {
    throw errors.badRequest(`attributeName '${attributeName}' must start with a letter or underscore and contain only letters, digits and underscores.`);
  }

  const displayName = trimmedString(options.displayName);
  if (!displayName) throw errors.badRequest('displayName is required');

  const dataType = options.dataType === undefined || options.dataType === null
    ? 'text'
    : String(options.dataType).trim();
  if (!DATA_TYPES.includes(dataType)) {
    throw errors.badRequest(`dataType must be one of: ${DATA_TYPES.join(', ')}`);
  }

  const description = optionalTrimmedString(options.description);
  const displayOrder = options.displayOrder === undefined || options.displayOrder === null
    ? null
    : positiveInt(options.displayOrder, 'displayOrder');

  return { attributeName, displayName, dataType, description, displayOrder };
}

/**
 * POST /workflows/:id/status-attributes — defines an attribute on (study,
 * workflow.entity_name) so it can be assigned: the "create attribute" path of
 * the assignment editor (design doc 7). An assignment is refused outright for
 * an attribute the study does not define, so without this the studio
 * dead-ends on a picker it cannot fill. icorev5 serves the same two writes
 * from /api/v1/studyAttributes (addStudyAttribute).
 *
 * Re-declaring an existing (study, entity, name) is an idempotent relabel, not
 * an error, which is what makes the studio's save button safe to press twice.
 *
 * Deviation from v1, deliberate: an existing catalog entry's data_type is
 * never rewritten (409 ATTRIBUTE_TYPE_MISMATCH instead) — a workflow dialog is
 * the wrong place to retype an attribute other studies share. And no default
 * value is accepted: v1 bulk-writes a default into <entity>_attribute_value,
 * which for a status attribute would put every record of the study into the
 * workflow behind the assignment's back.
 */
const createStatusAttribute = run(async (options) => {
  const workflowId = positiveInt(options.workflowId, 'workflowId');
  const studyId = positiveInt(options.studyId, 'studyId');
  const { attributeName, displayName, dataType, description, displayOrder } = readStatusAttributeRequest(options);
  const auditInfo = audit(options);

  return seqInst.transaction(async (transaction) => {
    const { entityName } = await loadOr404(workflowId, { transaction });
    if (!(await assignmentModel.studyExists(studyId, { transaction }))) {
      throw errors.notFound(`Study with id ${studyId} does not exist.`);
    }

    // 0. Only an attribute that is new, empty or already a status attribute
    // can become one: declaring a data attribute here would only lead to an
    // assignment that is refused for the same reason.
    await assertCanHoldStatus(entityName, attributeName, { transaction });

    // 1. The platform-wide catalog entry. Its type is never rewritten here.
    const master = await studyAttributeModel.fetchAttributeMaster(attributeName, { transaction });
    if (master && master.dataType && master.dataType !== dataType) {
      throw errors.conflict({
        code: 'ATTRIBUTE_TYPE_MISMATCH',
        attributeName,
        existingDataType: master.dataType,
        requestedDataType: dataType,
        message: `Attribute '${attributeName}' already exists platform-wide as ${master.dataType}. Declare it as ${master.dataType}, or change its type through study design.`
      });
    }
    if (!master) {
      await studyAttributeModel.insertAttributeMaster(
        { attributeName, description, dataType, ...auditInfo }, { transaction });
    }

    // 2. The per-study declaration. Re-declaring is an idempotent relabel.
    const existing = await studyAttributeModel.fetchStudyAttribute(
      studyId, entityName, attributeName, { transaction });
    const id = await studyAttributeModel.upsertStudyAttribute(
      { studyId, entity: entityName, attributeName, displayName, displayOrder, ...auditInfo }, { transaction });

    return {
      msg: existing
        ? `Study attribute '${attributeName}' updated successfully with id ${id}`
        : `Study attribute '${attributeName}' created successfully with id ${id}`,
      id,
      created: !existing,
      studyId,
      entityName,
      attributeName,
      displayName,
      // attribute_master.data_type is nullable; an untyped catalog row falls back to the request
      dataType: (master && master.dataType) || dataType
    };
  });
});

/* ------------------------------------------------------------------ */
/* Export / import                                                    */
/* ------------------------------------------------------------------ */

const exportWorkflow = run(async (options) => {
  const workflowId = positiveInt(options.workflowId, 'workflowId');
  const current = await loadOr404(workflowId);
  return {
    formatVersion: FORMAT_VERSION,
    sourceEnvironment: config.has('BASE_URL') ? config.get('BASE_URL') : null,
    exportedAt: new Date().toISOString(),
    exportedBy: options.reqUser.user_name,
    document: doc.toPortable(current)
  };
});

/**
 * Prepares an incoming portable document: applies the entity override and the
 * role mapping, and strips renames (a portable document never carries them).
 */
function prepareImportedDocument(body) {
  const entityOverride = trimmedString(body.entityName) || null;
  const normalized = doc.normalizeDocument({
    ...body.document,
    ...(entityOverride ? { entityName: entityOverride } : {})
  });
  const mapped = doc.applyRoleMapping(normalized, body.roleMapping);

  mapped.statuses.forEach((status) => delete status.newName);
  mapped.transitions.forEach((transition) => delete transition.newName);
  mapped.worklists.forEach((worklist) => delete worklist.newName);
  // A status attribute is a name, so it ports; absent in an older export = none.
  mapped.worklists.forEach((worklist) => {
    if (worklist.statusAttributeName === undefined) worklist.statusAttributeName = null;
  });

  return mapped;
}

/**
 * What this environment can and cannot honour about the incoming document:
 * roles it does not have, handlers it has not deployed, a name already taken,
 * and any ordinary validation errors.
 */
async function buildImportReport(mapped, body, ctx) {
  const formatVersion = body.formatVersion === undefined || body.formatVersion === null
    ? FORMAT_VERSION
    : Number(body.formatVersion);
  const formatVersionSupported = Number.isInteger(formatVersion)
    && formatVersion >= 1
    && formatVersion <= FORMAT_VERSION;

  const missingRoles = doc.referencedRoles(mapped).filter((role) => !ctx.knownRoles.has(role));
  // A CUSTOM worklist carrying no handler imports fine - it is as unservable
  // here as it was where it was exported. Only a named handler this
  // environment has not deployed is a gap.
  const missingHandlers = [...new Set(mapped.worklists
    .filter((worklist) => worklist.worklistType === 'CUSTOM'
      && worklist.handlerName && !handlerExists(worklist.handlerName))
    .map((worklist) => worklist.handlerName))];
  const nameCollision = !!(mapped.workflowName && await workflowModel.findWorkflowByName(mapped.workflowName));

  // Unknown roles are reported once, in missingRoles, rather than once per reference.
  const validation = doc.validateDocument(mapped, ctx).filter((e) => !/^unknown role '/.test(e.message));

  return {
    valid: formatVersionSupported && !nameCollision && !missingRoles.length
      && !missingHandlers.length && validation.length === 0,
    nameCollision,
    missingRoles,
    missingHandlers,
    formatVersionSupported,
    entityName: mapped.entityName || null,
    errors: validation
  };
}

/**
 * POST /workflows/import — body { document, formatVersion?, roleMapping?,
 * entityName?, validateOnly?, changeReasonDetail? }. `entityName` overrides
 * the document's, which is how one state machine is reused on another entity.
 * Always lands as Draft: deploying in the target stays a separate act.
 */
const importWorkflow = run(async (options) => {
  const body = options.body || {};
  if (!body.document || typeof body.document !== 'object' || Array.isArray(body.document)) {
    throw errors.badRequest('document is required');
  }

  const mapped = prepareImportedDocument(body);
  const ctx = await validationContext();
  const report = await buildImportReport(mapped, body, ctx);

  // A dry run answers with the report and writes nothing.
  if (body.validateOnly === true) return report;

  if (!report.formatVersionSupported) {
    throw errors.badRequest(`Unsupported formatVersion ${body.formatVersion}; this environment reads up to ${FORMAT_VERSION}.`);
  }
  if (report.nameCollision) {
    throw errors.conflict({ code: 'WORKFLOW_NAME_TAKEN', workflowName: mapped.workflowName, report });
  }
  if (!report.valid) {
    throw errors.invalidDocument([
      ...report.errors,
      ...report.missingRoles.map((role) => ({ path: 'roles', message: `unknown role '${role}'` }))
    ]);
  }

  const auditInfo = audit(
    { ...options, changeReasonDetail: body.changeReasonDetail },
    { required: false, fallback: 'Workflow imported' });

  return seqInst.transaction(async (transaction) => {
    const id = await workflowModel.insertWorkflow({
      workflowName: mapped.workflowName,
      entityName: mapped.entityName,
      description: mapped.description,
      ...auditInfo
    }, { transaction });

    // Everything below the header is written as a diff against an empty document.
    const empty = {
      workflowId: id,
      workflowName: mapped.workflowName,
      entityName: mapped.entityName,
      description: mapped.description,
      statuses: [],
      transitions: [],
      worklists: []
    };
    await documentModel.applyPlan(id, empty, doc.planChanges(empty, mapped), auditInfo, transaction);

    return { msg: `Workflow imported as Draft with id ${id}`, id, workflowState: 'Draft', version: 1, report };
  });
});

module.exports = {
  getWorkflows,
  createWorkflow,
  getWorkflow,
  updateWorkflow,
  deleteWorkflow,
  deployWorkflow,
  activateWorkflow,
  deactivateWorkflow,
  retireWorkflow,
  getAssignments,
  addAssignment,
  removeAssignment,
  changeAssignmentAttribute,
  getAvailableFields,
  getCandidateStudies,
  getSampleRecords,
  getEntities,
  getStatusAttributes,
  createStatusAttribute,
  exportWorkflow,
  importWorkflow
};
