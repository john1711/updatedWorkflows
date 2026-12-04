/*
 * Generates api/v2/specs/workflows.json and worklists.json (OpenAPI 3.0.1).
 *
 *   node tools/generate_specs.js api/v2/specs      (npm run specs)
 *
 * The specs are what express-openapi-validator checks requests AND responses
 * against (icorev5 index.js: validateRequests + validateResponses), so they are
 * the wire contract. Shapes are written once here and inlined into every path
 * that uses them: icorev5 merges every spec file into one document, so a
 * per-file components/$ref would not survive the merge.
 *
 * Conventions:
 *  - Response objects list `required` keys, so a dropped field fails
 *    validation instead of reaching the client as `undefined`.
 *  - Request bodies are deliberately loose (types, few requirements): the
 *    services validate the whole document and report every problem in one
 *    INVALID_DOCUMENT, which is more useful than the validator's first miss.
 *  - Timestamps are left untyped: pg hands back Date objects, which are
 *    validated before serialisation.
 *  - No enums on nullable fields (AJV would also need null inside the enum).
 */
const fs = require('fs');
const path = require('path');

const dir = process.argv[2];
if (!dir) throw new Error('usage: node tools/generate_specs.js <out dir>');

/* ------------------------------------------------------------------ */
/* schema helpers                                                     */
/* ------------------------------------------------------------------ */

const str = { type: 'string' };
const nstr = { type: 'string', nullable: true };
const int = { type: 'integer' };
const nint = { type: 'integer', nullable: true };
const bool = { type: 'boolean' };
const timestamp = { description: 'Timestamp (ISO 8601 on the wire)' };
const anyValue = { description: 'Cell value: string, number, boolean or null' };
const en = (values) => ({ type: 'string', enum: values });
const arr = (items, extra = {}) => ({ type: 'array', items, ...extra });
/** Object whose every listed property is required (responses). */
const obj = (properties, { optional = [], description } = {}) => ({
  type: 'object',
  ...(description ? { description } : {}),
  properties,
  required: Object.keys(properties).filter((k) => !optional.includes(k))
});
/** Object with no required properties (request bodies). */
const loose = (properties, required = []) => ({ type: 'object', properties, ...(required.length ? { required } : {}) });
const map = (values) => ({ type: 'object', additionalProperties: values });

const WORKFLOW_STATES = ['Draft', 'Active', 'Inactive', 'Retired'];
const FIELD_SOURCES = ['ENTITY_COLUMN', 'ENTITY_ATTRIBUTE'];
const WORKLIST_TYPES = ['SYSTEM', 'CUSTOM'];
const DATA_TYPES = ['text', 'int', 'date', 'timestamp'];

/* ------------------------------------------------------------------ */
/* shared shapes                                                      */
/* ------------------------------------------------------------------ */

const msgOnly = obj({ msg: str });
const docError = obj({ path: str, message: str });
/** The queue's status column: the assignment's attribute, labelled for its study. */
const statusColumn = obj({ attributeName: str, displayName: str });

const docStatus = obj({ name: str, stage: nstr, sequenceOrder: int, isInitial: bool, isFinal: bool });
const docTransition = obj({ name: str, fromStatus: nstr, toStatus: str, requiresApproval: bool, roles: arr(str) });
const docField = obj({
  fieldSource: en(FIELD_SOURCES), fieldName: str, displayName: nstr, displayOrder: int,
  isVisible: bool, isFilter: bool, isSortable: bool, filterType: nstr
});
const docFilter = obj({ role: nstr, fieldSource: en(FIELD_SOURCES), fieldName: str, operator: str, valueSource: nstr });
const docWorklist = obj({
  name: str, worklistType: en(WORKLIST_TYPES), handlerName: nstr, isActive: bool,
  statusAttributeName: { ...nstr, description: 'The one status attribute the worklist works with: it covers the studies assigned with it. null = every study' },
  statuses: arr(str), roles: arr(str), fields: arr(docField), filters: arr(docFilter)
});
const portableDocument = obj({
  workflowName: str, entityName: str, description: nstr,
  statuses: arr(docStatus), transitions: arr(docTransition), worklists: arr(docWorklist)
});
/*
 * `statuses` counts stored status rows and is what the removal refusals read.
 * `autoEntered` counts records shown at the initial status with no row written
 * — in the queues, never a guard. `worklists` is the sum the queue shows.
 */
