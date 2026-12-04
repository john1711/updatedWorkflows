const path = require('path');
const { buildStudyFilterClause, isValidIdentifier } = require('../../utils/helperFunction');
const entityFields = require(path.resolve(__dirname, '../../../../config/entityFields.json'));
const errors = require('../../utils/workflowErrors');

/*
 * Entities a workflow can govern (Phase 1). Keys are the logical entity names
 * used by workflow.entity_name, study_attribute.entity and
 * config/entityFields.json. Each entry names the record table, its PK, and the
 * EAV table (and FK) where the workflow status attribute is stored.
 */
const ENTITIES = {
  case_sample: { table: 'case_sample', pk: 'case_sample_id', avTable: 'case_sample_attribute_value' },
  storage: { table: 'storage_object', pk: 'storage_object_id', avTable: 'storage_attribute_value' },
  pipeline: { table: 'storage_object', pk: 'storage_object_id', avTable: 'storage_attribute_value' },
  sample: { table: 'sample', pk: 'sample_id', avTable: 'sample_attribute_value' },
  accession: { table: 'accession', pk: 'accession_id', avTable: 'accession_attribute_value' },
  subject: { table: 'subject', pk: 'subject_id', avTable: 'subject_attribute_value' },
  clinical_event: { table: 'clinical_event', pk: 'clinical_event_id', avTable: 'clinical_attribute_value' },
  assay: { table: 'assay_result', pk: 'assay_result_id', avTable: 'assay_attribute_value' },
  spa: { table: 'study_phase_arm', pk: 'study_phase_arm_id', avTable: 'spa_attribute_value' },
  /*
   * The logical name is `user`; the records are `user_role` rows — a user's
   * membership of one study, which is the grain a workflow over people would
   * govern. `helperFunction.ENTITY_TABLE_ALIASES` already maps it that way, and
   * `user_role` carries its own `study_id` (DIRECT_STUDY_ID_TABLES), so study
   * scope needs no join.
   */
  user: { table: 'user_role', pk: 'user_role_id', avTable: 'user_role_attribute_value' }
};

/*
 * Every icore record table carries the standard bookkeeping columns, so they
 * are valid ENTITY_COLUMN fields on any entity. created_by in particular is
 * what an ownership predicate on the record itself reads (design doc 4: a Lab
 * Tech sees only the images they uploaded).
 */
const BOOKKEEPING_COLUMNS = ['created_by', 'date_created', 'modified_by', 'date_modified'];

function isSupportedEntity(entityName) {
  return Object.prototype.hasOwnProperty.call(ENTITIES, entityName);
}

/**
 * Whitelisted ENTITY_COLUMN names for an entity: config/entityFields.json plus
 * the bookkeeping columns. These are the only field identifiers ever
 * interpolated into SQL; attribute names are always bound.
 */
function entityColumns(entityName) {
  const conf = entityFields[entityName];
  const listed = conf && conf.entityTable ? conf.entityTable : [];
  return [...new Set([...listed, ...BOOKKEEPING_COLUMNS])].filter(isValidIdentifier);
}

/**
 * Resolves a logical entity name to its tables. Every identifier returned here
 * comes from the static maps above, never from the request, so callers may
 * interpolate them into SQL.
 */
function resolveEntity(entityName) {
  if (!isSupportedEntity(entityName)) {
    throw errors.badRequest(`Entity '${entityName}' is not supported by workflows. Supported: ${Object.keys(ENTITIES).join(', ')}`);
  }
  const e = ENTITIES[entityName];
  return {
    entityName,
    table: e.table,
    pk: e.pk,
    avTable: e.avTable,
    avPk: `${e.avTable}_id`,
    avFk: e.pk,
    columns: entityColumns(entityName)
  };
}

/**
 * The logical entities whose records are rows of the same tables as
 * `entityName`'s — `storage` and `pipeline` are both storage_object, with one
 * storage_attribute_value. A status attribute is a row in that EAV table, so
 * every rule about who may track status in an attribute (the collision rule,
 * the status guard, the usage classification) has to treat them as one
 * entity: two workflows each on one of them, claiming the same attribute in
 * the same study, would be writing the same rows. Always includes `entityName`.
 */
function entitiesSharingRecords(entityName) {
  const { avTable } = resolveEntity(entityName);
  return Object.keys(ENTITIES).filter((e) => ENTITIES[e].avTable === avTable);
}

/**
 * Study scope for an entity: FROM/WHERE fragments (alias t, named replacement
 * :studyId) reusing the shared study join graph in helperFunction.js.
 */
async function studyScope(entity) {
  return buildStudyFilterClause(entity.table, entity.entityName);
}

module.exports = {
  ENTITIES, BOOKKEEPING_COLUMNS, isSupportedEntity, resolveEntity, entityColumns, entitiesSharingRecords, studyScope
};
