/*
 * Registry of CUSTOM worklist handlers (design doc 6.5).
 *
 * worklist.handler_name stores a key of HANDLERS, never code. A handler
 * supplies rows the generated SYSTEM query cannot express; the engine still
 * computes the legal anchor ID set (access, study scope, queue statuses) and
 * intersects the handler's output with it, and owns all writes.
 *
 * Handler contract (to be implemented when the first requirement lands):
 *   {
 *     columns: [{ name, label, type: 'text'|'number'|'date', filterable, sortable }],
 *     mode: 'widen' | 'candidates',
 *     async fetch(ctx) -> widen: { rowsById: { [anchorId]: { ...columns } } }
 *                         candidates: { ids: [], rowsById: {}, totalCount }
 *   }
 * ctx: { worklistId, entityName, studyId, assignment, statusIds, roleId, userId,
 *        subdomain, filters, page, count, sortBy, sortOrder, anchorIds, db }
 *
 * The anchor is always the workflow's entity (workflow.entity_name): it is
 * what carries the status attribute, whatever the handler joins to.
 *
 * Deliberately empty: no handler ships until a concrete requirement names
 * itself (candidate: ICARE assay aggregation from fetchSubjectsDetails).
 */
const HANDLERS = {};

function handlerExists(name) {
  return Object.prototype.hasOwnProperty.call(HANDLERS, name);
}

function getHandler(name) {
  return handlerExists(name) ? HANDLERS[name] : null;
}

module.exports = { HANDLERS, handlerExists, getHandler };