const inUseCounts = obj({
  statuses: map(int), autoEntered: map(int), transitions: map(int), worklists: map(int),
  byAssignment: arr(obj({ assignmentId: int, studyId: int, statusId: int, count: int }))
});
const workflowDocument = obj({
  workflowId: int, workflowName: str, entityName: str, description: nstr, workflowState: en(WORKFLOW_STATES), version: int,
  dateCreated: timestamp, createdBy: nstr, dateModified: timestamp, modifiedBy: nstr,
  statuses: arr(docStatus), transitions: arr(docTransition), worklists: arr(docWorklist), inUseCounts
}, { optional: ['dateCreated', 'createdBy', 'dateModified', 'modifiedBy'] });

/** Inbound document: types only; the service validates the graph. */
const documentInput = loose({
  workflowName: str,
  entityName: str,
  description: nstr,
  statuses: arr(loose({ name: str, newName: str, stage: nstr, sequenceOrder: int, isInitial: bool, isFinal: bool })),
  transitions: arr(loose({ name: str, newName: str, fromStatus: nstr, toStatus: str, requiresApproval: bool, roles: arr(str) })),
  worklists: arr(loose({
    name: str, newName: str, worklistType: str, handlerName: nstr, isActive: bool, statuses: arr(str), roles: arr(str),
    // Optional: a worklist sent without it keeps its stored one.
    statusAttributeName: nstr,
    fields: arr(loose({ fieldSource: str, fieldName: str, displayName: nstr, displayOrder: int, isVisible: bool, isFilter: bool, isSortable: bool, filterType: nstr })),
    filters: arr(loose({ role: nstr, fieldSource: str, fieldName: str, operator: str, valueSource: nstr }))
  }))
});

const importReport = obj({
  valid: bool, nameCollision: bool, missingRoles: arr(str), missingHandlers: arr(str),
  formatVersionSupported: bool, entityName: nstr, errors: arr(docError)
});

const column = obj({
  fieldName: str, fieldSource: str, displayName: str, displayOrder: int,
  isVisible: bool, isFilter: bool, isSortable: bool, filterType: nstr, isAvailable: bool
});
const statusRef = obj({ id: int, name: nstr });
const availableTransition = obj({ transitionId: int, transitionName: str, toStatusId: int, toStatus: str, requiresApproval: bool });
const roleTransition = obj({ transitionId: int, transitionName: str, fromStatus: nstr, toStatus: str, requiresApproval: bool });
const values = map(anyValue);

/* ------------------------------------------------------------------ */
/* path helpers                                                       */
/* ------------------------------------------------------------------ */

const errorBody = {
  type: 'object',
  properties: {
    code: { type: 'string', example: 'INDX011' },
    description: { description: 'Message string, or { msg, data } for structured errors (data.code names the blocker)' },
    locked: bool
  }
};
const ERRORS = {
  400: 'Bad Request: invalid values; INVALID_DOCUMENT lists every problem in description.data.errors',
  401: 'Authentication Error',
  403: 'Permission Denied',
  404: 'Resource Not Found',
  409: 'Conflict: description.data.code names the blocker',
  500: 'Internal Server Error',
  501: 'Unsupported Operation'
};
const json = (schema) => ({ 'application/json': { schema } });
const responses = (ok, codes) => ({
  200: { description: 'Operation completed successfully', content: json(ok) },
  ...Object.fromEntries(codes.map((c) => [c, { description: ERRORS[c], content: json(errorBody) }]))
});
const pathParam = (name, description) => ({ in: 'path', name, required: true, description, schema: { type: 'integer', minimum: 1 } });
const query = (name, schema, description, required = false) => ({ in: 'query', name, required, ...(description ? { description } : {}), schema });
const body = (schema, required = true) => ({ required, content: json(schema) });
const reasonBody = loose({ changeReasonDetail: { type: 'string', description: 'Required; carried into every aud_* row' } });
const op = (tag, operationId, summary, description, spec, ok, codes) => ({
  operationId, summary, description, tags: [tag], ...spec, responses: responses(ok, codes)
});

const workflowId = pathParam('workflowId', 'Workflow id');
const worklistId = pathParam('worklistId', 'Worklist id');
const recordId = pathParam('recordId', 'Record id (primary key of the workflow\'s entity)');
const studyIdQuery = (required = false, description = 'Study whose attributes resolve availability') =>
  query('studyId', { type: 'integer', minimum: 1 }, description, required);
