const { expect } = require('chai');
const doc = require('../../api/v2/services/workflow/workflowDocument');

/*
 * A worklist works with one status attribute (worklist.status_attribute_name)
 * and covers exactly the assigned studies that keep their status in it; null
 * covers every study, as before the column existed. STATUS_ATTRIBUTE_MISMATCH
 * keeps a worklist from reading any other status attribute.
 *
 * The running example: workflow A over studies A and B (image_status) and C
 * (qc_status).
 */

const ctx = {
  knownRoles: new Set(['Image Reviewer']),
  isSupportedEntity: (e) => e === 'storage',
  entityColumns: () => ['storage_object_id', 'created_by']
};

const ASSIGNMENTS = [
  { studyId: 1, studyName: 'Study A', statusAttributeName: 'image_status' },
  { studyId: 2, studyName: 'Study B', statusAttributeName: 'image_status' },
  { studyId: 3, studyName: 'Study C', statusAttributeName: 'qc_status' }
];

function worklist(name, extra = {}) {
  return {
    name,
    statuses: ['Selected'],
    roles: ['Image Reviewer'],
    fields: [{ fieldSource: 'ENTITY_COLUMN', fieldName: 'created_by' }],
    filters: [],
    ...extra
  };
}

const readsStatus = (attribute) => ({
  fields: [{ fieldSource: 'ENTITY_ATTRIBUTE', fieldName: attribute }],
  filters: [{ role: null, fieldSource: 'ENTITY_ATTRIBUTE', fieldName: attribute, operator: 'EQ', valueSource: 'LITERAL', valueLiteral: '7' }]
});

function body(worklists) {
  return {
    workflowName: 'Workflow A',
    entityName: 'storage',
    statuses: [{ name: 'Selected', sequenceOrder: 1, isInitial: true }],
    transitions: [],
    worklists
  };
}

/** What loadDocument returns: surrogate ids and a resolved status attribute on every worklist. */
function stored(raw) {
  const d = doc.normalizeDocument(raw);
  let id = 100;
  const withId = (x) => ({ ...x, id: id++ });
  return {
    workflowId: 1,
    workflowName: d.workflowName,
    entityName: d.entityName,
    description: d.description,
    statuses: d.statuses.map(({ newName, ...s }) => withId(s)),
    transitions: d.transitions.map(({ newName, ...t }) => withId(t)),
    worklists: d.worklists.map(({ newName, fields, filters, ...w }) => ({
      ...withId(w),
      statusAttributeName: w.statusAttributeName || null,
      fields: fields.map(withId),
      filters: filters.map(withId)
    }))
  };
}

const next = (raw, current) => doc.inheritStatusAttribute(current, doc.normalizeDocument(raw));

