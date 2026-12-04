const { expect } = require('chai');
const doc = require('../../api/v2/services/workflow/workflowDocument');

const ctx = {
  knownRoles: new Set(['Image Reviewer', 'QC Lead', 'Analyst', 'Senior Analyst', 'Lab Tech']),
  isSupportedEntity: (e) => ['storage', 'case_sample'].includes(e),
  entityColumns: (e) => ({ storage: ['storage_object_id', 'file_path', 'created_by'], case_sample: ['sample_barcode', 'created_by'] }[e] || [])
};

/** The design doc's Single Image workflow (section 4), in document form. */
function sample() {
  return {
    workflowName: 'Single Image',
    entityName: 'storage',
    description: 'Image review',
    statuses: [
      { name: 'Selected', sequenceOrder: 1, isInitial: true },
      { name: 'QC Passed', sequenceOrder: 2 },
      { name: 'QC Failed', sequenceOrder: 3 },
      { name: 'Completed', sequenceOrder: 4, isFinal: true }
    ],
    transitions: [
      { name: 'Enter workflow', fromStatus: null, toStatus: 'Selected', roles: ['QC Lead'] },
      { name: 'Selected -> QC Pass', fromStatus: 'Selected', toStatus: 'QC Passed', roles: ['Image Reviewer'] },
      { name: 'Selected -> QC Fail', fromStatus: 'Selected', toStatus: 'QC Failed', roles: ['Image Reviewer'] },
      { name: 'QC Pass -> Complete', fromStatus: 'QC Passed', toStatus: 'Completed', requiresApproval: true, roles: ['Analyst'] }
    ],
    worklists: [{
      name: 'Image Reviewer Queue',
      statuses: ['Selected', 'QC Failed'],
      roles: ['Image Reviewer', 'QC Lead', 'Lab Tech'],
      fields: [
        { fieldSource: 'ENTITY_COLUMN', fieldName: 'file_path', displayName: 'File', isFilter: true },
        { fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'image_modality' },
        { fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'biopsy_site', isVisible: false, isFilter: true }
      ],
      filters: [
        // Segregation of duties: binds every role.
        { role: null, fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'qc_performed_by', operator: 'NOT_EQ', valueSource: 'CURRENT_USER_NAME' },
        // Role-scoped narrowing.
        { role: 'Image Reviewer', fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'assigned_reviewer', operator: 'EQ', valueSource: 'CURRENT_USER_NAME' },
        { role: 'Lab Tech', fieldSource: 'ENTITY_COLUMN', fieldName: 'created_by', operator: 'EQ', valueSource: 'CURRENT_USER_NAME' }
      ]
    }]
  };
}

/** Simulates what loadDocument returns after saving `body` (surrogate ids attached). */
function stored(body) {
  const d = doc.normalizeDocument(body);
  let id = 100;
  const withId = (x) => ({ ...x, id: id++ });
  return {
    workflowId: 1,
    workflowName: d.workflowName,
    entityName: d.entityName,
    description: d.description,
    statuses: d.statuses.map(({ newName, ...s }) => withId(s)),
    transitions: d.transitions.map(({ newName, ...t }) => withId(t)),
    worklists: d.worklists.map(({ newName, fields, filters, ...w }) =>
      ({ ...withId(w), fields: fields.map(withId), filters: filters.map(withId) }))
  };
}

const paths = (errs) => errs.map((e) => e.path);
const messages = (errs) => errs.map((e) => e.message).join('|');
const validate = (body) => doc.validateDocument(doc.normalizeDocument(body), ctx);

