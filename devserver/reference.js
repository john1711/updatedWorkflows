/*
 * Dev-harness only: the two reference lists the Workflow Studio needs and the
 * v2 workflow API does not serve.
 *
 *   GET /api/v2/_dev/roles       role names, for the pickers on a worklist's
 *                                access list, a transition's roles and a row
 *                                filter's "applies to"
 *   GET /api/v2/_dev/identities  (role, user) pairs, for the dev identity
 *                                switcher that stands in for a session
 *
 * `PUT /workflows/:id` validates every role name against the live `role`
 * table but exposes no way to list it: in icorev5 roles come from the BL /
 * GraphQL layer (and the signed-in user comes from the JWT), neither of which
 * this dev server mounts. Without these the studio would have to carry a
 * hard-coded list, which silently rots the moment the role table changes.
 *
 * NOT PRODUCTION ENDPOINTS. Mounted under /api/v2/_dev/ and ahead of the
 * OpenAPI validator precisely so they cannot be mistaken for part of the
 * spec'd API. A real deployment points the frontend at its own roles endpoint
 * and takes the identity from the session instead.
 *
 * There used to be a third, `/_dev/studies`, for the assignment picker. It is
 * gone: `GET /workflows/:id/candidate-studies` answers the question the
 * picker actually has — which studies this workflow's entity reaches — and
 * being part of the spec'd API it works in a real deployment too.
 */
const express = require('express');

const MAX_COUNT = 500;

/** Active, undeleted roles, by name. */
function createRolesRouter(seqInst) {
  const router = express.Router();

  router.get('/', async (req, res) => {
    const count = Math.min(Number(req.query.count) || 200, MAX_COUNT);
    const searchTerm = typeof req.query.searchTerm === 'string' ? req.query.searchTerm.trim() : '';

    // `active` is a boolean in the dev stand-in schema and an integer in a
    // real icorev5, so it is compared as text rather than against either.
    const where = ['r.is_deleted = 0', "coalesce(r.active::text, 'true') NOT IN ('0', 'false', 'f')"];
    const replacements = { limit: count };
    if (searchTerm) {
      where.push('(r.role_name ILIKE :search OR r.role_label ILIKE :search)');
      replacements.search = `%${searchTerm}%`;
    }
    const whereClause = where.join(' AND ');

    try {
      const data = await seqInst.query(
        `SELECT r.role_id AS "roleId", r.role_name AS "roleName", NULLIF(r.role_label, '') AS "roleLabel"
           FROM role r
          WHERE ${whereClause}
          ORDER BY r.role_name
          LIMIT :limit`,
        { type: seqInst.QueryTypes.SELECT, replacements });
      const [{ count: totalCount }] = await seqInst.query(
        `SELECT count(*)::int AS count FROM role r WHERE ${whereClause}`,
        { type: seqInst.QueryTypes.SELECT, replacements });

      return res.status(200).send({
        totalCount,
        data: data.map((r) => ({ ...r, roleId: Number(r.roleId) }))
      });
    } catch (err) {
      return res.status(500).send({ code: 'INDX999', description: `Dev roles lookup failed :: ${err.message}` });
    }
  });

  return router;
}

/**
 * Who this dev server will answer as: every (user, role) pair in `user_role`.
 *
 * The switcher needs the pair, not a role on its own — a worklist's row
 * filters bind to the caller (CURRENT_USER_NAME / CURRENT_USER_ID), so a role
 * picked with the wrong user shows an empty queue and looks like a bug.
 */
function createIdentitiesRouter(seqInst) {
  const router = express.Router();

  router.get('/', async (req, res) => {
    try {
      // DISTINCT ON, because a real icorev5 user_role holds one row per
      // (user, role, study, application): 2700 rows, 70-odd actual pairs.
      const data = await seqInst.query(
        `SELECT DISTINCT ON (r.role_id, u.user_name)
                r.role_id AS "roleId", r.role_name AS "roleName",
                u.user_master_id AS "userMasterId", u.user_name AS "userName",
                NULLIF(trim(concat_ws(' ', u.name, u.lname)), '') AS "fullName"
           FROM user_role ur
           JOIN role r ON r.role_id = ur.role_id AND r.is_deleted = 0
           JOIN user_master u ON u.user_master_id = ur.user_master_id AND u.is_deleted = 0
          WHERE ur.is_deleted = 0
          ORDER BY r.role_id, u.user_name
          LIMIT :limit`,
        { type: seqInst.QueryTypes.SELECT, replacements: { limit: MAX_COUNT } });

      return res.status(200).send({
        totalCount: data.length,
        data: data.map((r) => ({
          ...r,
          roleId: Number(r.roleId),
          userMasterId: Number(r.userMasterId)
        }))
      });
    } catch (err) {
      return res.status(500).send({ code: 'INDX999', description: `Dev identities lookup failed :: ${err.message}` });
    }
  });

  return router;
}

module.exports = { createRolesRouter, createIdentitiesRouter };
