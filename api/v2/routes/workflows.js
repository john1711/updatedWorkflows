const express = require('express');
const workflows = require('../services/workflow/workflows');
const error = require('../../../utils/error');

const router = express.Router();

/*
 * /api/v2/workflows — admin family (workflow studio). Authoring is
 * document-shaped: GET/PUT /:workflowId carry statuses, transitions,
 * transition roles, worklists and their statuses/roles/fields/filters in one
 * body. Assignments, lifecycle (deploy/retire), the pickers and
 * import/export are separate resources. Literal paths are declared before
 * /:workflowId.
 *
 * Every workflow governs one entity (workflow.entity_name), chosen on create;
 * everything below the workflow inherits it, so no other request names one.
 */

function reply(res) {
  return async (err, data) => {
    if (err) {
      const errC = await error.getError(err);
      return res.status(errC.status).send(errC.msg);
    }
    return res.status(200).send(data);
  };
}

const user = (res) => res.locals.user;
const reason = (req) => (req.body ? req.body.changeReasonDetail : undefined);

/* ===================================================================== */
/* Collection + literal paths                                            */
/* ===================================================================== */

/** Studio index with counts and assigned studies. */
router.get('/', (req, res) => {
  workflows.getWorkflows({
    reqUser: user(res),
    searchTerm: req.query.searchTerm,
    workflowState: req.query.workflowState,
    dateCreatedFrom: req.query.dateCreatedFrom,
    dateCreatedTo: req.query.dateCreatedTo,
    dateModifiedFrom: req.query.dateModifiedFrom,
    dateModifiedTo: req.query.dateModifiedTo,
    page: req.query.page,
    count: req.query.count,
    sortBy: req.query.sortBy || 'dateCreated',
    sortOrder: req.query.sortOrder || 'desc'
  }, reply(res));
});

/** Creates a Draft workflow; `entityName` anchors every worklist of it. */
router.post('/', (req, res) => {
  workflows.createWorkflow({
    reqUser: user(res),
    workflowName: req.body.workflowName,
    entityName: req.body.entityName,
    description: req.body.description,
    changeReasonDetail: req.body.changeReasonDetail
  }, reply(res));
});

/**
 * Entities a workflow can govern. A literal path, so it is declared before
 * /:workflowId — otherwise "entities" would be read as a workflow id.
 */
router.get('/entities', (req, res) => {
  workflows.getEntities({ reqUser: user(res) }, reply(res));
});

/** Creates a Draft workflow from a portable document (validateOnly returns the resolution report). */
router.post('/import', (req, res) => {
  workflows.importWorkflow({ reqUser: user(res), body: req.body }, reply(res));
});

/* ===================================================================== */
/* Document                                                              */
/* ===================================================================== */

/** Full workflow document plus inUseCounts. */
router.get('/:workflowId', (req, res) => {
  workflows.getWorkflow({ reqUser: user(res), workflowId: req.params.workflowId }, reply(res));
});

/** Replaces the document in one transaction (optimistic lock on `version`). */
router.put('/:workflowId', (req, res) => {
  workflows.updateWorkflow({
    reqUser: user(res),
    workflowId: req.params.workflowId,
    document: req.body,
    changeReasonDetail: req.body.changeReasonDetail
  }, reply(res));
});

/** Soft-deletes the workflow; 409 while any record holds one of its statuses. */
router.delete('/:workflowId', (req, res) => {
  workflows.deleteWorkflow({ reqUser: user(res), workflowId: req.params.workflowId, changeReasonDetail: reason(req) }, reply(res));
});

/* ===================================================================== */
/* Lifecycle                                                             */
/* ===================================================================== */

/* Draft -> Active. The path keeps the name it shipped under; only the state it
 * writes was renamed (Deployed -> Active), so existing callers are unaffected. */
router.post('/:workflowId/deploy', (req, res) => {
  workflows.deployWorkflow({ reqUser: user(res), workflowId: req.params.workflowId, changeReasonDetail: reason(req) }, reply(res));
});

/* Active -> Inactive: pause. Closes every queue of the workflow. */
router.post('/:workflowId/deactivate', (req, res) => {
  workflows.deactivateWorkflow({ reqUser: user(res), workflowId: req.params.workflowId, changeReasonDetail: reason(req) }, reply(res));
});

/* Inactive -> Active: resume. Re-validated, since the document stayed editable. */
router.post('/:workflowId/activate', (req, res) => {
  workflows.activateWorkflow({ reqUser: user(res), workflowId: req.params.workflowId, changeReasonDetail: reason(req) }, reply(res));
});

