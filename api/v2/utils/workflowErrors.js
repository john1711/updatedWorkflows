const config = require('config');

/*
 * Error factories for the workflow module. Codes map to HTTP statuses in
 * utils/error.js: 001 -> 404, 004 -> 400, 007 -> 403, 008 -> 501, 011 -> 409.
 * A JSON description is returned to the client as { msg, data }, which is how
 * structured blockers (e.g. STATUS_IN_USE) reach the studio.
 */
const code = (suffix) => config.get('ERROR_CODE') + suffix;

function notFound(message) {
  return Error(`${code('001')}:: ${message}`);
}

function badRequest(message) {
  return Error(`${code('004')}:: ${message}`);
}

function forbidden(message) {
  return Error(`${code('007')}:: ${message}`);
}

function notImplemented(message) {
  return Error(`${code('008')}:: ${message}`);
}

function conflict(payload) {
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return Error(`${code('011')}:: ${body}`);
}

/** Validation failure carrying every problem found, not just the first. */
function invalidDocument(errors) {
  return Error(`${code('004')}:: ${JSON.stringify({ code: 'INVALID_DOCUMENT', errors })}`);
}

module.exports = { notFound, badRequest, forbidden, notImplemented, conflict, invalidDocument };