const paging = [query('page', { type: 'integer', minimum: 1 }), query('count', { type: 'integer', minimum: 1 })];
/** One status-attribute candidate, as both forms of GET /status-attributes answer it. */
const statusCandidate = obj({ attributeName: str, displayName: nstr, claimedBy: nint, claimedByName: nstr, usage: en(['STATUS', 'UNUSED', 'DATA']) });
const filtersParam = {
  in: 'query', name: 'filters', style: 'deepObject', explode: true, required: false,
  description: 'filters[<fieldName>]=value for isFilter fields; the reserved key `status` takes comma-separated status names',
  schema: { type: 'object', additionalProperties: true }
};
const sortParams = [
  query('sortBy', str, 'A visible, sortable column fieldName, or the reserved recordId / status'),
  query('sortOrder', en(['asc', 'desc']))
];

function document(title, description, paths) {
  return {
    openapi: '3.0.1',
    info: { description, version: 'v2', title, contact: { name: 'Indx Support', email: 'support@indxtechnology.com' } },
    servers: [{ url: 'https://localhost/api/v2', description: 'iCore API server' }],
    components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } } },
    security: [{ bearerAuth: [] }],
    paths
  };
}

/* ------------------------------------------------------------------ */
/* /workflows (admin family)                                          */
/* ------------------------------------------------------------------ */