router.post('/:workflowId/retire', (req, res) => {
  workflows.retireWorkflow({ reqUser: user(res), workflowId: req.params.workflowId, changeReasonDetail: reason(req) }, reply(res));
});

/* ===================================================================== */
/* Assignments                                                           */
/* ===================================================================== */

router.get('/:workflowId/assignments', (req, res) => {
  workflows.getAssignments({ reqUser: user(res), workflowId: req.params.workflowId }, reply(res));
});

/** Binds a study; the entity is the workflow's. */
router.post('/:workflowId/assignments', (req, res) => {
  workflows.addAssignment({
    reqUser: user(res),
    workflowId: req.params.workflowId,
    studyId: req.body.studyId,
    statusAttributeName: req.body.statusAttributeName,
    changeReasonDetail: req.body.changeReasonDetail
  }, reply(res));
});

/** Rebinds to another status attribute; 409 ASSIGNMENT_IN_USE once records hold a status. */
router.patch('/:workflowId/assignments/:assignmentId', (req, res) => {
  workflows.changeAssignmentAttribute({
    reqUser: user(res),
    workflowId: req.params.workflowId,
    assignmentId: req.params.assignmentId,
    statusAttributeName: req.body.statusAttributeName,
    changeReasonDetail: req.body.changeReasonDetail
  }, reply(res));
});

/** 409 while records hold a status under it; releaseRecords takes them out first. */
router.delete('/:workflowId/assignments/:assignmentId', (req, res) => {
  workflows.removeAssignment({
    reqUser: user(res),
    workflowId: req.params.workflowId,
    assignmentId: req.params.assignmentId,
    // Opt-in: takes the study's records out of the workflow so the assignment
    // can be unbound. Without it, records in flight refuse the removal.
    releaseRecords: req.body ? req.body.releaseRecords : undefined,
    changeReasonDetail: reason(req)
  }, reply(res));
});

/* ===================================================================== */
/* Pickers + portability                                                 */
/* ===================================================================== */

/** Field universe for the worklist field picker. */
router.get('/:workflowId/available-fields', (req, res) => {
  workflows.getAvailableFields({
    reqUser: user(res),
    workflowId: req.params.workflowId,
    studyId: req.query.studyId,
    // Comma-separated: count availability over these assigned studies only.
    studyIds: req.query.studyIds
  }, reply(res));
});

/** Studies the workflow's entity reaches — what the assignment picker offers. */
router.get('/:workflowId/candidate-studies', (req, res) => {
  workflows.getCandidateStudies({
    reqUser: user(res),
    workflowId: req.params.workflowId,
    searchTerm: req.query.searchTerm,
    // Opt-in: lists every study, not just the ones the entity reaches. Rows
    // keep `reachesEntity` either way, so nothing is silently blurred.
    includeAll: req.query.includeAll,
    page: req.query.page,
    count: req.query.count
  }, reply(res));
});

/** First few records of one study with the named fields' values — the studio's queue preview. */
router.get('/:workflowId/sample-records', (req, res) => {
  workflows.getSampleRecords({
    reqUser: user(res),
    workflowId: req.params.workflowId,
    studyId: req.query.studyId,
    columns: req.query.columns,
    attributes: req.query.attributes
  }, reply(res));
});

/** Candidate status attributes on the workflow's entity, flagged with the workflow that claims each. */
router.get('/:workflowId/status-attributes', (req, res) => {
  workflows.getStatusAttributes({
    reqUser: user(res),
    workflowId: req.params.workflowId,
    studyId: req.query.studyId,
    // Comma-separated: one answer keyed by study id, in one round trip.
    studyIds: req.query.studyIds
  }, reply(res));
});

/** Defines an attribute on (study, workflow entity) so it can be assigned; re-declaring relabels it. */
router.post('/:workflowId/status-attributes', (req, res) => {
  workflows.createStatusAttribute({
    reqUser: user(res),
    workflowId: req.params.workflowId,
    studyId: req.body.studyId,
    attributeName: req.body.attributeName,
    displayName: req.body.displayName,
    dataType: req.body.dataType,
    description: req.body.description,
    displayOrder: req.body.displayOrder,
    changeReasonDetail: req.body.changeReasonDetail
  }, reply(res));
});

/** Portable document for promotion across environments. */
router.get('/:workflowId/export', (req, res) => {
  workflows.exportWorkflow({ reqUser: user(res), workflowId: req.params.workflowId }, reply(res));
});

module.exports = router;