describe('worklist status attribute', () => {
  describe('normalize + inheritStatusAttribute', () => {
    it('leaves it undefined when the client did not send it', () => {
      expect(doc.normalizeDocument(body([worklist('Q')])).worklists[0].statusAttributeName).to.equal(undefined);
    });

    it('a new worklist without one works with every study (null)', () => {
      expect(next(body([worklist('Q')]), null).worklists[0].statusAttributeName).to.equal(null);
    });

    it('a saved worklist sent without one keeps the stored one (older clients cannot reset it)', () => {
      const current = stored(body([worklist('Q', { statusAttributeName: 'qc_status' })]));
      expect(next(body([worklist('Q')]), current).worklists[0].statusAttributeName).to.equal('qc_status');
    });

    it('an explicit null clears it, and a blank reads as null', () => {
      const current = stored(body([worklist('Q', { statusAttributeName: 'qc_status' })]));
      expect(next(body([worklist('Q', { statusAttributeName: null })]), current).worklists[0].statusAttributeName).to.equal(null);
      expect(doc.normalizeDocument(body([worklist('Q', { statusAttributeName: '  ' })])).worklists[0].statusAttributeName).to.equal(null);
    });
  });

  describe('assignmentsInScope', () => {
    it('covers the studies using the worklist\'s status attribute, or all when it names none', () => {
      expect(doc.assignmentsInScope({ statusAttributeName: null }, ASSIGNMENTS)).to.have.length(3);
      expect(doc.assignmentsInScope({ statusAttributeName: 'image_status' }, ASSIGNMENTS).map((a) => a.studyId)).to.deep.equal([1, 2]);
      expect(doc.assignmentsInScope({ statusAttributeName: 'qc_status' }, ASSIGNMENTS).map((a) => a.studyId)).to.deep.equal([3]);
      expect(doc.assignmentsInScope({ statusAttributeName: 'consent_status' }, ASSIGNMENTS)).to.deep.equal([]);
    });
  });

  describe('validation', () => {
    it('accepts a status attribute or none', () => {
      const d = next(body([worklist('Q1', { statusAttributeName: 'image_status' }), worklist('Q2')]), null);
      expect(doc.validateDocument(d, ctx)).to.deep.equal([]);
    });

    it('rejects a status attribute that is not a string', () => {
      const d = next(body([worklist('Q', { statusAttributeName: 7 })]), null);
      expect(doc.validateDocument(d, ctx).map((e) => e.path)).to.include('worklists[0].statusAttributeName');
    });
  });

  describe('statusAttributeMismatches', () => {
    const check = (worklists) => doc.statusAttributeMismatches(next(body(worklists), null), ASSIGNMENTS);

    it('is empty when no worklist reads a status attribute (mixed names are fine)', () => {
      expect(check([worklist('Q', { fields: [{ fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'image_modality' }] })])).to.deep.equal([]);
    });

    it('lets a worklist read its own status attribute', () => {
      expect(check([
        worklist('Worklist 1', { ...readsStatus('image_status'), statusAttributeName: 'image_status' }),
        worklist('Worklist 2', { ...readsStatus('qc_status'), statusAttributeName: 'qc_status' })
      ])).to.deep.equal([]);
    });

    it('refuses a worklist reading another status attribute than its own', () => {
      const out = check([worklist('Worklist 1', { ...readsStatus('qc_status'), statusAttributeName: 'image_status' })]);
      expect(out).to.deep.equal([{ worklist: 'Worklist 1', worklistStatusAttribute: 'image_status', attributeName: 'qc_status', studies: [] }]);
    });

    it('refuses a worklist naming none that reads a status attribute not every study uses', () => {
      const out = check([worklist('Worklist 1', readsStatus('image_status'))]);
      expect(out).to.have.length(1);
      expect(out[0]).to.include({ worklist: 'Worklist 1', worklistStatusAttribute: null, attributeName: 'image_status' });
      expect(out[0].studies).to.deep.equal([{ studyId: 3, studyName: 'Study C', statusAttributeName: 'qc_status' }]);
    });

    it('counts another worklist\'s status attribute as one, even before any study uses it', () => {
      const out = doc.statusAttributeMismatches(next(body([
        worklist('Worklist 1', { ...readsStatus('consent_status'), statusAttributeName: 'image_status' }),
        worklist('Worklist 3', { statusAttributeName: 'consent_status' })
      ]), null), ASSIGNMENTS);
      expect(out.map((m) => m.attributeName)).to.deep.equal(['consent_status']);
    });

    it('counts a row filter alone, but not a CUSTOM worklist\'s (its handler owns its predicates)', () => {
      const filterOnly = { filters: readsStatus('image_status').filters };
      expect(check([worklist('Q', filterOnly)])).to.have.length(1);
      expect(check([worklist('Q', { ...filterOnly, worklistType: 'CUSTOM', handlerName: 'x', fields: [] })])).to.deep.equal([]);
    });

    it('describes each mismatch in one sentence', () => {
      expect(doc.describeStatusAttributeMismatches(check([
        worklist('Worklist 1', { ...readsStatus('qc_status'), statusAttributeName: 'image_status' })
      ]))).to.equal("worklist 'Worklist 1' works with status attribute 'image_status', so it cannot read the status attribute 'qc_status'");
    });
  });

  describe('planChanges', () => {
    it('is empty when the status attribute did not change, or a client sent none', () => {
      const current = stored(body([worklist('Q', { statusAttributeName: 'image_status' })]));
      expect(doc.isEmptyPlan(doc.planChanges(current, next(body([worklist('Q', { statusAttributeName: 'image_status' })]), current)))).to.equal(true);
      expect(doc.isEmptyPlan(doc.planChanges(current, next(body([worklist('Q')]), current)))).to.equal(true);
    });

    it('updates the worklist header when it changes', () => {
      const current = stored(body([worklist('Q')]));
      const plan = doc.planChanges(current, next(body([worklist('Q', { statusAttributeName: 'qc_status' })]), current));
      expect(plan.worklists.update).to.have.length(1);
      expect(plan.worklists.update[0].statusAttributeName).to.equal('qc_status');
    });

    it('inserts a new worklist with its status attribute', () => {
      const plan = doc.planChanges(stored(body([])), next(body([worklist('Q', { statusAttributeName: 'qc_status' })]), null));
      expect(plan.worklists.insert[0].statusAttributeName).to.equal('qc_status');
    });
  });

  describe('studies first: STATUS_ATTRIBUTE_NOT_ASSIGNED', () => {
    it('refuses a new worklist with a status attribute no assigned study uses', () => {
      const current = stored(body([]));
      const draft = next(body([worklist('Q', { statusAttributeName: 'consent_status' })]), current);
      expect(doc.unassignedStatusAttributes(current, draft, ASSIGNMENTS))
        .to.deep.equal([{ worklist: 'Q', statusAttributeName: 'consent_status' }]);
      expect(doc.unassignedStatusAttributes(current, draft, [])).to.have.length(1);
    });

    it('accepts one an assigned study uses, and none at all', () => {
      const current = stored(body([]));
      const draft = next(body([
        worklist('Q1', { statusAttributeName: 'qc_status' }),
        worklist('Q2', { statusAttributeName: null })
      ]), current);
      expect(doc.unassignedStatusAttributes(current, draft, ASSIGNMENTS)).to.deep.equal([]);
    });

    it('refuses changing to an unassigned one, but leaves a stored one alone', () => {
      const current = stored(body([worklist('Q', { statusAttributeName: 'consent_status' })]));
      const kept = next(body([worklist('Q')]), current);
      expect(doc.unassignedStatusAttributes(current, kept, ASSIGNMENTS)).to.deep.equal([]);
      const changed = next(body([worklist('Q', { statusAttributeName: 'other_status' })]), current);
      expect(doc.unassignedStatusAttributes(current, changed, ASSIGNMENTS)).to.have.length(1);
    });
  });

  describe('portability', () => {
    it('exports the status attribute: it is a name, so it ports', () => {
      const portable = doc.toPortable(stored(body([worklist('Q', { statusAttributeName: 'qc_status' })])));
      expect(portable.worklists[0].statusAttributeName).to.equal('qc_status');
    });
  });
});
