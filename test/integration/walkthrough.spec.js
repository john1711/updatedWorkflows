/*
 * Design doc §4 walkthrough over HTTP, against the seeded dev database
 * (workflow_v2_dev — never the default workflow_v2_icore; see below).
 *
 *   DB_NAME=workflow_v2_dev npm run db:reset && DB_NAME=workflow_v2_dev npm run seed
 *   npm run test:integration
 *
 * Runs the real app in-process (routes, services, models, request AND
 * response validation). Read checks assert the seeded state and change
 * nothing; every write happens on a scratch workflow over study 11, which the
 * seed leaves unassigned, so the suite can be re-run without re-seeding.
 */
const path = require('path');
const { expect } = require('chai');

// The suite asserts the seeded §4 state and writes scratch workflows, so it
// runs against the sandbox whatever the server's default database is. Set
// before the require: server.js reads DB_* at load.
process.env.DB_NAME = process.env.DB_NAME || 'workflow_v2_dev';

const { buildRuntime, createApp, RUNTIME } = require('../../devserver/server');

const P = {
  admin: { role: 1, user: 'admin@indx.ai' },
  reviewer: { role: 3, user: 'rita.reviewer' },
  analyst: { role: 4, user: 'ana.analyst' },
  lead: { role: 5, user: 'quinn.lead' },
  senior: { role: 6, user: 'sam.senior' },
  tech: { role: 7, user: 'lee.tech' },
  consent: { role: 8, user: 'cora.consent' }
};
const REASON = 'integration test';

let server;
let seqInst;
let base;
const ids = {};

