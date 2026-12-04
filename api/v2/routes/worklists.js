const express = require('express');
const worklists = require('../services/workflow/worklists');
const error = require('../../../utils/error');

const router = express.Router();

/*
 * /api/v2/worklists — end-user family (queues). api_acl decides whether a
 * role may call this API at all; worklist_role decides which queues it sees.
 * The only mutation a worklist owns is a workflow transition.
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

/** "My queues": worklists the caller's role may open, with live counts. */
router.get('/', (req, res) => {
  worklists.getMyWorklists({ reqUser: user(res) }, reply(res));
});

/** Queue metadata and resolved columns for one study. */
router.get('/:worklistId', (req, res) => {
  worklists.getWorklist({
    reqUser: user(res),
    worklistId: req.params.worklistId,
    studyId: req.query.studyId
  }, reply(res));
});

/** One page of the queue. Filters: ?filters[<fieldName>]=value, ?filters[status]=Name1,Name2 */
router.get('/:worklistId/records', (req, res) => {
  worklists.getRecords({
    reqUser: user(res),
    worklistId: req.params.worklistId,
    studyId: req.query.studyId,
    filters: req.query.filters,
    page: req.query.page || 1,
    count: req.query.count || 50,
    sortBy: req.query.sortBy,
    sortOrder: req.query.sortOrder || 'asc'
  }, reply(res));
});

/**
 * Records in scope that have not entered the workflow, i.e. what an entry
 * transition can be run on. Same filter/sort grammar as /records, minus status.
 */
router.get('/:worklistId/entry-candidates', (req, res) => {
  worklists.getEntryCandidates({
    reqUser: user(res),
    worklistId: req.params.worklistId,
    studyId: req.query.studyId,
    filters: req.query.filters,
    page: req.query.page || 1,
    count: req.query.count || 50,
    sortBy: req.query.sortBy,
    sortOrder: req.query.sortOrder || 'asc'
  }, reply(res));
});

/** One record, its current status and the transitions available to the caller. */
router.get('/:worklistId/records/:recordId', (req, res) => {
  worklists.getRecord({
    reqUser: user(res),
    worklistId: req.params.worklistId,
    recordId: req.params.recordId,
    studyId: req.query.studyId
  }, reply(res));
});

/** Status trail from the attribute audit table. */
router.get('/:worklistId/records/:recordId/history', (req, res) => {
  worklists.getRecordHistory({
    reqUser: user(res),
    worklistId: req.params.worklistId,
    recordId: req.params.recordId,
    studyId: req.query.studyId
  }, reply(res));
});

/** Executes a transition on one or many records; returns one result per record. */
router.post('/:worklistId/transitions', (req, res) => {
  worklists.executeTransitions({
    reqUser: user(res),
    worklistId: req.params.worklistId,
    body: req.body
  }, reply(res));
});

module.exports = router;
