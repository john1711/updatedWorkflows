/*
 * Prepares a database for the dev server.
 *
 *   node devserver/setup-db.js          create DB_NAME if missing, then install
 *   node devserver/setup-db.js --drop   drop and recreate it first
 *
 * `--drop` only works on a *_dev database. The default target is now
 * workflow_v2_icore — an icorev5 copy with real studies, users and records —
 * and dropping that would destroy data no seed can rebuild. Pass
 * `--force-drop` to override, and mean it.
 *
 * Install order mirrors icoreDB/INDX_all/install.sql:
 *   1. devserver/dev_schema.sql — only when the database has no `study` table,
 *      i.e. it is not an icorev5 database. Recreates the platform objects the
 *      workflow tables depend on (role, study, user_master, study_attribute,
 *      attribute_master, storage_object + its EAV and audit tables, the
 *      create_constraint/create_index/validate_user helpers).
 *   2. icoreDB/INDX_all/workflow_v2_{tables,triggers,constraints,indexes,status_guard}.sql
 *
 * Pointed at an icorev5 database that still holds an earlier workflow schema,
 * step 2 drops that schema (and its rows) and creates this one — see the
 * migration block in workflow_v2_tables.sql.
 *
 * psql meta-commands (\qecho, \echo) are stripped; everything else runs as-is.
 */
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const { DB } = require('./server');

const ROOT = path.resolve(__dirname, '..');
const DDL = ['workflow_v2_tables.sql', 'workflow_v2_triggers.sql', 'workflow_v2_constraints.sql', 'workflow_v2_indexes.sql', 'workflow_v2_status_guard.sql']
  .map((f) => path.join(ROOT, 'icoreDB', 'INDX_all', f));

const sql = (file) => fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => !l.trimStart().startsWith('\\')).join('\n');

async function withClient(database, fn) {
  const client = new Client({ ...DB, database });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

async function main() {
  const drop = process.argv.includes('--drop');
  const forced = process.argv.includes('--force-drop');
  if (drop && !forced && !/^workflow_v2.*_dev$/.test(DB.database)) {
    throw new Error(
      `Refusing to drop '${DB.database}': --drop is for a workflow_v2*_dev sandbox. `
      + 'It is not a database this script can rebuild — the schema would come back, the data would not. '
      + 'Override with --force-drop only if that is really what you want.');
  }
  await withClient('postgres', async (c) => {
    const exists = (await c.query('select 1 from pg_database where datname = $1', [DB.database])).rowCount > 0;
    if (exists && drop) {
      await c.query('select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()', [DB.database]);
      await c.query(`drop database "${DB.database}"`);
      console.log(`dropped ${DB.database}`);
    }
    if (!exists || drop) {
      await c.query(`create database "${DB.database}"`);
      console.log(`created ${DB.database}`);
    }
  });

  await withClient(DB.database, async (c) => {
    const isIcore = (await c.query("select 1 from information_schema.tables where table_schema = current_schema() and table_name = 'study'")).rowCount > 0;
    if (!isIcore) {
      await c.query(sql(path.join(__dirname, 'dev_schema.sql')));
      console.log('platform stand-in loaded (devserver/dev_schema.sql)');
    }
    for (const file of DDL) {
      await c.query(sql(file));
      console.log(`applied ${path.relative(ROOT, file)}`);
    }
  });
  console.log(`database ${DB.database} ready; next: npm run seed`);
}

main().catch((e) => { console.error(e.message || e); process.exit(1); });
