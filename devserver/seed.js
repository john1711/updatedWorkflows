/*
 * Loads the design doc §4 sample data into a fresh dev database, building
 * every workflow through the API (the same code path the studio uses).
 *
 *   DB_NAME=workflow_v2_dev npm run db:reset && DB_NAME=workflow_v2_dev npm run seed
 *
 * Only into a *_dev sandbox: the sample data inserts studies, roles and users
 * at fixed ids (3, 5, 9, 11 ...), which collide with the real rows of an
 * icorev5 copy such as the default workflow_v2_icore. Pass --force to insist.
 *
 * Result:
 *   1 "Single Image"           storage, studies 3/5/9, Active — §4 statuses,
 *                              transitions, both worklists, fields and filters
 *   2 "Consent Review"         storage, study 3 via consent_workflow_status,
 *                              Active — a second workflow over the same records
 *   3 "Single Image (case_sample)"  Draft, made by export -> import with the
 *                              entity overridden (design doc 6.4)
 *
 * Records then move through real transitions under each persona, so the queues
 * start populated, the status history has rows, and some images are left out
 * of the workflow for the entry-transition path.
 */
const fs = require('fs');
const path = require('path');
const { buildRuntime, createApp, RUNTIME, DB } = require('./server');

const ADMIN = { role: 1, user: 'admin@indx.ai' };
const REVIEWER = { role: 3, user: 'rita.reviewer' };
const ANALYST = { role: 4, user: 'ana.analyst' };
const QC_LEAD = { role: 5, user: 'quinn.lead' };
const CONSENT = { role: 8, user: 'cora.consent' };
const REASON = 'Design doc sample data';

const sqlFile = (name) => fs.readFileSync(path.join(__dirname, name), 'utf8');

/** Design doc §4, as the studio would PUT it. */
const SINGLE_IMAGE = {
  workflowName: 'Single Image',
  entityName: 'storage',
  description: 'Image QC and actioning (design doc §4)',
  statuses: [
    { name: 'Selected', isInitial: true },
    { name: 'QC Passed' },
    { name: 'QC Failed' },
    { name: 'Actionable' },
    { name: 'Not Actionable' },
    { name: 'Completed', isFinal: true }
  ],
  transitions: [
    { name: 'Enter workflow', fromStatus: null, toStatus: 'Selected', roles: ['QC Lead'] },
    { name: 'Selected -> QC Pass', fromStatus: 'Selected', toStatus: 'QC Passed', roles: ['Image Reviewer', 'QC Lead'] },
    { name: 'Selected -> QC Fail', fromStatus: 'Selected', toStatus: 'QC Failed', roles: ['Image Reviewer', 'QC Lead'] },
    { name: 'QC Fail -> Reselect', fromStatus: 'QC Failed', toStatus: 'Selected', roles: ['Image Reviewer', 'QC Lead'] },
    { name: 'QC Pass -> Actionable', fromStatus: 'QC Passed', toStatus: 'Actionable', roles: ['Analyst', 'Senior Analyst'] },
    { name: 'QC Pass -> Not Actionable', fromStatus: 'QC Passed', toStatus: 'Not Actionable', roles: ['Analyst', 'Senior Analyst'] },
    { name: 'Actionable -> Complete', fromStatus: 'Actionable', toStatus: 'Completed', requiresApproval: true, roles: ['Analyst', 'Senior Analyst'] },
    { name: 'Not Actionable -> Complete', fromStatus: 'Not Actionable', toStatus: 'Completed', roles: ['Analyst', 'Senior Analyst'] }
  ],
  worklists: [
    {
      name: 'Image Reviewer Queue',
      statuses: ['Selected', 'QC Failed'],
      roles: ['Image Reviewer', 'QC Lead', 'Lab Tech'],
      fields: [
        { fieldSource: 'ENTITY_COLUMN', fieldName: 'file_path', displayName: 'File', isFilter: true },
        { fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'image_modality', displayName: 'Modality', isFilter: true },
        { fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'scan_date', isFilter: false },
        { fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'assigned_reviewer', displayName: 'Reviewer' }
      ],
      filters: [
        { role: 'Image Reviewer', fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'assigned_reviewer', operator: 'EQ', valueSource: 'CURRENT_USER_NAME' },
        { role: 'Lab Tech', fieldSource: 'ENTITY_COLUMN', fieldName: 'created_by', operator: 'EQ', valueSource: 'CURRENT_USER_NAME' }
      ]
    },
    {
      name: 'Analyst Action Queue',
      statuses: ['QC Passed', 'Actionable'],
      roles: ['Analyst', 'Senior Analyst'],
      fields: [
        { fieldSource: 'ENTITY_COLUMN', fieldName: 'file_path', isFilter: false },
        { fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'tumor_stage', displayName: 'Stage', isFilter: true },
        { fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'biopsy_site', isVisible: false, isFilter: true },
        { fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'assigned_analyst', displayName: 'Analyst' }
      ],
      filters: [
        // Segregation of duties: nobody actions a record they marked themselves.
        { role: null, fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'actioned_by', operator: 'NOT_EQ', valueSource: 'CURRENT_USER_NAME' },
        { role: 'Analyst', fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'assigned_analyst', operator: 'EQ', valueSource: 'CURRENT_USER_NAME' },
        { role: 'Senior Analyst', fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'assigned_analyst', operator: 'IS_NOT_EMPTY', valueSource: null }
      ]
    }
  ]
};