async function call(who, method, p, body) {
  const r = await fetch(base + p, {
    method,
    headers: { 'content-type': 'application/json', 'x-role-id': String(who.role), 'x-user': who.user },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: r.status, body: await r.json() };
}
async function ok(who, method, p, body) {
  const r = await call(who, method, p, body);
  if (r.status !== 200) throw new Error(`${method} ${p} -> ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}
/** The structured blocker of a failed call: description.data. */
const blocker = (r) => (r.body.description && r.body.description.data) || {};
const recordIds = (page) => page.data.map((r) => r.recordId).sort((a, b) => a - b);

before(async () => {
  buildRuntime();
  ({ seqInst } = require(path.join(RUNTIME, 'db/sequelize')));
  process.env.ACCESS_LOG = '0';
  server = await new Promise((resolve) => { const s = createApp().listen(0, () => resolve(s)); });
  base = `http://localhost:${server.address().port}/api/v2`;
  const all = await ok(P.admin, 'GET', '/workflows?count=100');
  const byName = Object.fromEntries(all.data.map((w) => [w.workflowName, w.workflowId]));
  if (!byName['Single Image']) throw new Error('Seed data not found: run `npm run db:reset && npm run seed` first.');
  ids.singleImage = byName['Single Image'];
  ids.caseSampleCopy = byName['Single Image (case_sample)'];
  const queues = Object.fromEntries((await ok(P.lead, 'GET', '/worklists')).data.map((w) => [w.worklistName, w.worklistId]));
  ids.reviewerQueue = queues['Image Reviewer Queue'];
  ids.analystQueue = (await ok(P.analyst, 'GET', '/worklists')).data.find((w) => w.workflowId === ids.singleImage).worklistId;
  ids.consentQueue = (await ok(P.consent, 'GET', '/worklists')).data[0].worklistId;
});

after(async () => {
  if (server) server.close();
  if (seqInst) await seqInst.close();
});

describe('admin family', () => {
  it('is closed to non-admin roles (api_acl stand-in)', async () => {
    expect((await call(P.reviewer, 'GET', '/workflows')).status).to.equal(403);
  });

  it('lists workflows with their anchor entity and assigned studies', async () => {
    const list = await ok(P.admin, 'GET', '/workflows?sortBy=workflowName&sortOrder=asc');
    const w = list.data.find((x) => x.workflowId === ids.singleImage);
    expect(w).to.include({ entityName: 'storage', workflowState: 'Active', statusCount: 6, transitionCount: 8, worklistCount: 2 });
    expect(w.assignments.map((a) => a.studyId)).to.deep.equal([3, 5, 9]);
    const imported = list.data.find((x) => x.workflowName === 'Single Image (case_sample)');
    expect(imported).to.include({ entityName: 'case_sample', workflowState: 'Draft' });
  });

  it('returns the name-keyed document with role-scoped filters and in-use counts', async () => {
    const d = await ok(P.admin, 'GET', `/workflows/${ids.singleImage}`);
    expect(d.entityName).to.equal('storage');
    const analystQueue = d.worklists.find((w) => w.name === 'Analyst Action Queue');
    expect(analystQueue).to.not.have.property('entityName');
    expect(analystQueue.fields.find((f) => f.fieldName === 'biopsy_site')).to.include({ isVisible: false, isFilter: true, displayName: null });
    expect(analystQueue.filters.map((f) => [f.role, f.fieldName, f.operator])).to.deep.equal([
      [null, 'actioned_by', 'NOT_EQ'], ['Analyst', 'assigned_analyst', 'EQ'], ['Senior Analyst', 'assigned_analyst', 'IS_NOT_EMPTY']
    ]);
    // 13 entered: Selected 3001 3003 5001 5003 9001 9002 | QC Failed 3002 | QC Passed 3004 3006 5002 5005 9003 | Actionable 3005
    expect(d.inUseCounts.statuses).to.deep.equal({ Selected: 6, 'QC Passed': 5, 'QC Failed': 1, Actionable: 1, 'Not Actionable': 0, Completed: 0 });
    // Auto-entry: 3007 3008 5004 have no stored status, so the Active workflow
    // shows them at its initial status (Selected) — counted in the queue that
    // holds it, never in `statuses`, which counts stored rows only.
    expect(d.inUseCounts.autoEntered).to.include({ Selected: 3, 'QC Passed': 0 });
    expect(d.inUseCounts.worklists).to.deep.equal({ 'Image Reviewer Queue': 10, 'Analyst Action Queue': 6 });
  });

  it('lists assignments with record counts, and status-attribute candidates with their claimant', async () => {
    const asg = (await ok(P.admin, 'GET', `/workflows/${ids.singleImage}/assignments`)).data;
    expect(asg.map((a) => [a.studyId, a.statusAttributeName, a.recordCount])).to.deep.equal([
      [3, 'image_workflow_status', 6], [5, 'image_workflow_status', 4], [9, 'image_workflow_status', 3]
    ]);
    const cand = (await ok(P.admin, 'GET', `/workflows/${ids.singleImage}/status-attributes?studyId=3`)).data;
    const claim = (n) => cand.find((c) => c.attributeName === n);
    expect(claim('image_workflow_status')).to.include({ claimedBy: ids.singleImage, claimedByName: 'Single Image' });
    expect(claim('consent_workflow_status').claimedByName).to.equal('Consent Review');
    expect(claim('image_modality').claimedBy).to.equal(null);
  });

  it('reports field availability across the assigned studies', async () => {
    const f = await ok(P.admin, 'GET', `/workflows/${ids.singleImage}/available-fields`);
    expect(f).to.include({ entityName: 'storage', totalStudies: 3 });
    const field = (n) => f.data.find((x) => x.fieldName === n);
    expect(field('file_path')).to.include({ fieldSource: 'ENTITY_COLUMN', dataType: 'text', availableInStudies: 3 });
    // Every assigned study defines what the worklists read: anything else is
    // refused on assign and on save (ATTRIBUTES_MISSING).
    expect(field('scan_date')).to.include({ availableInStudies: 3, dataType: 'date' });
    expect(field('scan_date').studyIds).to.deep.equal([3, 5, 9]);
    expect(field('biopsy_site').availableInStudies).to.equal(3);
    expect(field('image_workflow_status')).to.include({ isStatusAttribute: true, displayName: 'Image workflow status (status)' });
  });

  it('serves the entity registry the studio picks an anchor from', async () => {
    const e = await ok(P.admin, 'GET', '/workflows/entities');
    const entity = (n) => e.data.find((x) => x.entityName === n);
    // Every name POST /workflows accepts, and only those.
    expect(e.data.map((x) => x.entityName)).to.include.members(['storage', 'case_sample', 'subject']);
    // This database installs storage records only, which is the difference
    // between authoring a Draft on an entity and assigning a study to it.
    expect(entity('storage')).to.include({ recordTable: 'storage_object', isAvailable: true });
    expect(entity('case_sample').isAvailable).to.equal(false);
    expect(entity('storage').columns).to.include.members(['file_path', 'created_by']);
    const rejected = await call(P.admin, 'POST', '/workflows', { workflowName: 'Nope', entityName: 'not_an_entity' });
    expect(rejected.status).to.equal(400);
  });

  it('offers only the studies the workflow entity reaches', async () => {
    const c = await ok(P.admin, 'GET', `/workflows/${ids.singleImage}/candidate-studies`);
    expect(c.entityName).to.equal('storage');
    const study = (id) => c.data.find((s) => s.studyId === id);
    // Assigned studies are listed as taken, with the attribute that claims them.
    expect(study(3)).to.include({ assignedStatusAttributeName: 'image_workflow_status' });
    expect(study(3).recordCount).to.be.greaterThan(0);
    // What the picker shows: attributes declared on the entity there. Study 3
    // declares at least the one its assignment tracks status in.
    expect(study(3).attributeCount).to.be.greaterThan(0);
    // Study 11 holds images but no assignment yet: assignable.
    expect(study(11)).to.include({ assignedStatusAttributeName: null });
    expect(study(11).recordCount).to.be.greaterThan(0);
    // Search runs on the server.
    const searched = await ok(P.admin, 'GET', `/workflows/${ids.singleImage}/candidate-studies?searchTerm=STUDY-005`);
    expect(searched.data.map((s) => s.studyId)).to.deep.equal([5]);

    // The case_sample workflow reaches nothing here: a dev database installs
    // storage records only, and asking it for case_sample must not 500.
    const none = await ok(P.admin, 'GET', `/workflows/${ids.caseSampleCopy}/candidate-studies`);
    expect(none).to.include({ entityName: 'case_sample', totalCount: 0, includeAll: false });
    // Reach holds for every row of the filtered list, by construction.
    expect(c.data.every((s) => s.reachesEntity)).to.equal(true);
  });

  it('lists every study behind includeAll, flagged with whether the entity reaches it', async () => {
    // Same workflow whose filtered list is empty: includeAll is the operator's
    // way past the reach rule when a study is configured ahead of its records.
    const all = await ok(P.admin, 'GET', `/workflows/${ids.caseSampleCopy}/candidate-studies?includeAll=true`);
    expect(all).to.include({ entityName: 'case_sample', includeAll: true });
    expect(all.totalCount).to.be.greaterThan(0);
    // Nothing is blurred: the rows it adds are the ones the filter removed —
    // no case_sample records anywhere, and nothing declared on it either.
    expect(all.data.every((s) => s.reachesEntity === false)).to.equal(true);
    expect(all.data.every((s) => s.attributeCount === 0)).to.equal(true);

    // On an entity that does reach studies, includeAll is a superset and the
    // flag separates the two halves.
    const filtered = await ok(P.admin, 'GET', `/workflows/${ids.singleImage}/candidate-studies?includeAll=false&count=200`);
    const superset = await ok(P.admin, 'GET', `/workflows/${ids.singleImage}/candidate-studies?includeAll=true&count=200`);
    expect(superset.totalCount).to.be.at.least(filtered.totalCount);
    const reached = new Set(filtered.data.map((s) => s.studyId));
    expect(superset.data.filter((s) => s.reachesEntity).map((s) => s.studyId))
      .to.deep.equal(superset.data.filter((s) => reached.has(s.studyId)).map((s) => s.studyId));
    // Assignment state survives the wider list.
    expect(superset.data.find((s) => s.studyId === 3))
      .to.include({ assignedStatusAttributeName: 'image_workflow_status', reachesEntity: true });
    // Search still composes with it.
    const searchedAll = await ok(P.admin, 'GET', `/workflows/${ids.caseSampleCopy}/candidate-studies?includeAll=true&searchTerm=STUDY-005`);
    expect(searchedAll.data.map((s) => s.studyId)).to.deep.equal([5]);
  });

  it('serves the dev reference lists that are not part of the spec', async () => {
    // Not part of the v2 API: /api/v2/_dev/* stands in for the BL layer that
    // lists roles and for the session that names the caller.
    const roles = await ok(P.admin, 'GET', '/_dev/roles');
    expect(roles.data.map((r) => r.roleName)).to.include.members(['Workflow Admin', 'Image Reviewer', 'QC Lead']);
    const identities = await ok(P.admin, 'GET', '/_dev/identities');
    expect(identities.data.find((i) => i.roleId === 3)).to.include({ userName: 'rita.reviewer', roleName: 'Image Reviewer' });
    expect(identities.data.every((i) => i.userMasterId > 0)).to.equal(true);
  });

  it('exports a portable document that would import cleanly elsewhere', async () => {
    const exp = await ok(P.admin, 'GET', `/workflows/${ids.singleImage}/export`);
    expect(JSON.stringify(exp.document)).to.not.match(/"id":/);
    const report = await ok(P.admin, 'POST', '/workflows/import', { ...exp, validateOnly: true });
    expect(report).to.include({ valid: false, nameCollision: true, formatVersionSupported: true, entityName: 'storage' });
    exp.document.workflowName = 'Never created';
    expect((await ok(P.admin, 'POST', '/workflows/import', { ...exp, validateOnly: true })).valid).to.equal(true);
    const mapped = await ok(P.admin, 'POST', '/workflows/import', {
      ...exp, validateOnly: true, formatVersion: 99, roleMapping: { 'QC Lead': 'Night Shift Lead' }
    });
    expect(mapped).to.include({ valid: false, formatVersionSupported: false });
    expect(mapped.missingRoles).to.deep.equal(['Night Shift Lead']);
  });
});

describe('§4 walkthrough: what each caller gets', () => {
  const counts = (mine, worklistId) => {
    const w = mine.data.find((x) => x.worklistId === worklistId);
    return w ? Object.fromEntries(w.studies.map((s) => [s.studyId, s.count])) : null;
  };

  it('narrows the queue counts exactly as the queues', async () => {
    expect(counts(await ok(P.reviewer, 'GET', '/worklists'), ids.reviewerQueue)).to.deep.equal({ 3: 3, 5: 1, 9: 1 });
    // QC Lead: no role-scoped rows, so every Selected / QC Failed image —
    // including the auto-entered ones at Selected (3007 3008 in 3, 5004 in 5).
    expect(counts(await ok(P.lead, 'GET', '/worklists'), ids.reviewerQueue)).to.deep.equal({ 3: 5, 5: 3, 9: 2 });
    // Lab Tech: only images they uploaded (ENTITY_COLUMN created_by), 3007 among them.
    expect(counts(await ok(P.tech, 'GET', '/worklists'), ids.reviewerQueue)).to.deep.equal({ 3: 3, 5: 1, 9: 0 });
    // Analyst: assigned to them, minus what they actioned themselves (3005).
    expect(counts(await ok(P.analyst, 'GET', '/worklists'), ids.analystQueue)).to.deep.equal({ 3: 1, 5: 1, 9: 1 });
    // Senior Analyst: every assigned record, never the unassigned pool (3006).
    expect(counts(await ok(P.senior, 'GET', '/worklists'), ids.analystQueue)).to.deep.equal({ 3: 2, 5: 2, 9: 1 });
    // Workflow Admin opens no queue.
    expect((await ok(P.admin, 'GET', '/worklists')).data).to.deep.equal([]);
  });

  it('returns the rows the counts promise', async () => {
    expect(recordIds(await ok(P.reviewer, 'GET', `/worklists/${ids.reviewerQueue}/records?studyId=3`))).to.deep.equal([3001, 3002, 3003]);
    // 3007 is lee.tech's upload, in the queue at Selected by auto-entry.
    expect(recordIds(await ok(P.tech, 'GET', `/worklists/${ids.reviewerQueue}/records?studyId=3`))).to.deep.equal([3001, 3003, 3007]);
    expect(recordIds(await ok(P.analyst, 'GET', `/worklists/${ids.analystQueue}/records?studyId=3`))).to.deep.equal([3004]);
    expect(recordIds(await ok(P.senior, 'GET', `/worklists/${ids.analystQueue}/records?studyId=3`))).to.deep.equal([3004, 3005]);
  });

  it('says what it is hiding', async () => {
    const meta = await ok(P.analyst, 'GET', `/worklists/${ids.analystQueue}?studyId=3`);
    expect(meta.narrowedBy).to.deep.equal(['actioned_by is not your username', 'assigned_analyst is your username']);
    expect((await ok(P.lead, 'GET', `/worklists/${ids.reviewerQueue}?studyId=3`)).narrowedBy).to.deep.equal([]);
  });

  it('requires a study choice on a multi-study worklist', async () => {
    const meta = await ok(P.reviewer, 'GET', `/worklists/${ids.reviewerQueue}`);
    expect(meta).to.include({ requiresStudySelection: true, columns: null, studyId: null });
    expect(meta.studies.map((s) => s.studyId)).to.deep.equal([3, 5, 9]);
    expect((await call(P.reviewer, 'GET', `/worklists/${ids.reviewerQueue}/records`)).status).to.equal(400);
  });

  it('resolves one field list per study: unavailable columns grey out, filters on them are a 400', async () => {
    // Assigning and saving both refuse a study lacking an attribute the
    // worklists read, but a study's design can still change afterwards. That
    // is simulated here — study 9 loses scan_date, study 3 biopsy_site — and
    // undone at the end, so the runtime's handling of it stays covered.
    const drifted = `entity = 'storage' AND ((study_id = 9 AND attribute_name = 'scan_date')
                                          OR (study_id = 3 AND attribute_name = 'biopsy_site'))`;
    await seqInst.query(`UPDATE study_attribute SET is_deleted = study_attribute_id WHERE ${drifted} AND is_deleted = 0`);
    try {
      const cols = (await ok(P.reviewer, 'GET', `/worklists/${ids.reviewerQueue}?studyId=9`)).columns;
      // No display_name on the field: the study's label, else the field name.
      expect(cols.find((c) => c.fieldName === 'scan_date')).to.include({ isAvailable: false, displayName: 'scan_date', filterType: 'date' });
      const study3 = (await ok(P.reviewer, 'GET', `/worklists/${ids.reviewerQueue}?studyId=3`)).columns;
      expect(study3.find((c) => c.fieldName === 'scan_date')).to.include({ isAvailable: true, displayName: 'Scan date' });
      expect(cols.find((c) => c.fieldName === 'file_path')).to.include({ isAvailable: true, displayName: 'File' });
      const rows = await ok(P.reviewer, 'GET', `/worklists/${ids.reviewerQueue}/records?studyId=9`);
      expect(rows.data[0].values.scan_date).to.equal(null);

      // biopsy_site: filterable without being a column; study 3 no longer defines it.
      const s3 = await call(P.analyst, 'GET', `/worklists/${ids.analystQueue}/records?studyId=3&filters[biopsy_site]=Liver`);
      expect(s3.status).to.equal(400);
    } finally {
      await seqInst.query(`UPDATE study_attribute SET is_deleted = 0 WHERE ${drifted} AND is_deleted <> 0`);
    }
    const s5 = await ok(P.analyst, 'GET', `/worklists/${ids.analystQueue}/records?studyId=5&filters[biopsy_site]=Liver`);
    expect(recordIds(s5)).to.deep.equal([5002]);
    expect(s5.data[0].values).to.not.have.property('biopsy_site');
    expect(s5.data[0].values).to.include({ tumor_stage: 'IV', assigned_analyst: 'ana.analyst' });
    expect((await call(P.analyst, 'GET', `/worklists/${ids.analystQueue}/records?studyId=5&filters[nope]=x`)).status).to.equal(400);
    expect((await call(P.analyst, 'GET', `/worklists/${ids.analystQueue}/records?studyId=5&sortBy=biopsy_site`)).status).to.equal(400);
  });

  it('filters and sorts by status name, and by a text filter', async () => {
    const failed = await ok(P.lead, 'GET', `/worklists/${ids.reviewerQueue}/records?studyId=3&filters[status]=QC%20Failed`);
    expect(recordIds(failed)).to.deep.equal([3002]);
    expect(failed.data[0].status.name).to.equal('QC Failed');
    const sorted = await ok(P.lead, 'GET', `/worklists/${ids.reviewerQueue}/records?studyId=3&sortBy=status&sortOrder=desc`);
    expect(sorted.data[0].recordId).to.equal(3002);
    const ct = await ok(P.lead, 'GET', `/worklists/${ids.reviewerQueue}/records?studyId=3&filters[image_modality]=ct`);
    // 3007 is a CT image too, auto-entered at Selected.
    expect(recordIds(ct)).to.deep.equal([3002, 3007]);
  });

  it('shows another workflow\'s status attribute by name, and filters it by name', async () => {
    const rows = await ok(P.consent, 'GET', `/worklists/${ids.consentQueue}/records`);
    const byId = Object.fromEntries(rows.data.map((r) => [r.recordId, r.values.image_workflow_status]));
    // Consent Review auto-enters every study-3 image at Pending Consent; the
    // Single Image status reads by name, and as null where it never entered.
    expect(byId).to.deep.equal({
      3002: 'QC Failed', 3003: 'Selected', 3004: 'QC Passed', 3005: 'Actionable', 3006: 'QC Passed', 3007: null, 3008: null
    });
    const selected = await ok(P.consent, 'GET', `/worklists/${ids.consentQueue}/records?filters[image_workflow_status]=Selected`);
    expect(recordIds(selected)).to.deep.equal([3003]);
  });

  it('enforces segregation of duties on the single read and the transition, not just the grid', async () => {
    expect((await call(P.analyst, 'GET', `/worklists/${ids.analystQueue}/records/3005`)).status).to.equal(404);
    const t = (await ok(P.senior, 'GET', `/worklists/${ids.analystQueue}/records/3005`));
    expect(t.status.name).to.equal('Actionable');
    expect(t.availableTransitions.map((x) => x.transitionName)).to.deep.equal(['Actionable -> Complete']);
    const res = await ok(P.analyst, 'POST', `/worklists/${ids.analystQueue}/transitions`, {
      recordIds: [3005], transitionId: t.availableTransitions[0].transitionId, changeReasonDetail: REASON, confirm: true
    });
    expect(res.results).to.deep.equal([{ recordId: 3005, ok: false, code: 'NOT_IN_SCOPE', httpStatus: 404, currentStatus: null }]);
  });

  it('offers no actions to a view-only role', async () => {
    const meta = await ok(P.tech, 'GET', `/worklists/${ids.reviewerQueue}?studyId=3`);
    expect(meta.transitions).to.deep.equal([]);
    expect((await ok(P.tech, 'GET', `/worklists/${ids.reviewerQueue}/records/3001`)).availableTransitions).to.deep.equal([]);
  });

  it('lists entry candidates, narrowed like everything else', async () => {
    const lead = await ok(P.lead, 'GET', `/worklists/${ids.reviewerQueue}/entry-candidates?studyId=3`);
    expect(recordIds(lead)).to.deep.equal([3007, 3008]);
    expect(lead.entryTransitions.map((t) => t.transitionName)).to.deep.equal(['Enter workflow']);
    const reviewer = await ok(P.reviewer, 'GET', `/worklists/${ids.reviewerQueue}/entry-candidates?studyId=3`);
    expect(reviewer).to.include({ totalCount: 0 });
    expect(reviewer.entryTransitions).to.deep.equal([]);
    expect((await call(P.lead, 'GET', `/worklists/${ids.reviewerQueue}/entry-candidates?studyId=3&filters[status]=Selected`)).status).to.equal(400);
  });

  it('returns the status trail from the attribute audit table', async () => {
    const h = await ok(P.reviewer, 'GET', `/worklists/${ids.reviewerQueue}/records/3002/history`);
    expect(h.data.map((e) => [e.action, e.fromStatus, e.toStatus, e.changedBy])).to.deep.equal([
      ['ENTERED', null, 'Selected', 'quinn.lead'], ['CHANGED', 'Selected', 'QC Failed', 'rita.reviewer']
    ]);
  });

  it('blocks writes to a status attribute that bypass the state machine (DB guard)', async () => {
    let message = '';
    try {
      await seqInst.query(`update storage_attribute_value set attribute_value = '6', modified_by = 'admin@indx.ai'
                            where storage_object_id = 3001 and attribute_name = 'image_workflow_status' and is_deleted = 0`);
    } catch (err) {
      message = err.message;
    }
    expect(message).to.match(/WORKFLOW_STATUS_ATTRIBUTE: image_workflow_status is a workflow status attribute/);
    // An ordinary attribute on the same record is still writable.
    await seqInst.query(`update storage_attribute_value set attribute_value = attribute_value, modified_by = 'admin@indx.ai'
                          where storage_object_id = 3001 and attribute_name = 'image_modality' and is_deleted = 0`);
  });
});

describe('authoring and lifecycle (scratch workflow on study 11)', () => {
  const tag = Date.now().toString(36);
  const name = `IT scratch ${tag}`;
  const attr = `it_status_${tag}`;
  let id;
  let version;
  let worklistId;
  const document = () => ({
    workflowName: name,
    entityName: 'storage',
    description: null,
    statuses: [{ name: 'Open', stage: 'Intake', isInitial: true }, { name: 'Done', isFinal: true }],
    transitions: [
      { name: 'Enter', fromStatus: null, toStatus: 'Open', roles: ['QC Lead'] },
      { name: 'Open -> Done', fromStatus: 'Open', toStatus: 'Done', requiresApproval: true, roles: ['QC Lead'] }
    ],
    worklists: [{
      name: 'IT queue', statuses: ['Open', 'Done'], roles: ['QC Lead'],
      fields: [{ fieldSource: 'ENTITY_COLUMN', fieldName: 'file_path' }, { fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'scan_date', isFilter: true }],
      filters: []
    }]
  });

  it('creates a Draft with its entity, and refuses one without', async () => {
    expect((await call(P.admin, 'POST', '/workflows', { workflowName: name })).status).to.equal(400);
    const created = await ok(P.admin, 'POST', '/workflows', { workflowName: name, entityName: 'storage' });
    id = created.id;
    expect(created.version).to.equal(1);
    expect(blocker(await call(P.admin, 'POST', '/workflows', { workflowName: name, entityName: 'storage' })).code).to.equal('WORKFLOW_NAME_TAKEN');
  });

  it('rejects an invalid document with every problem listed', async () => {
    const bad = document();
    bad.worklists[0].filters = [
      { role: 'QC Lead', fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'x', operator: 'NOT_EQ', valueSource: 'CURRENT_USER_NAME' },
      { role: 'Analyst', fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'y', operator: 'EQ', valueSource: 'CURRENT_USER_NAME' }
    ];
    const r = await call(P.admin, 'PUT', `/workflows/${id}`, { ...bad, version: 1, changeReasonDetail: REASON });
    expect(r.status).to.equal(400);
    expect(blocker(r).code).to.equal('INVALID_DOCUMENT');
    expect(blocker(r).errors.map((e) => e.path)).to.include.members(['worklists[0].filters[0].role', 'worklists[0].filters[1].role']);
  });

  it('saves the document and detects a stale version', async () => {
    const saved = await ok(P.admin, 'PUT', `/workflows/${id}`, { ...document(), version: 1, changeReasonDetail: REASON });
    expect(saved).to.include({ changed: true, version: 2 });
    version = saved.version;
    expect((await ok(P.admin, 'PUT', `/workflows/${id}`, { ...document(), version, changeReasonDetail: REASON })).changed).to.equal(false);
    expect(blocker(await call(P.admin, 'PUT', `/workflows/${id}`, { ...document(), version: 1, changeReasonDetail: REASON })).code).to.equal('VERSION_CONFLICT');
  });

  it('defines a status attribute, assigns the study and locks the entity', async () => {
    expect((await call(P.admin, 'POST', `/workflows/${id}/assignments`, { studyId: 11, statusAttributeName: attr, changeReasonDetail: REASON })).status).to.equal(400);
    const def = await ok(P.admin, 'POST', `/workflows/${id}/status-attributes`, { studyId: 11, attributeName: attr, displayName: 'IT status', changeReasonDetail: REASON });
    expect(def).to.include({ created: true, entityName: 'storage', dataType: 'text' });
    expect((await ok(P.admin, 'POST', `/workflows/${id}/status-attributes`, { studyId: 11, attributeName: attr, displayName: 'IT status!', changeReasonDetail: REASON })).created).to.equal(false);
    // An attribute holding record data is refused before its type is looked at.
    expect(blocker(await call(P.admin, 'POST', `/workflows/${id}/status-attributes`, {
      studyId: 11, attributeName: 'scan_date', displayName: 'x', dataType: 'int', changeReasonDetail: REASON
    })).code).to.equal('ATTRIBUTE_HOLDS_DATA');
    // An empty one is catalogued as text now; its type is never rewritten here.
    const retyped = blocker(await call(P.admin, 'POST', `/workflows/${id}/status-attributes`, {
      studyId: 11, attributeName: attr, displayName: 'x', dataType: 'int', changeReasonDetail: REASON
    }));
    expect(retyped).to.include({ code: 'ATTRIBUTE_TYPE_MISMATCH', existingDataType: 'text', requestedDataType: 'int' });

    const asg = await ok(P.admin, 'POST', `/workflows/${id}/assignments`, { studyId: 11, statusAttributeName: attr, changeReasonDetail: REASON });
    expect(asg.unresolvedFields).to.deep.equal([]);
    expect(blocker(await call(P.admin, 'POST', `/workflows/${id}/assignments`, { studyId: 11, statusAttributeName: attr, changeReasonDetail: REASON })).code).to.equal('ASSIGNMENT_CONFLICT');

    const moved = await call(P.admin, 'PUT', `/workflows/${id}`, { ...document(), entityName: 'case_sample', version, changeReasonDetail: REASON });
    expect(moved.status).to.equal(409);
    expect(blocker(moved).code).to.equal('INVALID_STATE');
  });

  it('refuses a status attribute another workflow on the same entity already claims', async () => {
    await ok(P.admin, 'POST', `/workflows/${id}/status-attributes`, { studyId: 3, attributeName: 'image_workflow_status', displayName: 'Image workflow status', changeReasonDetail: REASON });
    const r = await call(P.admin, 'POST', `/workflows/${id}/assignments`, { studyId: 3, statusAttributeName: 'image_workflow_status', changeReasonDetail: REASON });
    expect(r.status).to.equal(409);
    expect(blocker(r)).to.include({ code: 'ASSIGNMENT_CONFLICT', claimedBy: ids.singleImage });
  });

  it('refuses it to a workflow on an entity stored in the same tables (pipeline over storage rows)', async () => {
    // pipeline records are storage_object rows, with storage's EAV table: a
    // pipeline workflow tracking status in Single Image's attribute on study 3
    // would write the very rows Single Image reads.
    const pipeline = await ok(P.admin, 'POST', '/workflows', { workflowName: `${name} (pipeline)`, entityName: 'pipeline' });
    try {
      await ok(P.admin, 'POST', `/workflows/${pipeline.id}/status-attributes`,
        { studyId: 3, attributeName: 'image_workflow_status', displayName: 'Image workflow status', changeReasonDetail: REASON });
      // The picker says so before anyone presses Assign...
      const candidates = (await ok(P.admin, 'GET', `/workflows/${pipeline.id}/status-attributes?studyId=3`)).data;
      expect(candidates.find((c) => c.attributeName === 'image_workflow_status'))
        .to.include({ claimedBy: ids.singleImage, claimedByName: 'Single Image' });
      // ...and the API refuses it, naming the other entity.
      const r = await call(P.admin, 'POST', `/workflows/${pipeline.id}/assignments`,
        { studyId: 3, statusAttributeName: 'image_workflow_status', changeReasonDetail: REASON });
      expect(r.status).to.equal(409);
      expect(blocker(r)).to.include({ code: 'ASSIGNMENT_CONFLICT', claimedBy: ids.singleImage });
      expect(blocker(r).message).to.match(/a storage workflow: storage and pipeline records are the same rows/);
      expect((await ok(P.admin, 'GET', `/workflows/${pipeline.id}/assignments`)).data).to.deep.equal([]);
    } finally {
      await call(P.admin, 'DELETE', `/workflows/${pipeline.id}`, { changeReasonDetail: REASON });
      await seqInst.query(`DELETE FROM study_attribute WHERE study_id = 3 AND entity = 'pipeline' AND attribute_name = 'image_workflow_status'`);
    }
  });

  it('activates, enters records and gates approval', async () => {
    const dep = await ok(P.admin, 'POST', `/workflows/${id}/deploy`, { changeReasonDetail: REASON });
    expect(dep.workflowState).to.equal('Active');
    worklistId = (await ok(P.lead, 'GET', '/worklists')).data.find((w) => w.workflowId === id).worklistId;
    const meta = await ok(P.lead, 'GET', `/worklists/${worklistId}`);
    const t = Object.fromEntries(meta.transitions.map((x) => [x.transitionName, x.transitionId]));

    expect(recordIds(await ok(P.lead, 'GET', `/worklists/${worklistId}/entry-candidates`))).to.deep.equal([11001, 11002]);

    // Auto-entry: nobody has run anything yet, and both records are already in
    // the queue at the initial status — deploying is what put them there.
    const onDeploy = await ok(P.lead, 'GET', `/worklists/${worklistId}/records`);
    expect(recordIds(onDeploy)).to.deep.equal([11001, 11002]);
    expect(onDeploy.data.map((r) => r.status.name)).to.deep.equal(['Open', 'Open']);
    // The single read agrees with the grid and offers the moves out of Open.
    const virtual = await ok(P.lead, 'GET', `/worklists/${worklistId}/records/11001`);
    expect(virtual.status.name).to.equal('Open');
    expect(virtual.availableTransitions.map((x) => x.toStatus)).to.include('Done');
    // Still nothing written: the status row arrives with the first transition.
    const attrName = (await ok(P.admin, 'GET', `/workflows/${id}/assignments`)).data[0].statusAttributeName;
    expect(await seqInst.query(
      `SELECT 1 FROM storage_attribute_value WHERE storage_object_id IN (11001, 11002)
        AND attribute_name = '${attrName}' AND is_deleted = 0`, { type: 'SELECT' })).to.have.lengthOf(0);

    const entered = await ok(P.lead, 'POST', `/worklists/${worklistId}/transitions`, { recordIds: [11001, 11002, 3001], transitionId: t.Enter, changeReasonDetail: REASON });
    expect(entered).to.include({ succeeded: 2, failed: 1 });
    expect(entered.results.find((r) => r.recordId === 3001).code).to.equal('NOT_IN_SCOPE');
    const again = await ok(P.lead, 'POST', `/worklists/${worklistId}/transitions`, { recordIds: [11001], transitionId: t.Enter, changeReasonDetail: REASON });
    expect(again.results[0]).to.include({ ok: false, code: 'ALREADY_IN_WORKFLOW', currentStatus: 'Open' });

    const unconfirmed = await call(P.lead, 'POST', `/worklists/${worklistId}/transitions`, { recordIds: [11001], transitionId: t['Open -> Done'], changeReasonDetail: REASON });
    expect(blocker(unconfirmed).code).to.equal('CONFIRMATION_REQUIRED');
    const done = await ok(P.lead, 'POST', `/worklists/${worklistId}/transitions`, { recordIds: [11001], transitionId: t['Open -> Done'], changeReasonDetail: REASON, confirm: true });
    expect(done.results[0]).to.include({ ok: true, fromStatus: 'Open', toStatus: 'Done' });
    const stale = await ok(P.lead, 'POST', `/worklists/${worklistId}/transitions`, { recordIds: [11001], transitionId: t['Open -> Done'], changeReasonDetail: REASON, confirm: true });
    expect(stale.results[0]).to.include({ ok: false, code: 'STATUS_MISMATCH', currentStatus: 'Done' });
    expect((await call(P.reviewer, 'POST', `/worklists/${worklistId}/transitions`, { recordIds: [11002], transitionId: t['Open -> Done'], changeReasonDetail: REASON })).status).to.equal(403);
  });

  it('takes a column out of the sort menu without hiding it', async () => {
    // file_path is visible and, by default, sortable: the flag defaults true
    // so a field authored before it existed keeps the behaviour it had.
    const columns = (await ok(P.lead, 'GET', `/worklists/${worklistId}`)).columns;
    expect(columns.find((c) => c.fieldName === 'file_path')).to.include({ isVisible: true, isSortable: true });
    await ok(P.lead, 'GET', `/worklists/${worklistId}/records?sortBy=file_path`);

    const d = await ok(P.admin, 'GET', `/workflows/${id}`);
    const doc = {
      ...document(),
      worklists: [{
        ...document().worklists[0],
        fields: document().worklists[0].fields.map((f) =>
          (f.fieldName === 'file_path' ? { ...f, isSortable: false } : f))
      }],
      version: d.version,
      changeReasonDetail: REASON
    };
    await ok(P.admin, 'PUT', `/workflows/${id}`, doc);

    // Still rendered, no longer offered: the refusal names what is left.
    const after = (await ok(P.lead, 'GET', `/worklists/${worklistId}`)).columns;
    expect(after.find((c) => c.fieldName === 'file_path')).to.include({ isVisible: true, isSortable: false });
    const refused = await call(P.lead, 'GET', `/worklists/${worklistId}/records?sortBy=file_path`);
    expect(refused.status).to.equal(400);
    const [, offered] = JSON.stringify(refused.body).split('Use one of:');
    expect(offered).to.not.match(/file_path/);
    // The other visible field is still sortable, so the refusal is the flag
    // doing its job rather than sorting breaking.
    expect(offered).to.match(/scan_date/);
    await ok(P.lead, 'GET', `/worklists/${worklistId}/records?sortBy=scan_date`);
    // The rows themselves are unaffected — this is a sort rule, not a filter.
    expect(recordIds(await ok(P.lead, 'GET', `/worklists/${worklistId}/records`))).to.deep.equal([11001, 11002]);

    // Put it back, so the rest of the suite sees the document it authored.
    const restored = await ok(P.admin, 'GET', `/workflows/${id}`);
    await ok(P.admin, 'PUT', `/workflows/${id}`, { ...document(), version: restored.version, changeReasonDetail: REASON });
  });

  it('takes in a record whose status attribute holds a value from another workflow', async () => {
    // What an icorev5 database looks like: the attribute already carries ids
    // written by whatever governed these records before, which belong to no
    // status of this workflow. Auto-entry reads that as "this workflow does not
    // hold it" — the same predicate entry-candidates uses — so it sits at the
    // initial status, and the first transition overwrites the foreign value.
    const meta = await ok(P.lead, 'GET', `/worklists/${worklistId}`);
    const enter = meta.transitions.find((x) => x.transitionName === 'Enter').transitionId;
    const attr = (await ok(P.admin, 'GET', `/workflows/${id}/assignments`)).data[0].statusAttributeName;

    // Written the way the old workflow would have: straight onto the
    // attribute, which needs the guard's own escape hatch.
    await seqInst.query(`DO $$ BEGIN
        PERFORM set_config('icore.workflow_transition', 'on', true);
        UPDATE storage_attribute_value SET attribute_value = '999999', modified_by = 'admin@indx.ai'
         WHERE storage_object_id = 11002 AND attribute_name = '${attr}' AND is_deleted = 0;
      END $$;`);

    // Auto-entered at Open rather than stranded, and still an entry candidate:
    // no row of this workflow's holds it.
    const queued = await ok(P.lead, 'GET', `/worklists/${worklistId}/records`);
    expect(recordIds(queued)).to.include(11002);
    expect(queued.data.find((r) => r.recordId === 11002).status.name).to.equal('Open');
    expect(recordIds(await ok(P.lead, 'GET', `/worklists/${worklistId}/entry-candidates`))).to.include(11002);

    const entered = await ok(P.lead, 'POST', `/worklists/${worklistId}/transitions`, {
      recordIds: [11002], transitionId: enter, changeReasonDetail: REASON
    });
    expect(entered.results[0]).to.include({ ok: true, fromStatus: null, toStatus: 'Open' });

    // The foreign value was replaced, not joined by a second row.
    const [{ rows }] = [{ rows: await seqInst.query(
      `SELECT attribute_value AS value FROM storage_attribute_value
        WHERE storage_object_id = 11002 AND attribute_name = '${attr}' AND is_deleted = 0`,
      { type: 'SELECT' }) }];
    expect(rows).to.have.lengthOf(1);
    expect(recordIds(await ok(P.lead, 'GET', `/worklists/${worklistId}/records`))).to.include(11002);
  });

  it('refuses removals that would strand records', async () => {
    const d = await ok(P.admin, 'GET', `/workflows/${id}`);
    expect(d.inUseCounts.statuses).to.deep.equal({ Open: 1, Done: 1 });
    const noOpen = document();
    noOpen.statuses = [{ name: 'Done', isInitial: true }];
    noOpen.transitions = [];
    noOpen.worklists[0].statuses = ['Done'];
    const r = await call(P.admin, 'PUT', `/workflows/${id}`, { ...noOpen, version: d.version, changeReasonDetail: REASON });
    expect(blocker(r)).to.include({ code: 'STATUS_IN_USE', statusName: 'Open' });
    const noQueue = { ...document(), worklists: [], version: d.version, changeReasonDetail: REASON };
    expect(blocker(await call(P.admin, 'PUT', `/workflows/${id}`, noQueue)).code).to.equal('WORKLIST_IN_USE');
    const asg = (await ok(P.admin, 'GET', `/workflows/${id}/assignments`)).data[0];
    expect(asg.recordCount).to.equal(2);
    expect(blocker(await call(P.admin, 'DELETE', `/workflows/${id}/assignments/${asg.assignmentId}`, { changeReasonDetail: REASON })).code).to.equal('ASSIGNMENT_IN_USE');
    // Nor can its status attribute move: the records' place lives in the old one.
    const moved = await call(P.admin, 'PATCH', `/workflows/${id}/assignments/${asg.assignmentId}`,
      { statusAttributeName: 'it_never_declared', changeReasonDetail: REASON });
    expect(moved.status).to.equal(409);
    expect(blocker(moved)).to.include({ code: 'ASSIGNMENT_IN_USE', count: 2 });
    expect((await ok(P.admin, 'GET', `/workflows/${id}/assignments`)).data[0].statusAttributeName).to.equal(asg.statusAttributeName);
    expect(blocker(await call(P.admin, 'DELETE', `/workflows/${id}`, { changeReasonDetail: REASON })).code).to.equal('WORKFLOW_IN_USE');
  });

  it('pauses: every queue closes, nothing moves, and resuming restores it unchanged', async () => {
    // Captured while the workflow still runs: once paused, the metadata read
    // that would hand out transition ids is itself refused.
    const before = await ok(P.lead, 'GET', `/worklists/${worklistId}`);
    const inFlight = before.transitions.find((t) => t.fromStatus !== null);
    const queued = await ok(P.lead, 'GET', `/worklists/${worklistId}/records`);
    expect(queued.totalCount).to.equal(2);

    const paused = await ok(P.admin, 'POST', `/workflows/${id}/deactivate`, { changeReasonDetail: REASON });
    expect(paused.workflowState).to.equal('Inactive');

    // The queue leaves "my queues" entirely rather than appearing unusable.
    expect((await ok(P.lead, 'GET', '/worklists')).data.find((w) => w.workflowId === id)).to.equal(undefined);

    // Opening it says it is paused, rather than the 404 used for a queue the
    // caller was never shown — they were working in this one a moment ago.
    const opened = await call(P.lead, 'GET', `/worklists/${worklistId}`);
    expect(opened.status).to.equal(409);
    expect(blocker(opened).code).to.equal('WORKFLOW_INACTIVE');
    expect(blocker(await call(P.lead, 'GET', `/worklists/${worklistId}/records`)).code).to.equal('WORKFLOW_INACTIVE');
    expect(blocker(await call(P.lead, 'GET', `/worklists/${worklistId}/records/11002`)).code).to.equal('WORKFLOW_INACTIVE');
    expect(blocker(await call(P.lead, 'GET', `/worklists/${worklistId}/entry-candidates`)).code).to.equal('WORKFLOW_INACTIVE');

    // The part that separates a pause from a retirement: a record already in
    // flight cannot be moved either.
    const frozen = await call(P.lead, 'POST', `/worklists/${worklistId}/transitions`,
      { recordIds: [11002], transitionId: inFlight.transitionId, changeReasonDetail: REASON, confirm: true });
    expect(frozen.status).to.equal(409);
    expect(blocker(frozen).code).to.equal('WORKFLOW_INACTIVE');

    // Paused is not Draft: deploying it again is refused, not silently retried.
    expect(blocker(await call(P.admin, 'POST', `/workflows/${id}/deploy`, { changeReasonDetail: REASON })).code)
      .to.equal('INVALID_STATE');

    // Pausing is a runtime switch, not a lock: the document is still editable,
    // which is why resuming re-validates it.
    const d = await ok(P.admin, 'GET', `/workflows/${id}`);
    expect(d.workflowState).to.equal('Inactive');
    const edited = { ...document(), version: d.version, changeReasonDetail: REASON, description: 'Paused for protocol review' };
    expect((await ok(P.admin, 'PUT', `/workflows/${id}`, edited)).changed).to.equal(true);

    const resumed = await ok(P.admin, 'POST', `/workflows/${id}/activate`, { changeReasonDetail: REASON });
    expect(resumed.workflowState).to.equal('Active');

    // Nothing was written to the records, so the queue comes back holding
    // exactly what it held, at the statuses each record had reached.
    const after = await ok(P.lead, 'GET', `/worklists/${worklistId}/records`);
    expect(after.totalCount).to.equal(2);
    expect(recordIds(after)).to.deep.equal(recordIds(queued));
    expect(after.data.map((r) => r.status.name)).to.deep.equal(queued.data.map((r) => r.status.name));
    expect((await ok(P.lead, 'GET', '/worklists')).data.find((w) => w.workflowId === id)).to.not.equal(undefined);
  });

  it('renames in place and keeps references by final name', async () => {
    const d = await ok(P.admin, 'GET', `/workflows/${id}`);
    const next = document();
    next.statuses[0].newName = 'In progress';
    next.transitions[0].toStatus = 'In progress';
    next.transitions[1].fromStatus = 'In progress';
    next.worklists[0].statuses = ['In progress', 'Done'];
    next.worklists[0].fields[1].displayName = 'Scanned';
    expect((await ok(P.admin, 'PUT', `/workflows/${id}`, { ...next, version: d.version, changeReasonDetail: REASON })).changed).to.equal(true);
    const after = await ok(P.admin, 'GET', `/workflows/${id}`);
    expect(after.statuses.map((s) => s.name)).to.deep.equal(['In progress', 'Done']);
    // The stage rides along with the rename and stays null where none was set.
    expect(after.statuses.map((s) => s.stage)).to.deep.equal(['Intake', null]);
    expect(after.inUseCounts.statuses['In progress']).to.equal(1);
    expect((await ok(P.lead, 'GET', `/worklists/${worklistId}/records`)).data.find((r) => r.recordId === 11002).status.name).to.equal('In progress');
  });

  it('retires: no new entries, no edits, records already in keep their status', async () => {
    await ok(P.admin, 'POST', `/workflows/${id}/retire`, { changeReasonDetail: REASON });
    const meta = await ok(P.lead, 'GET', `/worklists/${worklistId}`);
    // The entry transition is no longer offered; the in-flight one still is.
    expect(meta.transitions.map((t) => [t.fromStatus, t.toStatus])).to.deep.equal([['In progress', 'Done']]);
    const entry = (await ok(P.admin, 'GET', `/workflows/${id}`)).transitions.find((t) => t.fromStatus === null);
    expect(entry.name).to.equal('Enter');
    const entries = await ok(P.lead, 'GET', `/worklists/${worklistId}/entry-candidates`);
    expect(entries.entryTransitions).to.deep.equal([]);
    const d = await ok(P.admin, 'GET', `/workflows/${id}`);
    const edit = await call(P.admin, 'PUT', `/workflows/${id}`, { ...document(), version: d.version, changeReasonDetail: REASON });
    expect(blocker(edit).code).to.equal('WORKFLOW_RETIRED');
    // Auto-entry is off too — Retired takes no new records — so the queue is
    // still just the two that were already in flight.
    expect((await ok(P.lead, 'GET', `/worklists/${worklistId}/records`)).totalCount).to.equal(2);
  });

  it('releases the records so the assignment can be unbound', async () => {
    // Nothing takes a record out of a workflow on its own — every transition
    // lands on a status — so without an opt-in an assignment with records in
    // flight could never be removed.
    const assignment = (await ok(P.admin, 'GET', `/workflows/${id}/assignments`)).data[0];
    expect(assignment.recordCount).to.equal(2);

    const refused = await call(P.admin, 'DELETE', `/workflows/${id}/assignments/${assignment.assignmentId}`,
      { changeReasonDetail: REASON });
    expect(refused.status).to.equal(409);
    expect(blocker(refused)).to.include({ code: 'ASSIGNMENT_IN_USE', count: 2 });

    const removed = await ok(P.admin, 'DELETE', `/workflows/${id}/assignments/${assignment.assignmentId}`,
      { changeReasonDetail: REASON, releaseRecords: true });
    expect(removed.released).to.equal(2);
    expect((await ok(P.admin, 'GET', `/workflows/${id}/assignments`)).data).to.deep.equal([]);

    // The status rows are gone, not rewritten: the audit table still holds
    // what they were, and the records could enter again on a new assignment.
    const live = await seqInst.query(
      `SELECT count(*)::int AS n FROM storage_attribute_value
        WHERE storage_object_id IN (11001, 11002) AND attribute_name = '${attr}' AND is_deleted = 0`,
      { type: 'SELECT' });
    expect(live[0].n).to.equal(0);
    const audited = await seqInst.query(
      `SELECT count(*)::int AS n FROM aud_storage_attribute_value
        WHERE storage_object_id IN (11001, 11002) AND attribute_name = '${attr}'`,
      { type: 'SELECT' });
    expect(audited[0].n).to.be.greaterThan(0);
  });
});

describe('worklists authored before any study is assigned (scratch workflow on study 11)', () => {
  // assigned_reviewer is declared by studies 3, 5 and 9; study 11 declares
  // only image_modality and scan_date on storage.
  const tag = Date.now().toString(36);
  const name = `IT studies later ${tag}`;
  const attr = `it_later_${tag}`;
  let id;

  after(async () => {
    if (!id) return;
    for (const a of (await ok(P.admin, 'GET', `/workflows/${id}/assignments`)).data) {
      await ok(P.admin, 'DELETE', `/workflows/${id}/assignments/${a.assignmentId}`, { changeReasonDetail: REASON });
    }
  });

  it('offers every attribute any study declares on the entity, with nothing to count against', async () => {
    id = (await ok(P.admin, 'POST', '/workflows', { workflowName: name, entityName: 'storage' })).id;
    const fields = await ok(P.admin, 'GET', `/workflows/${id}/available-fields`);
    expect(fields.totalStudies).to.equal(0);
    const names = fields.data.filter((f) => f.fieldSource === 'ENTITY_ATTRIBUTE').map((f) => f.fieldName);
    expect(names).to.include.members(['assigned_reviewer', 'biopsy_site', 'scan_date']);
    expect(fields.data.find((f) => f.fieldName === 'assigned_reviewer')).to.include({ availableInStudies: 0, totalStudies: 0 });
  });

  const document = (worklist) => ({
    workflowName: name,
    entityName: 'storage',
    description: null,
    statuses: [{ name: 'Open', isInitial: true }],
    transitions: [],
    worklists: [{ name: 'Later queue', statuses: ['Open'], roles: ['QC Lead'], ...worklist }]
  });

  it('refuses a study that lacks an attribute the worklists read, naming each one', async () => {
    await ok(P.admin, 'PUT', `/workflows/${id}`, {
      ...document({
        fields: [
          { fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'scan_date' },
          { fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'biopsy_site' }
        ],
        filters: [{ role: null, fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'assigned_reviewer', operator: 'IS_NOT_EMPTY', valueSource: null }]
      }),
      version: 1,
      changeReasonDetail: REASON
    });
    await ok(P.admin, 'POST', `/workflows/${id}/status-attributes`, { studyId: 11, attributeName: attr, displayName: attr, changeReasonDetail: REASON });

    const refused = await call(P.admin, 'POST', `/workflows/${id}/assignments`, { studyId: 11, statusAttributeName: attr, changeReasonDetail: REASON });
    expect(refused.status).to.equal(409);
    expect(blocker(refused).code).to.equal('ATTRIBUTES_MISSING');
    // A field and a row-filter attribute alike; scan_date is defined, so not listed.
    expect(blocker(refused).missingAttributes).to.deep.equal([
      { attributeName: 'assigned_reviewer', worklists: ['Later queue'] },
      { attributeName: 'biopsy_site', worklists: ['Later queue'] }
    ]);
    expect((await ok(P.admin, 'GET', `/workflows/${id}/assignments`)).data).to.deep.equal([]);
  });

  it('assigns the study once the worklists read only what it defines', async () => {
    const current = await ok(P.admin, 'GET', `/workflows/${id}`);
    await ok(P.admin, 'PUT', `/workflows/${id}`, {
      ...document({ fields: [{ fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'scan_date' }], filters: [] }),
      version: current.version,
      changeReasonDetail: REASON
    });
    const asg = await ok(P.admin, 'POST', `/workflows/${id}/assignments`, { studyId: 11, statusAttributeName: attr, changeReasonDetail: REASON });
    expect(asg.unresolvedFields).to.deep.equal([]);

    // Once a study is assigned, the picker counts against it: an attribute
    // other studies declare on storage is still offered, as 0 of 1, and
    // `studyIds` says which assigned studies define each.
    const fields = await ok(P.admin, 'GET', `/workflows/${id}/available-fields`);
    expect(fields.totalStudies).to.equal(1);
    expect(fields.data.find((f) => f.fieldName === 'assigned_reviewer')).to.include({ availableInStudies: 0, totalStudies: 1 });
    expect(fields.data.find((f) => f.fieldName === 'assigned_reviewer').studyIds).to.deep.equal([]);
    expect(fields.data.find((f) => f.fieldName === 'scan_date')).to.include({ availableInStudies: 1, dataType: 'date' });
    expect(fields.data.find((f) => f.fieldName === 'scan_date').studyIds).to.deep.equal([11]);
  });

  it('counts an attribute declared with no study as defined in every study', async () => {
    // icorev5 leaves study_id null on attributes declared for the entity as a whole.
    const global = `it_global_${tag}`;
    await seqInst.query(`insert into study_attribute (study_id, entity, attribute_name, display_name, created_by)
                         values (null, 'storage', '${global}', 'Everywhere', 'admin@indx.ai')`);
    try {
      const fields = await ok(P.admin, 'GET', `/workflows/${id}/available-fields`);
      expect(fields.data.find((f) => f.fieldName === global)).to.include({ availableInStudies: 1, totalStudies: 1 });
      expect(fields.data.find((f) => f.fieldName === global).studyIds).to.deep.equal([11]);
      // The assign dialog checks a study against this list, so it is there too.
      expect((await ok(P.admin, 'GET', `/workflows/${id}/status-attributes?studyId=11`)).data.map((c) => c.attributeName))
        .to.include(global);

      // Saving a worklist that reads it is not refused for study 11.
      const current = await ok(P.admin, 'GET', `/workflows/${id}`);
      await ok(P.admin, 'PUT', `/workflows/${id}`, {
        ...document({
          fields: [{ fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'scan_date' }, { fieldSource: 'ENTITY_ATTRIBUTE', fieldName: global }],
          filters: []
        }),
        version: current.version,
        changeReasonDetail: REASON
      });
    } finally {
      const restored = await ok(P.admin, 'GET', `/workflows/${id}`);
      await ok(P.admin, 'PUT', `/workflows/${id}`, {
        ...document({ fields: [{ fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'scan_date' }], filters: [] }),
        version: restored.version,
        changeReasonDetail: REASON
      });
      await seqInst.query(`delete from study_attribute where attribute_name = '${global}'`);
    }
  });

  it('refuses a save that would read an attribute an assigned study lacks, whichever came first', async () => {
    const current = await ok(P.admin, 'GET', `/workflows/${id}`);
    const refused = await call(P.admin, 'PUT', `/workflows/${id}`, {
      ...document({
        fields: [{ fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'scan_date' }],
        filters: [{ role: null, fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'assigned_reviewer', operator: 'IS_NOT_EMPTY', valueSource: null }]
      }),
      version: current.version,
      changeReasonDetail: REASON
    });
    expect(refused.status).to.equal(409);
    expect(blocker(refused).code).to.equal('ATTRIBUTES_MISSING');
    const [missing] = blocker(refused).missingAttributes;
    expect(missing).to.include({ attributeName: 'assigned_reviewer' });
    expect(missing.worklists).to.deep.equal(['Later queue']);
    expect(missing.studies.map((s) => s.studyId)).to.deep.equal([11]);
    // Nothing was written.
    expect((await ok(P.admin, 'GET', `/workflows/${id}`)).version).to.equal(current.version);
  });
});

/*
 * Studies A and B keep status in one attribute, study C in another. Each
 * worklist works with one status attribute and covers exactly the studies
 * assigned with it, so Worklist 1 (image) serves A and B and Worklist 2 (qc)
 * serves C, with no study lists to maintain. A = study 5, B = study 9,
 * C = study 11. Everything it creates (workflow, attributes) is removed again
 * at the end, so the seeded state is untouched.
 */
describe('one status attribute per worklist (scratch workflow on studies 5, 9, 11)', () => {
  const tag = Date.now().toString(36);
  const name = `IT status attr ${tag}`;
  const imageStatus = `it_img_${tag}`;
  const qcStatus = `it_qc_${tag}`;
  const A = 5;
  const B = 9;
  const C = 11;
  let id;

  const readsStatus = (attribute) => ({
    fields: [{ fieldSource: 'ENTITY_COLUMN', fieldName: 'file_path' }, { fieldSource: 'ENTITY_ATTRIBUTE', fieldName: attribute }],
    filters: [{ role: null, fieldSource: 'ENTITY_ATTRIBUTE', fieldName: attribute, operator: 'IS_NOT_EMPTY', valueSource: null }]
  });
  const document = (worklists) => ({
    workflowName: name,
    entityName: 'storage',
    description: null,
    statuses: [{ name: 'Open', isInitial: true }, { name: 'Done', isFinal: true }],
    transitions: [
      { name: 'Enter', fromStatus: null, toStatus: 'Open', roles: ['QC Lead'] },
      { name: 'Open -> Done', fromStatus: 'Open', toStatus: 'Done', roles: ['QC Lead'] }
    ],
    worklists: worklists.map((w) => ({ statuses: ['Open'], roles: ['QC Lead'], ...w }))
  });
  const save = async (worklists) => {
    const current = await ok(P.admin, 'GET', `/workflows/${id}`);
    return call(P.admin, 'PUT', `/workflows/${id}`, { ...document(worklists), version: current.version, changeReasonDetail: REASON });
  };
  const worklist = async (worklistName) => (await ok(P.admin, 'GET', `/workflows/${id}`)).worklists.find((w) => w.name === worklistName);
  const myQueues = async () => (await ok(P.lead, 'GET', '/worklists')).data.filter((w) => w.workflowId === id);
  const assign = (studyId, statusAttributeName) =>
    call(P.admin, 'POST', `/workflows/${id}/assignments`, { studyId, statusAttributeName, changeReasonDetail: REASON });

  after(async () => {
    if (id) {
      // Auto-entered records hold no stored status, so the workflow deletes cleanly.
      await call(P.admin, 'DELETE', `/workflows/${id}`, { changeReasonDetail: REASON });
    }
    await seqInst.query(`delete from study_attribute where attribute_name in ('${imageStatus}', '${qcStatus}')`);
  });

  it('assigns the studies first; with no worklist yet they land in none', async () => {
    id = (await ok(P.admin, 'POST', '/workflows', { workflowName: name, entityName: 'storage' })).id;
    for (const [studyId, attributeName] of [[A, imageStatus], [B, imageStatus], [C, qcStatus], [C, imageStatus]]) {
      // C also defines image's attribute, as an ordinary one: that is the case
      // where a mixed worklist would quietly read the wrong thing.
      await ok(P.admin, 'POST', `/workflows/${id}/status-attributes`, { studyId, attributeName, displayName: attributeName, changeReasonDetail: REASON });
    }
    expect((await assign(A, imageStatus)).body.worklists).to.deep.equal([]);
    expect((await assign(B, imageStatus)).body.worklists).to.deep.equal([]);
    expect((await assign(C, qcStatus)).body.worklists).to.deep.equal([]);
  });

  it('refuses a worklist whose status attribute no assigned study uses', async () => {
    const refused = await save([{ name: 'Worklist 9', statusAttributeName: `it_nobody_${tag}` }]);
    expect(refused.status).to.equal(409);
    expect(blocker(refused).code).to.equal('STATUS_ATTRIBUTE_NOT_ASSIGNED');
    expect(blocker(refused).assignedStatusAttributes).to.deep.equal([imageStatus, qcStatus].sort());
  });

  it('then sets up two worklists, one per status attribute', async () => {
    expect((await save([
      { name: 'Worklist 1', ...readsStatus(imageStatus), statusAttributeName: imageStatus },
      { name: 'Worklist 2', ...readsStatus(qcStatus), statusAttributeName: qcStatus }
    ])).status).to.equal(200);
    expect(await worklist('Worklist 1')).to.include({ statusAttributeName: imageStatus });
  });

  it('refuses to turn a stored SYSTEM worklist into a CUSTOM one', async () => {
    const refused = await save([
      { name: 'Worklist 1', worklistType: 'CUSTOM', fields: [], filters: [], statusAttributeName: imageStatus },
      { name: 'Worklist 2', ...readsStatus(qcStatus), statusAttributeName: qcStatus }
    ]);
    expect(refused.status).to.equal(409);
    expect(blocker(refused).code).to.equal('WORKLIST_TYPE_IMMUTABLE');
    expect(blocker(refused).worklists[0]).to.deep.equal({ worklist: 'Worklist 1', from: 'SYSTEM', to: 'CUSTOM' });
    // Refused whole: the worklist keeps its type and the fields under it.
    expect(await worklist('Worklist 1')).to.include({ worklistType: 'SYSTEM' });
  });

  it('puts a study assigned later into the worklist that works with its status attribute', async () => {
    const b = (await ok(P.admin, 'GET', `/workflows/${id}/assignments`)).data.find((a) => a.studyId === B);
    await ok(P.admin, 'DELETE', `/workflows/${id}/assignments/${b.assignmentId}`, { changeReasonDetail: REASON });
    expect((await assign(B, imageStatus)).body.worklists).to.deep.equal(['Worklist 1']);
  });

  it('refuses a worklist reading a status attribute other than its own', async () => {
    const refused = await save([
      { name: 'Worklist 1', ...readsStatus(qcStatus), statusAttributeName: imageStatus },
      { name: 'Worklist 2', ...readsStatus(qcStatus), statusAttributeName: qcStatus }
    ]);
    expect(refused.status).to.equal(409);
    expect(blocker(refused).code).to.equal('STATUS_ATTRIBUTE_MISMATCH');
    expect(blocker(refused).mismatches[0]).to.include({ worklist: 'Worklist 1', worklistStatusAttribute: imageStatus, attributeName: qcStatus });
  });

  it('refuses a worklist naming none that reads a status attribute only some studies use', async () => {
    const refused = await save([
      { name: 'Worklist 1', ...readsStatus(imageStatus), statusAttributeName: null },
      { name: 'Worklist 2', ...readsStatus(qcStatus), statusAttributeName: qcStatus }
    ]);
    expect(blocker(refused).code).to.equal('STATUS_ATTRIBUTE_MISMATCH');
    expect(blocker(refused).mismatches[0].studies.map((s) => s.studyId)).to.deep.equal([C]);
  });

  it('keeps the stored status attribute when a client sends none', async () => {
    const r = await save([
      { name: 'Worklist 1', ...readsStatus(imageStatus) },
      { name: 'Worklist 2', ...readsStatus(qcStatus) }
    ]);
    expect(r.status).to.equal(200);
    expect(r.body.changed).to.equal(false);
  });

  it('opens each queue over its own studies only', async () => {
    await ok(P.admin, 'POST', `/workflows/${id}/deploy`, { changeReasonDetail: REASON });
    const queues = await myQueues();
    const queue = (n) => queues.find((q) => q.worklistName === n);
    expect(queue('Worklist 1').studies.map((s) => s.studyId)).to.deep.equal([A, B]);
    expect(queue('Worklist 2').studies.map((s) => s.studyId)).to.deep.equal([C]);
    expect(queue('Worklist 2').worklistStatusAttribute).to.equal(qcStatus);

    const meta = await ok(P.lead, 'GET', `/worklists/${queue('Worklist 2').worklistId}`);
    expect(meta).to.include({ studyId: C, statusAttributeName: qcStatus, worklistStatusAttribute: qcStatus });
    expect((await call(P.lead, 'GET', `/worklists/${queue('Worklist 1').worklistId}/records?studyId=${C}`)).status).to.equal(404);
    expect((await call(P.lead, 'GET', `/worklists/${queue('Worklist 2').worklistId}/records?studyId=${A}`)).status).to.equal(404);
    await ok(P.lead, 'GET', `/worklists/${queue('Worklist 2').worklistId}/records?studyId=${C}`);
  });

  it('follows the study when it is re-assigned under another status attribute', async () => {
    const c = (await ok(P.admin, 'GET', `/workflows/${id}/assignments`)).data.find((a) => a.studyId === C);
    await ok(P.admin, 'DELETE', `/workflows/${id}/assignments/${c.assignmentId}`, { changeReasonDetail: REASON });
    // Worklist 2 keeps its attribute and simply covers nobody now.
    expect((await myQueues()).find((q) => q.worklistName === 'Worklist 2').studies).to.deep.equal([]);
    expect(await worklist('Worklist 2')).to.include({ statusAttributeName: qcStatus });
    // Re-assigned under image's attribute, C joins Worklist 1 only.
    expect((await assign(C, imageStatus)).body.worklists).to.deep.equal(['Worklist 1']);
  });

  it('changes the status attribute in place while no record holds a status', async () => {
    const c = (await ok(P.admin, 'GET', `/workflows/${id}/assignments`)).data.find((a) => a.studyId === C);
    expect(c.recordCount).to.equal(0);
    const patch = (statusAttributeName) => call(P.admin, 'PATCH', `/workflows/${id}/assignments/${c.assignmentId}`,
      { statusAttributeName, changeReasonDetail: REASON });

    // Refused like a new assignment would be, and nothing changes.
    expect((await patch(imageStatus)).status).to.equal(400);
    expect((await patch(`it_nobody_${tag}`)).status).to.equal(400);

    const moved = await patch(qcStatus);
    expect(moved.status).to.equal(200);
    expect(moved.body).to.include({ assignmentId: c.assignmentId, statusAttributeName: qcStatus, previousStatusAttributeName: imageStatus });
    expect(moved.body.worklists).to.deep.equal(['Worklist 2']);

    // Same assignment, new attribute; the queues follow it.
    const after = (await ok(P.admin, 'GET', `/workflows/${id}/assignments`)).data.find((a) => a.studyId === C);
    expect(after).to.include({ assignmentId: c.assignmentId, statusAttributeName: qcStatus });
    const queues = await myQueues();
    expect(queues.find((q) => q.worklistName === 'Worklist 1').studies.map((s) => s.studyId)).to.deep.equal([A, B]);
    expect(queues.find((q) => q.worklistName === 'Worklist 2').studies.map((s) => s.studyId)).to.deep.equal([C]);
  });

  it('exports the status attribute with the worklist', async () => {
    const exported = await ok(P.admin, 'GET', `/workflows/${id}/export`);
    expect(exported.document.worklists.map((w) => w.statusAttributeName)).to.deep.equal([imageStatus, qcStatus]);
  });
});