describe('workflowDocument', () => {
  describe('normalizeDocument', () => {
    it('defaults flags, order, visibility and filter role', () => {
      const d = doc.normalizeDocument(sample());
      expect(d.entityName).to.equal('storage');
      expect(d.statuses[1]).to.include({ isInitial: false, isFinal: false, sequenceOrder: 2 });
      expect(d.transitions[0].requiresApproval).to.equal(false);
      expect(d.worklists[0]).to.include({ worklistType: 'SYSTEM', isActive: true, handlerName: null });
      expect(d.worklists[0].fields[0]).to.deep.equal({
        fieldSource: 'ENTITY_COLUMN', fieldName: 'file_path', displayName: 'File', displayOrder: 1, isVisible: true, isFilter: true, isSortable: true, filterType: null
      });
      // Both flags default on: a field put on a worklist is wanted there, and
      // the studio's field picker has always added them that way.
      expect(d.worklists[0].fields[1]).to.include({ displayName: null, isVisible: true, isFilter: true });
      expect(d.worklists[0].fields[2]).to.include({ isVisible: false, isFilter: true });
      expect(d.worklists[0].filters[0].role).to.equal(null);
      expect(d.worklists[0].filters[1].role).to.equal('Image Reviewer');
    });

    it('treats a status stage as optional free text, blank or absent meaning none', () => {
      const body = sample();
      body.statuses[1].stage = '  Review  ';
      body.statuses[2].stage = '   ';
      const d = doc.normalizeDocument(body);
      expect(d.statuses.map((s) => s.stage)).to.deep.equal([null, 'Review', null, null]);
      // Free text: no vocabulary to be checked against.
      expect(doc.validateDocument(d, ctx)).to.deep.equal([]);
    });

    it('carries no entity below the workflow', () => {
      const body = sample();
      body.worklists[0].entityName = 'case_sample';
      body.worklists[0].fields[0].entityName = 'case_sample';
      const d = doc.normalizeDocument(body);
      expect(d.worklists[0]).to.not.have.property('entityName');
      expect(d.worklists[0].fields[0]).to.not.have.property('entityName');
      expect(d.worklists[0].fields[0]).to.not.have.property('studyId');
    });

    it('defaults worklist filters to none, blank display names to null and strips valueSource from a presence test', () => {
      const body = sample();
      body.worklists.push({ name: 'No filters' });
      body.worklists[0].fields[1].displayName = '   ';
      body.worklists[0].filters.push({ fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'qc_result', operator: 'IS_NOT_EMPTY', valueSource: 'CURRENT_USER_NAME' });
      body.worklists[0].filters.push({ role: '', fieldSource: 'ENTITY_COLUMN', fieldName: 'file_path', operator: 'EQ' });
      const d = doc.normalizeDocument(body);
      expect(d.worklists[1].filters).to.deep.equal([]);
      expect(d.worklists[0].fields[1].displayName).to.equal(null);
      expect(d.worklists[0].filters[3].valueSource).to.equal(null);
      expect(d.worklists[0].filters[4]).to.include({ role: null, valueSource: null });
    });

    it('trims a literal and keeps the column off every caller-bound source', () => {
      const body = sample();
      body.worklists[0].filters.push({ fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'site_code', operator: 'EQ', valueSource: 'LITERAL', valueLiteral: '  SITE-01  ' });
      body.worklists[0].filters.push({ fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'owner', operator: 'EQ', valueSource: 'CURRENT_USER_ID', valueLiteral: 'ignored' });
      const d = doc.normalizeDocument(body);
      expect(d.worklists[0].filters[0].valueLiteral).to.equal(null);
      expect(d.worklists[0].filters[3].valueLiteral).to.equal('SITE-01');
      expect(d.worklists[0].filters[4].valueLiteral).to.equal(null);
    });
  });

  describe('validateDocument', () => {
    it('accepts the sample workflow', () => {
      expect(validate(sample())).to.deep.equal([]);
    });

    it('requires a supported anchor entity on the workflow', () => {
      const missing = sample();
      delete missing.entityName;
      expect(paths(validate(missing))).to.include('entityName');
      const unsupported = sample();
      unsupported.entityName = 'batch';
      expect(messages(validate(unsupported))).to.match(/entity 'batch' is not supported/);
    });

    it('checks ENTITY_COLUMN fields and filters against the workflow entity', () => {
      const body = sample();
      body.entityName = 'case_sample';
      const p = paths(validate(body));
      // file_path is a storage column, created_by is valid on every entity.
      expect(p).to.include('worklists[0].fields[0].fieldName');
      expect(p).to.not.include('worklists[0].filters[2].fieldName');
      body.worklists[0].fields.push({ fieldSource: 'ENTITY_COLUMN', fieldName: 'password; drop table x' });
      expect(paths(validate(body))).to.include('worklists[0].fields[3].fieldName');
    });

    it('requires exactly one initial status', () => {
      const body = sample();
      body.statuses[1].isInitial = true;
      expect(paths(validate(body))).to.include('statuses');
    });

    it('rejects transitions and worklists referencing unknown statuses', () => {
      const body = sample();
      body.transitions[1].toStatus = 'Nope';
      body.worklists[0].statuses.push('Ghost');
      const p = paths(validate(body));
      expect(p).to.include('transitions[1].toStatus');
      expect(p).to.include('worklists[0].statuses[2]');
    });

    it('rejects unknown roles, duplicate edges and duplicate names', () => {
      const body = sample();
      body.transitions[0].roles = ['Janitor'];
      body.transitions.push({ name: 'Again', fromStatus: 'Selected', toStatus: 'QC Passed' });
      body.statuses.push({ name: 'Selected' });
      expect(messages(validate(body))).to.match(/unknown role 'Janitor'/).and.match(/duplicate transition 'Selected' -> 'QC Passed'/).and.match(/duplicate status 'Selected'/);
    });

    it('rejects a duplicate field by (fieldSource, fieldName)', () => {
      const body = sample();
      body.worklists[0].fields.push({ fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'image_modality', displayName: 'Again' });
      expect(messages(validate(body))).to.match(/duplicate field 'image_modality'/);
      // the same name from the other source is a different field
      body.worklists[0].fields.pop();
      body.worklists[0].fields.push({ fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'file_path' });
      expect(validate(body)).to.deep.equal([]);
    });

    it('checks CUSTOM handler rules', () => {
      const body = sample();
      // A handler is optional on CUSTOM and not checked against the registry:
      // only a field list on one, and a handler on a SYSTEM worklist, are wrong.
      body.worklists.push({ name: 'Custom', worklistType: 'CUSTOM', handlerName: 'missing', fields: [{ fieldSource: 'ENTITY_COLUMN', fieldName: 'file_path' }] });
      body.worklists.push({ name: 'Custom no handler', worklistType: 'CUSTOM' });
      body.worklists.push({ name: 'System with handler', handlerName: 'icareAssays' });
      const p = paths(validate(body));
      expect(p).to.include.members(['worklists[1].fields', 'worklists[3].handlerName']);
      expect(p).to.not.include('worklists[1].handlerName');
      expect(p.filter((x) => x.startsWith('worklists[2]'))).to.deep.equal([]);
    });

    it('rejects a filter with an unknown operator, value source or column', () => {
      const body = sample();
      body.worklists[0].filters.push({ fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'owner', operator: 'LIKE', valueSource: 'CURRENT_USER_NAME' });
      body.worklists[0].filters.push({ fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'owner', operator: 'EQ', valueSource: 'CURRENT_USER_EMAIL' });
      body.worklists[0].filters.push({ fieldSource: 'ENTITY_COLUMN', fieldName: 'nope; drop table x', operator: 'EQ', valueSource: 'CURRENT_USER_ID' });
      expect(paths(validate(body))).to.include.members([
        'worklists[0].filters[3].operator',
        'worklists[0].filters[4].valueSource',
        'worklists[0].filters[5].fieldName'
      ]);
    });

    it('accepts a literal predicate and refuses one with nothing to compare against', () => {
      const body = sample();
      body.worklists[0].filters.push({
        role: null, fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'site_code', operator: 'EQ', valueSource: 'LITERAL', valueLiteral: 'SITE-01'
      });
      expect(validate(body)).to.deep.equal([]);

      body.worklists[0].filters[3].valueLiteral = '   ';
      expect(paths(validate(body))).to.include('worklists[0].filters[3].valueLiteral');
    });

    it('refuses a literal value on a predicate bound to the caller', () => {
      // normalizeDocument drops it, so this is the already-normalised path the
      // importer and a hand-built document take.
      const normalized = doc.normalizeDocument(sample());
      normalized.worklists[0].filters[0].valueLiteral = 'SITE-01';
      expect(paths(doc.validateDocument(normalized, ctx))).to.include('worklists[0].filters[0].valueLiteral');
    });

    it('rejects an exclusion scoped to one role (ck_worklist_filter_not_eq_all_roles)', () => {
      const body = sample();
      body.worklists[0].filters[0].role = 'QC Lead';
      const errs = validate(body);
      expect(paths(errs)).to.include('worklists[0].filters[0].role');
      expect(messages(errs)).to.match(/NOT_EQ\) must apply to every role/);
    });

    it('rejects a filter for a role that cannot open the worklist, and an unknown role', () => {
      const body = sample();
      body.worklists[0].filters.push({ role: 'Analyst', fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'x', operator: 'EQ', valueSource: 'CURRENT_USER_NAME' });
      body.worklists[0].filters.push({ role: 'Janitor', fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'y', operator: 'IN', valueSource: 'CURRENT_USER_NAME' });
      const errs = validate(body);
      expect(messages(errs)).to.match(/role 'Analyst' cannot open this worklist/).and.match(/unknown role 'Janitor'/);
    });

    it('refuses a value source on a presence test and duplicate predicates per role', () => {
      const normalized = doc.normalizeDocument(sample());
      // normalizeDocument only clears valueSource when it sees IS_NOT_EMPTY, so
      // validation is what catches an already-normalised document carrying both.
      normalized.worklists[0].filters.push({ role: null, fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'qc_result', operator: 'IS_NOT_EMPTY', valueSource: 'CURRENT_USER_NAME' });
      normalized.worklists[0].filters.push({ role: 'Image Reviewer', fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'assigned_reviewer', operator: 'EQ', valueSource: 'CURRENT_USER_ID' });
      const errs = doc.validateDocument(normalized, ctx);
      expect(paths(errs)).to.include('worklists[0].filters[3].valueSource');
      expect(messages(errs)).to.match(/duplicate filter 'assigned_reviewer' EQ for Image Reviewer/);
    });

    it('treats the same predicate for two roles as two filters', () => {
      const body = sample();
      body.worklists[0].filters.push({ role: 'QC Lead', fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'assigned_reviewer', operator: 'EQ', valueSource: 'CURRENT_USER_NAME' });
      expect(validate(body)).to.deep.equal([]);
    });

    it('keeps filters off CUSTOM worklists, whose handler owns its predicates', () => {
      const body = sample();
      body.worklists.push({
        name: 'Custom', worklistType: 'CUSTOM', handlerName: 'icareAssays',
        filters: [{ fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'owner', operator: 'EQ', valueSource: 'CURRENT_USER_NAME' }]
      });
      expect(paths(validate(body))).to.include('worklists[1].filters');
    });

    it('lets references use the renamed status name', () => {
      const body = sample();
      body.statuses[0].newName = 'Shortlisted';
      body.transitions[0].toStatus = 'Shortlisted';
      body.transitions[1].fromStatus = 'Shortlisted';
      body.transitions[2].fromStatus = 'Shortlisted';
      body.worklists[0].statuses = ['Shortlisted', 'QC Failed'];
      expect(validate(body)).to.deep.equal([]);
    });
  });

  describe('validateForDeploy', () => {
    it('requires an assignment, and a status and role on every worklist', () => {
      const d = doc.normalizeDocument(sample());
      d.worklists[0].roles = [];
      d.worklists[0].statuses = [];
      expect(paths(doc.validateForDeploy(d, [{ studyId: 3 }]))).to.include.members(['worklists[0].roles', 'worklists[0].statuses']);
      expect(doc.validateForDeploy(doc.normalizeDocument(sample()), [{ studyId: 3 }])).to.deep.equal([]);
      expect(paths(doc.validateForDeploy(doc.normalizeDocument(sample()), []))).to.include('assignments');
    });
  });

  describe('planChanges', () => {
    it('is empty when nothing changed', () => {
      expect(doc.isEmptyPlan(doc.planChanges(stored(sample()), doc.normalizeDocument(sample())))).to.equal(true);
    });

    it('creates everything from an empty workflow', () => {
      const empty = { workflowName: 'Single Image', entityName: 'storage', description: 'Image review', statuses: [], transitions: [], worklists: [] };
      const plan = doc.planChanges(empty, doc.normalizeDocument(sample()));
      expect(plan.statuses.insert).to.have.length(4);
      expect(plan.transitions.insert).to.have.length(4);
      expect(plan.transitions.roles.find((r) => r.transition === 'QC Pass -> Complete').add).to.deep.equal(['Analyst']);
      expect(plan.worklists.insert).to.have.length(1);
      expect(plan.worklists.fields[0].insert).to.have.length(3);
      expect(plan.worklists.filters[0].insert.map((f) => f.role)).to.deep.equal([null, 'Image Reviewer', 'Lab Tech']);
      expect(plan.workflow).to.equal(null);
    });

    it('updates a status in place when only its stage changes', () => {
      const current = stored(sample());
      const next = sample();
      next.statuses[1].stage = 'Review';
      const plan = doc.planChanges(current, doc.normalizeDocument(next));
      expect(plan.statuses.update).to.have.length(1);
      expect(plan.statuses.update[0]).to.include({ id: current.statuses[1].id, name: 'QC Passed', stage: 'Review' });
      // Clearing it is a change back the other way, not a no-op.
      const cleared = doc.planChanges(stored(next), doc.normalizeDocument(sample()));
      expect(cleared.statuses.update[0]).to.include({ stage: null });
    });

    it('plans a header change when the entity changes', () => {
      const next = sample();
      next.entityName = 'case_sample';
      const plan = doc.planChanges(stored(sample()), doc.normalizeDocument(next));
      expect(plan.workflow).to.deep.equal({ workflowName: 'Single Image', entityName: 'case_sample', description: 'Image review' });
    });

    it('renames a status in place without touching transitions that follow it', () => {
      const current = stored(sample());
      const next = sample();
      next.statuses[0].newName = 'Shortlisted';
      next.transitions[0].toStatus = 'Shortlisted';
      next.transitions[1].fromStatus = 'Shortlisted';
      next.transitions[2].fromStatus = 'Shortlisted';
      next.worklists[0].statuses = ['Shortlisted', 'QC Failed'];
      const plan = doc.planChanges(current, doc.normalizeDocument(next));
      expect(plan.statuses.update).to.have.length(1);
      expect(plan.statuses.update[0]).to.include({ id: current.statuses[0].id, name: 'Shortlisted' });
      expect(plan.statuses.insert).to.deep.equal([]);
      expect(plan.statuses.remove).to.deep.equal([]);
      expect(plan.transitions.update).to.deep.equal([]);
      expect(plan.worklists.statuses).to.deep.equal([]);
    });

    it('diffs removals, role sets and fields by natural key', () => {
      const current = stored(sample());
      const next = sample();
      next.statuses = next.statuses.filter((s) => s.name !== 'QC Failed');
      next.transitions = next.transitions.filter((t) => t.toStatus !== 'QC Failed');
      next.transitions[1].roles = ['Image Reviewer', 'Analyst'];
      next.worklists[0].statuses = ['Selected'];
      next.worklists[0].fields[0].displayName = 'Path';
      next.worklists[0].fields.splice(1, 1);
      next.worklists[0].fields.push({ fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'scan_date' });
      const plan = doc.planChanges(current, doc.normalizeDocument(next));

      expect(plan.statuses.remove.map((s) => s.name)).to.deep.equal(['QC Failed']);
      expect(plan.transitions.remove.map((t) => t.name)).to.deep.equal(['Selected -> QC Fail']);
      expect(plan.transitions.roles).to.deep.equal([{ transition: 'Selected -> QC Pass', transitionId: current.transitions[1].id, add: ['Analyst'], remove: [] }]);
      const f = plan.worklists.fields[0];
      expect(f.insert.map((x) => x.fieldName)).to.deep.equal(['scan_date']);
      expect(f.remove.map((x) => x.fieldName)).to.deep.equal(['image_modality']);
      expect(f.update.find((x) => x.fieldName === 'file_path').displayName).to.equal('Path');
      // displayOrder defaults to position, so the field after the removed one moves up
      expect(f.update.find((x) => x.fieldName === 'biopsy_site').displayOrder).to.equal(2);
    });

    it('updates a field in place when only its visibility changes', () => {
      const current = stored(sample());
      const next = sample();
      next.worklists[0].fields[2].isVisible = true;
      const f = doc.planChanges(current, doc.normalizeDocument(next)).worklists.fields[0];
      expect(f.insert).to.deep.equal([]);
      expect(f.remove).to.deep.equal([]);
      expect(f.update).to.have.length(1);
      expect(f.update[0]).to.include({ id: current.worklists[0].fields[2].id, fieldName: 'biopsy_site', isVisible: true });
    });

    it('diffs filters by role, source, name and operator, updating only the value source', () => {
      const current = stored(sample());
      const next = sample();
      // same predicate, different binding -> update
      next.worklists[0].filters[1].valueSource = 'CURRENT_USER_FULLNAME';
      // the same predicate for another role -> insert
      next.worklists[0].filters.push({ role: 'QC Lead', fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'assigned_reviewer', operator: 'EQ', valueSource: 'CURRENT_USER_NAME' });
      // re-scoping a predicate to every role is a different predicate -> remove + insert
      next.worklists[0].filters[2].role = null;
      const x = doc.planChanges(current, doc.normalizeDocument(next)).worklists.filters[0];
      expect(x.update).to.have.length(1);
      expect(x.update[0]).to.include({ id: current.worklists[0].filters[1].id, valueSource: 'CURRENT_USER_FULLNAME' });
      expect(x.insert.map((f) => [f.role, f.fieldName])).to.deep.equal([[null, 'created_by'], ['QC Lead', 'assigned_reviewer']]);
      expect(x.remove.map((f) => [f.role, f.fieldName])).to.deep.equal([['Lab Tech', 'created_by']]);
    });

    it('removes a dropped filter and reports an unchanged document as empty', () => {
      const current = stored(sample());
      const next = sample();
      next.worklists[0].filters = [];
      const plan = doc.planChanges(current, doc.normalizeDocument(next));
      expect(plan.worklists.filters[0].remove.map((f) => f.fieldName)).to.deep.equal(['qc_performed_by', 'assigned_reviewer', 'created_by']);
      expect(doc.isEmptyPlan(plan)).to.equal(false);
    });
  });

  describe('worklistTypeChanges', () => {
    it('reports a stored worklist that changes type, under its final name', () => {
      const current = stored(sample());
      const next = sample();
      next.worklists[0].newName = 'Renamed queue';
      next.worklists[0].worklistType = 'CUSTOM';
      next.worklists[0].fields = [];
      next.worklists[0].filters = [];

      expect(doc.worklistTypeChanges(current, doc.normalizeDocument(next))).to.deep.equal([
        { worklist: 'Renamed queue', from: 'SYSTEM', to: 'CUSTOM' }
      ]);
    });

    it('says nothing about an unchanged type, or a worklist being added', () => {
      const current = stored(sample());
      const next = sample();
      next.worklists.push({ name: 'Custom', worklistType: 'CUSTOM', statuses: ['Selected'], roles: ['Analyst'] });

      expect(doc.worklistTypeChanges(current, doc.normalizeDocument(next))).to.deep.equal([]);
      expect(doc.worklistTypeChanges({ worklists: [] }, doc.normalizeDocument(sample()))).to.deep.equal([]);
    });
  });

  describe('portability', () => {
    it('exports with the entity and without ids, keeping fields and role-scoped filters', () => {
      const portable = doc.toPortable(stored(sample()));
      expect(JSON.stringify(portable)).to.not.match(/"id":/);
      expect(portable.entityName).to.equal('storage');
      expect(portable.worklists[0]).to.not.have.property('entityName');
      expect(portable.worklists[0].fields[2]).to.deep.equal({
        fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'biopsy_site', displayName: null, displayOrder: 3, isVisible: false, isFilter: true, isSortable: true, filterType: null
      });
      // Filters port as-is: dropping them would relax a control on import.
      expect(portable.worklists[0].filters.map((f) => f.role)).to.deep.equal([null, 'Image Reviewer', 'Lab Tech']);
      // A round trip is a no-op.
      expect(doc.isEmptyPlan(doc.planChanges(stored(sample()), doc.normalizeDocument(portable)))).to.equal(true);
    });

    it('ports the stage of every status', () => {
      const body = sample();
      body.statuses[1].stage = 'Review';
      const portable = doc.toPortable(stored(body));
      expect(portable.statuses.map((s) => s.stage)).to.deep.equal([null, 'Review', null, null]);
      expect(doc.isEmptyPlan(doc.planChanges(stored(body), doc.normalizeDocument(portable)))).to.equal(true);
    });

    it('maps roles on import, including filter roles', () => {
      const mapped = doc.applyRoleMapping(doc.normalizeDocument(sample()), { 'Image Reviewer': 'Imaging QC' });
      expect(doc.referencedRoles(mapped)).to.have.members(['Imaging QC', 'QC Lead', 'Lab Tech', 'Analyst']);
      expect(mapped.worklists[0].filters.map((f) => f.role)).to.deep.equal([null, 'Imaging QC', 'Lab Tech']);
    });
  });
});