const CONSENT_REVIEW = {
  workflowName: 'Consent Review',
  entityName: 'storage',
  description: 'Consent verification over the same images, tracked in its own status attribute',
  statuses: [
    { name: 'Pending Consent', isInitial: true },
    { name: 'Consent Verified', isFinal: true },
    { name: 'Consent Withdrawn', isFinal: true }
  ],
  transitions: [
    { name: 'Request consent', fromStatus: null, toStatus: 'Pending Consent', roles: ['Consent Officer'] },
    { name: 'Pending Consent -> Consent Verified', fromStatus: 'Pending Consent', toStatus: 'Consent Verified', roles: ['Consent Officer'] },
    { name: 'Pending Consent -> Consent Withdrawn', fromStatus: 'Pending Consent', toStatus: 'Consent Withdrawn', roles: ['Consent Officer'] }
  ],
  worklists: [{
    name: 'Consent Queue',
    statuses: ['Pending Consent'],
    roles: ['Consent Officer'],
    fields: [
      { fieldSource: 'ENTITY_COLUMN', fieldName: 'file_path', displayName: 'File' },
      // The other workflow's status attribute: shown and filtered by status name.
      { fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'image_workflow_status', displayName: 'Image QC', isFilter: true }
    ],
    filters: []
  }]
};