const W = 'Workflow';
const workflowSummary = obj({
  workflowId: int, workflowName: str, entityName: str, description: nstr, workflowState: en(WORKFLOW_STATES), version: int,
  statusCount: int, transitionCount: int, worklistCount: int,
  assignments: arr(obj({ studyId: int, studyName: nstr })),
  dateCreated: timestamp, createdBy: nstr, dateModified: timestamp, modifiedBy: nstr
}, { optional: ['dateCreated', 'dateModified'] });
const dateQuery = (name) => query(name, { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}' }, 'Calendar day (YYYY-MM-DD); bounds are inclusive');

const workflowPaths = {
  '/workflows': {
    get: op(W, 'listWorkflows', 'Studio index', 'Every live workflow with child counts and assigned studies.', {
      parameters: [
        query('searchTerm', str, 'Matches name, description or entity'),
        query('workflowState', en(WORKFLOW_STATES)),
        ...paging,
        query('sortBy', en(['workflowName', 'workflowState', 'dateCreated', 'dateModified'])),
        query('sortOrder', en(['asc', 'desc'])),
        dateQuery('dateCreatedFrom'), dateQuery('dateCreatedTo'), dateQuery('dateModifiedFrom'), dateQuery('dateModifiedTo')
      ]
    }, obj({ data: arr(workflowSummary), totalCount: int }), [400, 401, 403, 500]),
    post: op(W, 'createWorkflow', 'Create a Draft workflow',
      '`entityName` is chosen once here: it anchors every worklist of the workflow and locks once a study is assigned. **409** `WORKFLOW_NAME_TAKEN`.', {
        requestBody: body(loose({ workflowName: str, entityName: str, description: nstr, changeReasonDetail: str }, ['workflowName', 'entityName']))
      }, obj({ msg: str, id: int, version: int }), [400, 401, 403, 409, 500])
  },
  '/workflows/entities': {
    get: op(W, 'listEntities', 'Entities a workflow can govern',
      'The registry `workflow.entity_name` is validated against, with the whitelisted ENTITY_COLUMN names of each. `isAvailable` is false where this database carries no record table for the entity: a workflow on it can be authored, but no study can be assigned.',
      {}, obj({
        data: arr(obj({ entityName: str, recordTable: str, isAvailable: bool, columns: arr(str) }))
      }), [401, 403, 500])
  },
  '/workflows/import': {
    post: op(W, 'importWorkflow', 'Create a Draft from a portable document',
      'Always lands as Draft. `entityName` overrides the document\'s (one state machine reused on another entity); `roleMapping` renames roles; `validateOnly: true` writes nothing and returns the resolution report. **409** `WORKFLOW_NAME_TAKEN`; **400** `INVALID_DOCUMENT`.', {
        requestBody: body(loose({
          formatVersion: int, document: { type: 'object' }, roleMapping: map(str), entityName: str, validateOnly: bool, changeReasonDetail: str
        }, ['document']))
      }, {
        anyOf: [importReport, obj({ msg: str, id: int, workflowState: en(WORKFLOW_STATES), version: int, report: importReport })]
      }, [400, 401, 403, 409, 500])
  },
  '/workflows/{workflowId}': {
    get: op(W, 'getWorkflowDocument', 'The workflow document',
      'Statuses, transitions (with roles), worklists (with statuses, roles, fields, filters) by name, plus `version` and `inUseCounts` — records held per status and worklist, so the studio can disable a delete upfront.', {
        parameters: [workflowId]
      }, workflowDocument, [400, 401, 403, 404, 500]),
    put: op(W, 'saveWorkflowDocument', 'Replace the workflow document',
      'Replace-set save in one transaction. Everything is referenced by name; `newName` renames in place and other references use the new name. Rows missing from the body are deleted. **409** `VERSION_CONFLICT` on a stale `version`; **409** `STATUS_IN_USE` / `WORKLIST_IN_USE` when a removal would strand records; **409** `INVALID_STATE` when `entityName` changes after a study is assigned; **409** `ATTRIBUTES_MISSING` when a worklist reads an attribute (as a field or in a row filter) that a study it covers does not define, with `missingAttributes` naming the studies for each; **409** `STATUS_ATTRIBUTE_MISMATCH` when a worklist reads a status attribute other than its own `statusAttributeName` (or, naming none, one not every assigned study uses), with `mismatches` naming them; **409** `STATUS_ATTRIBUTE_NOT_ASSIGNED` when a new worklist, or one whose `statusAttributeName` changes, names a status attribute no assigned study uses (studies are assigned first), with `worklists` and `assignedStatusAttributes`; **409** `WORKLIST_TYPE_IMMUTABLE` when a stored worklist changes `worklistType`, with `worklists` naming each and its stored type — a worklist keeps the type it was created with; **409** `WORKFLOW_RETIRED`; a worklist sent without `statusAttributeName` keeps its stored one; **400** `INVALID_DOCUMENT` lists every validation error.', {
        parameters: [workflowId],
        requestBody: body({ ...documentInput, properties: { version: int, changeReasonDetail: str, ...documentInput.properties } })
      }, obj({ msg: str, version: int, changed: bool }), [400, 401, 403, 404, 409, 500]),
    delete: op(W, 'deleteWorkflow', 'Soft-delete a workflow', '**409** `WORKFLOW_IN_USE` while any record holds one of its statuses.', {
      parameters: [workflowId], requestBody: body(reasonBody, false)
    }, msgOnly, [400, 401, 403, 404, 409, 500])
  },
  '/workflows/{workflowId}/deploy': {
    post: op(W, 'deployWorkflow', 'Draft -> Active',
      'Validates the whole graph and requires an assignment, and a status and a role on every worklist (**400** `INVALID_DOCUMENT`). Writes no records: they enter through an entry transition. **409** `INVALID_STATE` unless Draft. The path keeps its original name; the state it writes was renamed from Deployed to Active.', {
        parameters: [workflowId], requestBody: body(reasonBody)
      }, obj({ msg: str, workflowState: en(WORKFLOW_STATES) }), [400, 401, 403, 404, 409, 500])
  },
  '/workflows/{workflowId}/deactivate': {
    post: op(W, 'deactivateWorkflow', 'Active -> Inactive (pause)',
      'Pauses the workflow. Every queue of it stops being runnable at once: the worklists drop out of `GET /worklists`, opening one returns **409** `WORKFLOW_INACTIVE`, auto-entry stops and no transition can be executed — on records in flight or not. No record is written, so resuming restores the same queues with the same contents. The definition stays editable while paused. **409** `INVALID_STATE` unless Active.', {
        parameters: [workflowId], requestBody: body(reasonBody)
      }, obj({ msg: str, workflowState: en(WORKFLOW_STATES) }), [400, 401, 403, 404, 409, 500])
  },
  '/workflows/{workflowId}/activate': {
    post: op(W, 'activateWorkflow', 'Inactive -> Active (resume)',
      'Resumes a paused workflow and reopens its queues. Re-validated exactly like a deploy, because the document stayed editable while it was paused (**400** `INVALID_DOCUMENT`). **409** `INVALID_STATE` unless Inactive.', {
        parameters: [workflowId], requestBody: body(reasonBody)
      }, obj({ msg: str, workflowState: en(WORKFLOW_STATES) }), [400, 401, 403, 404, 409, 500])
  },
  '/workflows/{workflowId}/retire': {
    post: op(W, 'retireWorkflow', 'Active | Inactive -> Retired', 'No new assignments or entries; records in flight keep moving. A paused workflow can be retired without being resumed first. **409** `INVALID_STATE` unless Active or Inactive.', {
      parameters: [workflowId], requestBody: body(reasonBody)
    }, obj({ msg: str, workflowState: en(WORKFLOW_STATES) }), [400, 401, 403, 404, 409, 500])
  },
  '/workflows/{workflowId}/assignments': {
    get: op(W, 'listAssignments', 'Study bindings',
      '`recordCount` is how many records hold a stored status of this workflow; above 0 it locks the assignment. `autoEnteredCount` is how many more are in its queues at the initial status without a row yet (0 unless the workflow is Active with an initial status) — shown, never a guard, since they hold no value to release.', {
        parameters: [workflowId]
      }, obj({
        data: arr(obj({
          assignmentId: int, studyId: int, studyIdentifier: nstr, studyName: nstr, statusAttributeName: str,
          recordCount: int, autoEnteredCount: int, dateCreated: timestamp, createdBy: nstr
        }, { optional: ['dateCreated'] }))
      }), [400, 401, 403, 404, 500]),
    post: op(W, 'addAssignment', 'Bind a study',
      'The entity is the workflow\'s. `statusAttributeName` must exist in `study_attribute (studyId, workflow.entity_name)` (**400**). **409** `ASSIGNMENT_CONFLICT` when the study is already assigned or another workflow tracks status in that attribute on the same records — on the same entity, or one stored in the same tables (`storage` and `pipeline` are both storage_object rows); **409** `WORKFLOW_RETIRED`. **409** `ATTRIBUTE_HOLDS_DATA` when records already hold values in the attribute that no workflow wrote — ungoverned, or legacy values under an attribute a workflow already claims (taking it would lock them in every study); `valueCount` and `examples` say what is there, `trackedBy` which workflows claim it. **409** `ATTRIBUTES_MISSING` when the study does not define, on the workflow\'s entity, every attribute the worklists covering it read as a field or in a row filter; `missingAttributes` lists each with the worklists that read it. **409** `STATUS_ATTRIBUTE_MISMATCH` when a worklist naming no status attribute reads one the study does not use. The study joins every worklist whose `statusAttributeName` is the study\'s, and every one naming none. `unresolvedFields` is therefore always empty on success; `worklists` names every worklist that now covers the study (empty: its records are in no queue yet).', {
        parameters: [workflowId],
        requestBody: body(loose({ studyId: int, statusAttributeName: str, changeReasonDetail: str }, ['studyId', 'statusAttributeName']))
      }, obj({ msg: str, id: int, unresolvedFields: arr(obj({ worklistName: str, fieldName: str })), worklists: arr(str) }), [400, 401, 403, 404, 409, 500])
  },
  '/workflows/{workflowId}/assignments/{assignmentId}': {
    patch: op(W, 'changeAssignmentAttribute', 'Rebind a study to another status attribute',
      'Allowed only while no record holds a status under the assignment: **409** `ASSIGNMENT_IN_USE` (with `count`) once one does — remove it with `releaseRecords` and assign again instead. Updated in place, so the assignment keeps its id. The new attribute passes every check `addAssignment` makes: **400** when the study does not define it or it is the current one; **409** `ASSIGNMENT_CONFLICT`, `ATTRIBUTE_HOLDS_DATA`, `ATTRIBUTES_MISSING`, `STATUS_ATTRIBUTE_MISMATCH`, `WORKFLOW_RETIRED`. `worklists` names every worklist that now covers the study.', {
        parameters: [workflowId, pathParam('assignmentId', 'Assignment id')],
        requestBody: body(loose({ statusAttributeName: str, changeReasonDetail: str }, ['statusAttributeName']))
      }, obj({
        msg: str, assignmentId: int, statusAttributeName: str, previousStatusAttributeName: str, worklists: arr(str)
      }), [400, 401, 403, 404, 409, 500]),
    delete: op(W, 'removeAssignment', 'Unbind a study',
      '**409** `ASSIGNMENT_IN_USE` while any record holds a status under it, unless `releaseRecords` is true: that takes those records back out of the workflow (their status rows are soft-deleted, the audit table keeps the old values, and they become entry candidates again) and answers with how many were released. `statusAttributeName` is immutable once records carry values: rebind with `changeAssignmentAttribute` before then, or by releasing, deleting and recreating after.', {
        parameters: [workflowId, pathParam('assignmentId', 'Assignment id')],
        requestBody: body(loose({
          changeReasonDetail: { type: 'string', description: 'Required; carried into every aud_* row' },
          releaseRecords: { type: 'boolean', description: 'Take the study\'s records out of the workflow so the assignment can be unbound' }
        }), false)
      }, obj({ msg: str, released: int }), [400, 401, 403, 404, 409, 500])
  },
  '/workflows/{workflowId}/available-fields': {
    get: op(W, 'listAvailableFields', 'Field picker universe',
      'Whitelisted ENTITY_COLUMN names of the workflow\'s entity, plus every distinct ENTITY_ATTRIBUTE name any study declares on the entity in study_attribute, each with how many of the assigned studies (or just `studyId`, or the assigned ones among `studyIds`) define it and which (`studyIds`). With no assignment yet, both counts are 0.', {
        parameters: [workflowId, studyIdQuery(false, 'Count availability for this study only'),
          query('studyIds', str, 'Comma-separated study ids: count availability over the assigned studies among them (a worklist limited to selected studies)')]
      }, obj({
        entityName: str,
        totalStudies: int,
        data: arr(obj({
          fieldSource: en(FIELD_SOURCES), fieldName: str, displayName: nstr, dataType: nstr,
          availableInStudies: int, totalStudies: int, studyIds: arr(int), isStatusAttribute: bool
        }))
      }), [400, 401, 403, 404, 500])
  },
  '/workflows/{workflowId}/candidate-studies': {
    get: op(W, 'listCandidateStudies', 'Studies this workflow can be assigned to',
      'Studies the workflow entity reaches: records of it resolve to the study through the entity join graph, or the study declares attributes on the entity. `attributeCount` is how many attributes the study declares on the entity — how configured it is for the workflow, which is what the picker shows; `recordCount` is how many records of the entity the study holds. `assignedStatusAttributeName` is set when this workflow already runs there. `includeAll=true` lists every study instead, for a study configured ahead of its records; `reachesEntity` then tells the two apart (always true without it).', {
        parameters: [
          workflowId,
          query('searchTerm', str),
          query('includeAll', bool, 'List every study, not only the ones the entity reaches'),
          ...paging
        ]
      }, obj({
        entityName: str,
        includeAll: bool,
        totalCount: int,
        data: arr(obj({
          studyId: int, studyIdentifier: nstr, studyName: nstr, recordCount: int,
          attributeCount: int, reachesEntity: bool, assignedStatusAttributeName: nstr
        }))
      }), [400, 401, 403, 404, 500])
  },
  '/workflows/{workflowId}/sample-records': {
    get: op(W, 'listSampleRecords', 'Queue preview rows',
      'The first five records of the workflow\'s entity in `studyId` (lowest id first), with the values of the named fields. The fields come from the request so a draft can be previewed before it is saved; an unknown `columns` name is **400**. Study scope only — statuses and row filters are not applied. `statusName` is set where the record holds a status of this workflow under the study\'s assignment.', {
        parameters: [
          workflowId,
          studyIdQuery(true, 'Study to draw the records from'),
          query('columns', str, 'Comma-separated ENTITY_COLUMN names'),
          query('attributes', str, 'Comma-separated ENTITY_ATTRIBUTE names')
        ]
      }, obj({
        studyId: int,
        statusAttributeName: nstr,
        data: arr(obj({ recordId: int, statusName: nstr, columns: values, attributes: values }))
      }), [400, 401, 403, 404, 500])
  },
  '/workflows/{workflowId}/status-attributes': {
    get: op(W, 'listStatusAttributes', 'Status-attribute candidates',
      'Attributes the study declares on the workflow\'s entity, each with the workflow (on the same entity) that already tracks status in it, and its `usage` across every study: `STATUS` (a workflow already tracks status in it and every value is one of its status ids), `UNUSED` (no record holds a value) or `DATA` (records hold values no workflow wrote — ungoverned, or legacy values under a claimed attribute; refused as a status attribute).', {
        parameters: [
          workflowId,
          studyIdQuery(false, 'Study to list candidates for. One of `studyId` or `studyIds` is required.'),
          {
            in: 'query',
            name: 'studyIds',
            required: false,
            style: 'form',
            explode: false,
            description: 'Study ids (max 500), comma separated. Answers every study in one request — what the assignment dialog needs when planning across a selection. Switches `data` from a list to an object keyed by study id; a study that declares nothing still gets a key, with an empty list.',
            schema: { type: 'array', minItems: 1, maxItems: 500, items: { type: 'integer', minimum: 1 } }
          }
        ]
      }, {
        oneOf: [
          { ...obj({ data: arr(statusCandidate) }), description: 'Single-study form (`studyId`).' },
          {
            type: 'object',
            description: 'Batch form (`studyIds`): `data` is keyed by study id.',
            required: ['data'],
            properties: { data: { type: 'object', description: 'Study id -> its candidate status attributes.', additionalProperties: arr(statusCandidate) } }
          }
        ]
      }, [400, 401, 403, 404, 500]),
    post: op(W, 'createStatusAttribute', 'Define an attribute on (study, workflow entity)',
      'Writes `attribute_master` (when the name is new) and `study_attribute`, so the attribute can be assigned. Re-declaring relabels it (`created: false`). **409** `ATTRIBUTE_TYPE_MISMATCH` when the name is catalogued under another type; **409** `ATTRIBUTE_HOLDS_DATA` when records already hold values in it that no workflow wrote (`trackedBy` lists the workflows when it is claimed over such values).', {
        parameters: [workflowId],
        requestBody: body(loose({
          studyId: int, attributeName: str, displayName: str, dataType: en(DATA_TYPES), description: str,
          displayOrder: int, changeReasonDetail: str
        }, ['studyId', 'attributeName', 'displayName']))
      }, obj({ msg: str, id: int, created: bool, studyId: int, entityName: str, attributeName: str, displayName: str, dataType: str }),
      [400, 401, 403, 404, 409, 500])
  },
  '/workflows/{workflowId}/export': {
    get: op(W, 'exportWorkflow', 'Portable document', 'Name-keyed, without surrogate ids, version or assignments, so it imports into another environment.', {
      parameters: [workflowId]
    }, obj({ formatVersion: int, sourceEnvironment: nstr, exportedAt: str, exportedBy: str, document: portableDocument }), [400, 401, 403, 404, 500])
  }
};

/* ------------------------------------------------------------------ */
/* /worklists (end-user family)                                       */
/* ------------------------------------------------------------------ */

const L = 'Worklist';
const worklistPaths = {
  '/worklists': {
    get: op(L, 'listMyWorklists', 'My queues',
      'Active worklists of Active or Retired workflows the caller\'s role may open, with live counts per study (a paused workflow is excluded). Counts honour the caller\'s row filters.', {},
      obj({
        data: arr(obj({
          worklistId: int, worklistName: str, entityName: str, worklistType: en(WORKLIST_TYPES), worklistStatusAttribute: nstr,
          workflowId: int, workflowName: str, workflowState: str, statuses: arr(str),
          studies: arr(obj({ studyId: int, studyName: nstr, count: int })), totalCount: int
        }))
      }), [401, 403, 500])
  },
  '/worklists/{worklistId}': {
    get: op(L, 'getWorklist', 'Queue metadata and resolved columns',
      'Columns are resolved for one study: an attribute the study does not define is `isAvailable: false`. Omitting `studyId` on a multi-study worklist returns `requiresStudySelection: true` and `columns: null`. `narrowedBy` names the server-applied row filters in force for the caller.', {
        parameters: [worklistId, studyIdQuery()]
      }, obj({
        worklistId: int, worklistName: str, entityName: str, worklistType: en(WORKLIST_TYPES), handlerName: nstr, isActive: bool,
        worklistStatusAttribute: nstr,
        workflowId: int, workflowName: str, workflowState: str,
        statuses: arr(obj({ id: int, name: str })),
        studies: arr(obj({ studyId: int, studyName: nstr, studyIdentifier: nstr })),
        narrowedBy: arr(str),
        transitions: arr(roleTransition),
        studyId: nint,
        requiresStudySelection: bool,
        statusAttributeName: str,
        statusColumn,
        columns: { ...arr(column), nullable: true }
      }, { optional: ['statusAttributeName', 'statusColumn'] }), [400, 401, 403, 404, 409, 500, 501])
  },
  '/worklists/{worklistId}/records': {
    get: op(L, 'listWorklistRecords', 'One page of the queue',
      'Access via worklist_role, scope via workflow_assignment, queue via worklist_status, narrowing via worklist_filter. Values are returned for visible columns. One row per record id: where the entity table does not enforce its pk (icorev5 `accession`), several physical rows can carry the same id and `duplicateRows` reports how many — present only when above 1. **400** on filters for unknown, non-filterable or unavailable fields (never silent zero rows).', {
        parameters: [worklistId, studyIdQuery(), filtersParam, ...paging, ...sortParams]
      }, obj({
        studyId: int, statusColumn, columns: arr(column),
        data: arr(obj({ recordId: int, status: statusRef, values, duplicateRows: int }, { optional: ['duplicateRows'] })),
        totalCount: int, page: int, count: int
      }), [400, 401, 403, 404, 409, 500, 501])
  },
  '/worklists/{worklistId}/entry-candidates': {
    get: op(L, 'listEntryCandidates', 'Records not yet in the workflow',
      'Records in scope with no status row under the assignment\'s status attribute — what an entry transition can take. Same filter/sort grammar as /records minus `status` (**400**).', {
        parameters: [worklistId, studyIdQuery(), filtersParam, ...paging, ...sortParams]
      }, obj({
        studyId: int, statusAttributeName: str, statusColumn, entryTransitions: arr(availableTransition),
        columns: arr(column), data: arr(obj({ recordId: int, values })), totalCount: int, page: int, count: int
      }), [400, 401, 403, 404, 409, 500, 501])
  },
  '/worklists/{worklistId}/records/{recordId}': {
    get: op(L, 'getWorklistRecord', 'One record and the caller\'s transitions',
      'Current status plus the transitions available to the caller (from-status match ∩ transition_role). **404** when the record is outside the caller\'s legal set.', {
        parameters: [worklistId, recordId, studyIdQuery()]
      }, obj({
        recordId: int, studyId: int, entityName: str, status: statusRef, statusColumn, columns: arr(column), values,
        availableTransitions: arr(availableTransition)
      }), [400, 401, 403, 404, 409, 500])
  },
  '/worklists/{worklistId}/records/{recordId}/history': {
    get: op(L, 'getWorklistRecordHistory', 'Status trail', 'From aud_<entity>_attribute_value: who moved the record, when and why.', {
      parameters: [worklistId, recordId, studyIdQuery()]
    }, obj({
      recordId: int, studyId: int, statusAttributeName: str,
      data: arr(obj({ dateChanged: timestamp, changedBy: nstr, action: str, fromStatus: nstr, toStatus: nstr, changeReasonDetail: nstr }))
    }), [400, 401, 403, 404, 409, 500])
  },
  '/worklists/{worklistId}/transitions': {
    post: op(L, 'executeTransition', 'Run a transition on one or many records',
      'One code path for single and bulk (up to 500). The request succeeds even when records fail: inspect `results` (NOT_IN_SCOPE, STATUS_MISMATCH, ALREADY_IN_WORKFLOW, NOT_IN_QUEUE, ...). **409** `CONFIRMATION_REQUIRED` when the transition requires approval and `confirm` is not true; **409** `WORKFLOW_RETIRED` for an entry into a retired workflow; **403** when the role may not run it.', {
        parameters: [worklistId],
        requestBody: body(loose({
          recordIds: arr({ type: 'integer', minimum: 1 }, { minItems: 1 }), transitionId: int, changeReasonDetail: str, comment: str, confirm: bool
        }, ['recordIds', 'transitionId']))
      }, obj({
        transitionId: int, transitionName: str, toStatus: str, succeeded: int, failed: int,
        results: arr(obj({
          recordId: int, ok: bool, studyId: int, fromStatus: nstr, toStatus: str, code: str, httpStatus: int, currentStatus: nstr
        }, { optional: ['studyId', 'fromStatus', 'toStatus', 'code', 'httpStatus', 'currentStatus'] }))
      }), [400, 401, 403, 404, 409, 500])
  }
};

/* ------------------------------------------------------------------ */
/* output                                                             */
/* ------------------------------------------------------------------ */

const out = [
  ['workflows.json', document('Workflows API', 'Admin family: workflow authoring (one name-keyed document), assignments, lifecycle, pickers and portability', workflowPaths)],
  ['worklists.json', document('Worklists API', 'End-user family: queues, records, transitions and status history', worklistPaths)]
];
fs.mkdirSync(dir, { recursive: true });
for (const [file, spec] of out) {
  fs.writeFileSync(path.join(dir, file), `${JSON.stringify(spec, null, 2)}\n`);
}
console.log('written to', dir);
