const path = require('path');
const { seqInst } = require(path.resolve(__dirname, '../../../../db/sequelize'));

/*
 * Study-attribute definition, the half of study design a workflow has to be
 * able to write. An assignment needs an attribute that already exists in
 * `study_attribute` for its (study, entity); until now the only way to create
 * one was /api/v1/studyAttributes, so the studio could offer a picker it had
 * no way to fill.
 *
 * Two tables, as in icorev5 (api/v1/models/studyAttributes.js):
 *   attribute_master  — the global catalog, keyed by attribute_name alone
 *   study_attribute   — the per-study declaration for (study, entity)
 *
 * `study_attribute` is upserted on uk_sa_study_id_entity_attribute_name so
 * re-declaring is idempotent, matching v1's addStudyAttribute().
 */

const SELECT = { type: seqInst.QueryTypes.SELECT };

/** The catalog row for a name, or null. attribute_master is keyed on the name alone. */
async function fetchAttributeMaster(attributeName, { transaction } = {}) {
  const rows = await seqInst.query(
    `SELECT attribute_master_id AS "attributeId", attribute_name AS "attributeName",
            description, data_type AS "dataType"
       FROM attribute_master WHERE attribute_name = :attributeName AND is_deleted = 0`,
    { ...SELECT, replacements: { attributeName }, transaction });
  return rows[0] ? { ...rows[0], attributeId: Number(rows[0].attributeId) } : null;
}

/** The study's live declaration of the attribute on one entity, or null. */
async function fetchStudyAttribute(studyId, entity, attributeName, { transaction } = {}) {
  const rows = await seqInst.query(
    `SELECT study_attribute_id AS "studyAttributeId", study_id AS "studyId", entity,
            attribute_name AS "attributeName", display_name AS "displayName",
            display_order AS "displayOrder"
       FROM study_attribute
      WHERE study_id = :studyId AND entity = :entity AND attribute_name = :attributeName AND is_deleted = 0`,
    { ...SELECT, replacements: { studyId, entity, attributeName }, transaction });
  if (!rows[0]) return null;
  return { ...rows[0], studyAttributeId: Number(rows[0].studyAttributeId), studyId: Number(rows[0].studyId) };
}

/**
 * Adds the catalog row when the name is new. Deliberately not v1's
 * `ON CONFLICT (attribute_name, is_deleted) DO UPDATE`: that rewrites an
 * existing attribute's data_type platform-wide, and the service refuses a type
 * change rather than performing one. The bare DO NOTHING only closes the race
 * between two concurrent creates of the same new name.
 */
async function insertAttributeMaster({ attributeName, description, dataType, user, date, changeReasonDetail }, { transaction } = {}) {
  await seqInst.query(
    `INSERT INTO attribute_master (attribute_name, description, data_type, change_reason_detail, created_by, date_created)
     SELECT :attributeName, :description, :dataType, :reason, :user, :date
      WHERE NOT EXISTS (SELECT 1 FROM attribute_master WHERE attribute_name = :attributeName AND is_deleted = 0)
     ON CONFLICT DO NOTHING`,
    { replacements: { attributeName, description, dataType, reason: changeReasonDetail, user, date }, transaction });
}

/**
 * Declares the attribute on (study, entity), or refreshes the labelling of an
 * existing declaration. `value` and `default_value` are left null on purpose:
 * a default is bulk-written into <entity>_attribute_value by v1, which for a
 * status attribute would put every record of the study into the workflow
 * behind the assignment's back.
 */
async function upsertStudyAttribute({ studyId, entity, attributeName, displayName, displayOrder, user, date, changeReasonDetail }, { transaction } = {}) {
  const [rows] = await seqInst.query(
    `INSERT INTO study_attribute (study_id, entity, attribute_name, display_name, display_order, change_reason_detail, created_by, date_created)
     VALUES (:studyId, :entity, :attributeName, :displayName, :displayOrder, :reason, :user, :date)
     ON CONFLICT (study_id, entity, attribute_name, is_deleted) DO UPDATE
        SET display_name = EXCLUDED.display_name, display_order = EXCLUDED.display_order,
            modified_by = EXCLUDED.created_by, date_modified = EXCLUDED.date_created,
            change_reason_detail = EXCLUDED.change_reason_detail
     RETURNING study_attribute_id`,
    { replacements: { studyId, entity, attributeName, displayName, displayOrder, reason: changeReasonDetail, user, date }, transaction });
  return Number(rows[0].study_attribute_id);
}

module.exports = {
  fetchAttributeMaster,
  fetchStudyAttribute,
  insertAttributeMaster,
  upsertStudyAttribute
};
