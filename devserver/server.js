/*
 * Standalone dev server for the workflow v2 API (Workflow Studio frontend,
 * Postman, integration tests).
 *
 *   npm start   (= node devserver/server.js)  -> http://localhost:4000/api/v2/...
 *
 * It assembles an icorev5-shaped runtime in devserver/.runtime from this
 * workspace's api/ plus the few icorev5 files the code depends on
 * (utils/error.js, api/v2/utils/helperFunction.js, config/entityFields.json),
 * and stubs only what needs the full platform:
 *   - auth:    headers `x-user` (user_name; must exist in user_master for the
 *              audit triggers) and `x-role-id` (role_id) instead of a JWT.
 *              user_master_id is looked up per user, so CURRENT_USER_ID row
 *              filters bind to the real id.
 *   - api_acl: /api/v2/workflows/* is allowed for ADMIN_ROLE_IDS only, the
 *              way the /workflows ACL rows are seeded for the workflow-admin
 *              role (design doc 6, 8.5). /worklists/* is open to every role;
 *              worklist_role decides which queues each one sees.
 *   - db:      Sequelize on DB_* env vars (default workflow_v2_icore on localhost)
 *   - logger / serviceHelper.getErrorResponse
 * Request AND response validation use express-openapi-validator with the
 * same options as icorev5 index.js.
 *
 * Env: PORT (4000), ICOREV5 (C:/work/icorev5), DB_HOST, DB_PORT,
 *      DB_NAME (workflow_v2_icore), DB_USER, DB_PASSWORD, ADMIN_ROLE_IDS (1),
 *      SQL_LOG=1, ACCESS_LOG=0
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const ICOREV5 = process.env.ICOREV5 || 'C:/work/icorev5';
const RUNTIME = path.join(__dirname, '.runtime');
const DB = {
  host: process.env.DB_HOST || 'localhost',
  port: +(process.env.DB_PORT || 5432),
  // An icorev5 copy carrying the v2 workflow schema: real studies, roles,
  // users and records. `workflow_v2_dev` is the self-contained sandbox the
  // seed and the integration suite use — DB_NAME switches between them.
  database: process.env.DB_NAME || 'workflow_v2_icore',
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || 'cxCs5t9vJecKI7.LpYxrE2kXK94MR2oz'
};
const ADMIN_ROLE_IDS = new Set((process.env.ADMIN_ROLE_IDS || '1').split(',').map((s) => Number(s.trim())).filter(Boolean));

// express, sequelize, pg, config, ... come from this folder's node_modules
// (`npm install`); icorev5's are a fallback for when that hasn't been run.
process.env.NODE_PATH = [path.join(ICOREV5, 'node_modules'), process.env.NODE_PATH].filter(Boolean).join(path.delimiter);
Module._initPaths();
process.env.NODE_CONFIG_DIR = path.join(RUNTIME, 'config');

function copyTree(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) copyTree(s, d); else fs.copyFileSync(s, d);
  }
}

function write(rel, content) {
  const f = path.join(RUNTIME, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, content);
}

function fromIcorev5(rel) {
  const f = path.join(ICOREV5, rel);
  if (!fs.existsSync(f)) throw new Error(`${f} not found: set ICOREV5 to an icorev5 checkout`);
  return fs.readFileSync(f);
}

function buildRuntime() {
  fs.rmSync(RUNTIME, { recursive: true, force: true });
  copyTree(path.join(ROOT, 'api'), path.join(RUNTIME, 'api'));
  write('utils/error.js', fromIcorev5('utils/error.js'));
  write('api/v2/utils/helperFunction.js', fromIcorev5('api/v2/utils/helperFunction.js'));
  write('config/entityFields.json', fromIcorev5('config/entityFields.json'));
  write('config/default.json', JSON.stringify({ ERROR_CODE: 'INDX', EXPOSE_ERROR_DETAILS: true, BASE_URL: 'devserver.local', LOGS: { ERROR_LOG: false } }, null, 2));
  write('db/sequelize.js', `const { Sequelize } = require('sequelize');
const seqInst = new Sequelize(${JSON.stringify(DB.database)}, ${JSON.stringify(DB.user)}, ${JSON.stringify(DB.password)}, {
  host: ${JSON.stringify(DB.host)}, port: ${DB.port}, dialect: 'postgres',
  logging: process.env.SQL_LOG ? (sql) => console.log(sql) : false
});
module.exports = { seqInst };
`);
  write('utils/serviceHelper.js', 'module.exports = { getErrorResponse: (e) => e };\n');
  write('utils/logger.js', "module.exports = { logger: { error: (...a) => console.error('[error]', ...a), warn: () => {}, info: () => {}, debug: () => {} } };\n");
}

function buildSpec() {
  const paths = {};
  const securitySchemes = {};
  for (const f of ['workflows.json', 'worklists.json']) {
    const s = JSON.parse(fs.readFileSync(path.join(RUNTIME, 'api/v2/specs', f), 'utf8'));
    Object.assign(securitySchemes, (s.components || {}).securitySchemes);
    for (const [p, v] of Object.entries(s.paths)) paths[`/api/v2${p}`] = v;
  }
  return { openapi: '3.0.3', info: { title: 'workflow v2 dev server', version: '2' }, servers: [{ url: '/' }], components: { securitySchemes }, paths };
}

/** Dev stand-in for the JWT: identity from headers, user_master_id from the database (cached). */
function authMiddleware(seqInst) {
  const ids = new Map();
  return async (req, res, next) => {
    const role = req.get('x-role-id');
    if (!role || !Number.isInteger(Number(role))) {
      return res.status(401).send({ code: 'INDX006', description: 'Authentication Error :: send x-role-id (and x-user) headers' });
    }
    const userName = req.get('x-user') || 'admin@indx.ai';
    try {
      if (!ids.has(userName)) {
        const rows = await seqInst.query('SELECT user_master_id AS id FROM user_master WHERE user_name = :userName AND is_deleted = 0',
          { type: seqInst.QueryTypes.SELECT, replacements: { userName } });
        ids.set(userName, rows[0] ? Number(rows[0].id) : null);
      }
    } catch (err) {
      return res.status(500).send({ code: 'INDX999', description: `Dev auth lookup failed :: ${err.message}` });
    }
    res.locals.user = { user_name: userName, role_id: Number(role), user_master_id: ids.get(userName) };
    if (process.env.ACCESS_LOG !== '0') console.log(`${req.method} ${req.originalUrl}  [role ${role}, ${userName}]`);
    return next();
  };
}