async function main() {
  buildRuntime();
  if (!/^workflow_v2.*_dev$/.test(DB.database) && !process.argv.includes('--force')) {
    throw new Error(
      `Refusing to seed '${DB.database}': the §4 sample data uses fixed study, role and user ids `
      + 'that collide with a real icorev5 copy. Seed a sandbox instead '
      + '(DB_NAME=workflow_v2_dev npm run seed), or pass --force.');
  }
  const { seqInst } = require(path.join(RUNTIME, 'db/sequelize'));
  const [{ seeded }] = await seqInst.query("select exists (select 1 from user_master where user_name = 'rita.reviewer') as seeded", { type: 'SELECT' });
  if (seeded) throw new Error(`${DB.database} already has sample data. Start over with: npm run db:reset && npm run seed`);
  await seqInst.query(sqlFile('sample_data.sql'));

  process.env.ACCESS_LOG = '0';
  const app = createApp();
  const srv = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://localhost:${srv.address().port}/api/v2`;
  const call = async (who, method, p, body) => {
    const r = await fetch(base + p, {
      method, headers: { 'content-type': 'application/json', 'x-role-id': String(who.role), 'x-user': who.user }, body: body && JSON.stringify(body)
    });
    const json = await r.json();
    if (r.status !== 200) throw new Error(`${method} ${p} -> ${r.status} ${JSON.stringify(json)}`);
    return json;
  };

  /** Creates, saves, assigns and (optionally) deploys a workflow; returns its id. */
  const build = async (document, assignments, { deploy }) => {
    const { id } = await call(ADMIN, 'POST', '/workflows', { workflowName: document.workflowName, entityName: document.entityName, description: document.description });
    await call(ADMIN, 'PUT', `/workflows/${id}`, { ...document, version: 1, changeReasonDetail: REASON });
    for (const [studyId, statusAttributeName] of assignments) {
      await call(ADMIN, 'POST', `/workflows/${id}/assignments`, { studyId, statusAttributeName, changeReasonDetail: REASON });
    }
    if (deploy) await call(ADMIN, 'POST', `/workflows/${id}/deploy`, { changeReasonDetail: REASON });
    return id;
  };

  /** Runs a transition by name through the worklist that shows the records. */
  const move = async (who, worklistId, transitionName, recordIds) => {
    const meta = await call(who, 'GET', `/worklists/${worklistId}`);
    const t = meta.transitions.find((x) => x.transitionName === transitionName);
    if (!t) throw new Error(`${who.user} has no transition '${transitionName}' on worklist ${worklistId}`);
    const res = await call(who, 'POST', `/worklists/${worklistId}/transitions`, { recordIds, transitionId: t.transitionId, changeReasonDetail: REASON, confirm: true });
    if (res.failed) throw new Error(`${transitionName} failed for ${JSON.stringify(res.results.filter((r) => !r.ok))}`);
  };

  try {
    const singleImage = await build(SINGLE_IMAGE, [[3, 'image_workflow_status'], [5, 'image_workflow_status'], [9, 'image_workflow_status']], { deploy: true });
    const consentReview = await build(CONSENT_REVIEW, [[3, 'consent_workflow_status']], { deploy: true });

    // Workflow 3: the same state machine on case_sample, by export -> import.
    // file_path does not exist on case_sample, so its columns are dropped first.
    const exported = await call(ADMIN, 'GET', `/workflows/${singleImage}/export`);
    const doc = exported.document;
    doc.workflowName = 'Single Image (case_sample)';
    doc.worklists.forEach((w) => { w.fields = w.fields.filter((f) => f.fieldSource !== 'ENTITY_COLUMN' || f.fieldName !== 'file_path'); });
    const imported = await call(ADMIN, 'POST', '/workflows/import', {
      formatVersion: exported.formatVersion, document: doc, entityName: 'case_sample', changeReasonDetail: REASON
    });

    const queues = Object.fromEntries((await call(QC_LEAD, 'GET', '/worklists')).data.map((w) => [w.worklistName, w.worklistId]));
    const analystQueue = (await call(ANALYST, 'GET', '/worklists')).data.find((w) => w.workflowId === singleImage).worklistId;
    const consentQueue = (await call(CONSENT, 'GET', '/worklists')).data.find((w) => w.workflowId === consentReview).worklistId;
    const reviewerQueue = queues['Image Reviewer Queue'];

    // Entry (QC Lead) — 3007, 3008 and 5004 stay out, as entry candidates.
    await move(QC_LEAD, reviewerQueue, 'Enter workflow', [3001, 3002, 3003, 3004, 3005, 3006, 5001, 5002, 5003, 5005, 9001, 9002, 9003]);
    // QC (Image Reviewer, on images assigned to them).
    await move(REVIEWER, reviewerQueue, 'Selected -> QC Fail', [3002]);
    await move(REVIEWER, reviewerQueue, 'Selected -> QC Pass', [3004, 3005, 3006, 5002, 5005, 9003]);
    // Actioning (Analyst).
    await move(ANALYST, analystQueue, 'QC Pass -> Actionable', [3005]);
    // Stand-in for the trusted write path design doc 10.1 requires: whoever
    // marks a record (Not) Actionable is recorded, which is what the
    // segregation-of-duties filter on the Analyst queue reads.
    await seqInst.query(`insert into storage_attribute_value (storage_object_id, attribute_name, attribute_value, change_reason_detail, created_by)
                         values (3005, 'actioned_by', 'ana.analyst', :reason, 'ana.analyst')`, { replacements: { reason: REASON } });
    // Consent Review over the same images.
    await move(CONSENT, consentQueue, 'Request consent', [3001, 3002, 3003]);
    await move(CONSENT, consentQueue, 'Pending Consent -> Consent Verified', [3001]);

    console.log(`Sample data loaded into ${DB.database}:`);
    console.log(`  workflow ${singleImage} "Single Image" (Active) on storage, studies 3, 5, 9`);
    console.log(`    Image Reviewer Queue ${reviewerQueue}, Analyst Action Queue ${analystQueue}`);
    console.log(`  workflow ${consentReview} "Consent Review" (Active) on storage, study 3 — Consent Queue ${consentQueue}`);
    console.log(`  workflow ${imported.id} "Single Image (case_sample)" (Draft, imported)`);
    console.log('  not yet entered: 3007, 3008 (study 3), 5004 (study 5); study 11 has no status attribute');
    console.log('  personas (x-role-id / x-user): 1 admin@indx.ai, 3 rita.reviewer, 4 ana.analyst, 5 quinn.lead, 6 sam.senior, 7 lee.tech, 8 cora.consent');
  } finally {
    srv.close();
    await seqInst.close();
  }
}

main().catch((e) => { console.error(e.message || e); process.exit(1); });