/** api_acl stand-in: the admin family is seeded for the workflow-admin role only. */
function aclMiddleware(req, res, next) {
  if (!ADMIN_ROLE_IDS.has(res.locals.user.role_id)) {
    return res.status(403).send({ code: 'INDX007', description: 'Permission Denied :: this role may not call the workflow admin API', locked: false });
  }
  return next();
}

function createApp() {
  const express = require('express');
  const qs = require('qs');
  const OpenApiValidator = require('express-openapi-validator');
  const { seqInst } = require(path.join(RUNTIME, 'db/sequelize'));
  const app = express();
  app.set('query parser', (str) => qs.parse(str, { arrayLimit: Infinity }));
  app.use(express.json({ limit: '52mb' }));
  app.use(authMiddleware(seqInst));
  // Ahead of the validator on purpose: /api/v2/_dev/* is not in the spec, and
  // the validator 404s any path it cannot find there. See devserver/reference.js.
  const { createRolesRouter, createIdentitiesRouter } = require('./reference');
  app.use('/api/v2/_dev/roles', createRolesRouter(seqInst));
  app.use('/api/v2/_dev/identities', createIdentitiesRouter(seqInst));

  app.use('/api/v2/workflows', aclMiddleware);
  app.use(OpenApiValidator.middleware({ apiSpec: buildSpec(), validateRequests: true, validateResponses: true, fileUploader: false }));
  app.use('/api/v2/workflows', require(path.join(RUNTIME, 'api/v2/routes/workflows')));
  app.use('/api/v2/worklists', require(path.join(RUNTIME, 'api/v2/routes/worklists')));
  // Validator errors, shaped like icorev5's handler (code + description).
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if ((err.status || 500) >= 500) console.error('[validator]', err.message, JSON.stringify(err.errors || []));
    res.status(err.status || 500).send({ code: err.status === 404 ? 'INDX001' : 'INDX004', description: err.message, errors: err.errors });
  });
  return app;
}

if (require.main === module) {
  buildRuntime();
  const port = +(process.env.PORT || 4000);
  createApp().listen(port, () => {
    console.log(`workflow v2 dev server on http://localhost:${port}/api/v2  (db ${DB.database} on ${DB.host}:${DB.port})`);
    console.log(`headers: x-role-id (required), x-user (default admin@indx.ai); admin roles: ${[...ADMIN_ROLE_IDS].join(', ')}`);
  });
}

module.exports = { buildRuntime, createApp, RUNTIME, DB };
