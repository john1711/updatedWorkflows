import { describe, expect, it } from 'vitest';

import {
  addWorklist, assignedStatusAttributes, statusAttributeForNewWorklist,
  coveredStudies, setWorklistStatusAttribute, statusAttributeMismatches, statusAttributesInUse,
  toDraft, toPayload, toPortable, validateDraft, worklistsForStatusAttribute,
  type DraftDocument, type ScopeStudy,
} from '../document';
import type { WorkflowDocument } from '../types';

/*
 * The studio's mirror of "one status attribute per worklist". Studies A and B
 * keep status in image_status, study C in qc_status.
 */

const STUDIES: ScopeStudy[] = [
  { studyId: 1, label: 'Study A', statusAttributeName: 'image_status' },
  { studyId: 2, label: 'Study B', statusAttributeName: 'image_status' },
  { studyId: 3, label: 'Study C', statusAttributeName: 'qc_status' },
];

const readsStatus = (attribute: string) => ({
  fields: [{
    fieldSource: 'ENTITY_ATTRIBUTE' as const, fieldName: attribute, displayName: null, displayOrder: 1,
    isVisible: true, isFilter: false, isSortable: true, filterType: null,
  }],
  filters: [],
});

function loaded(worklists: Array<Record<string, unknown>>): WorkflowDocument {
  return {
    workflowId: 1, workflowName: 'W', entityName: 'storage', description: null, workflowState: 'Draft', version: 1,
    dateCreated: '', createdBy: null, dateModified: null, modifiedBy: null,
    statuses: [{ name: 'Open', stage: null, sequenceOrder: 1, isInitial: true, isFinal: false }],
    transitions: [],
    worklists: worklists.map((w) => ({
      worklistType: 'SYSTEM', handlerName: null, isActive: true, statuses: ['Open'], roles: ['QC Lead'],
      fields: [], filters: [], ...w,
    })) as unknown as WorkflowDocument['worklists'],
    inUseCounts: { statuses: {}, autoEntered: {}, transitions: {}, worklists: {}, byAssignment: [] },
  };
}

const validate = (draft: DraftDocument) => validateDraft(draft, {
  assignedStudies: { studies: STUDIES, defines: () => true },
});

describe('one status attribute per worklist (studio)', () => {
  it('reads a document without one as null (every study), and always sends it', () => {
    const draft = toDraft(loaded([{ name: 'Q' }]));
    expect(draft.worklists[0].statusAttributeName).toBeNull();
    expect(toPayload(draft, 'x').worklists[0].statusAttributeName).toBeNull();
  });

  it('sets, sends and exports the status attribute', () => {
    const draft = setWorklistStatusAttribute(toDraft(loaded([{ name: 'Q' }])), 0, 'qc_status');
    expect(toPayload(draft, 'x').worklists[0].statusAttributeName).toBe('qc_status');
    expect(toPortable(draft).worklists[0].statusAttributeName).toBe('qc_status');
    expect(setWorklistStatusAttribute(draft, 0, null).worklists[0].statusAttributeName).toBeNull();
  });

  it('covers the studies using its status attribute, or all when it names none', () => {
    expect(coveredStudies({ statusAttributeName: null }, STUDIES)).toHaveLength(3);
    expect(coveredStudies({ statusAttributeName: 'image_status' }, STUDIES).map((s) => s.label)).toEqual(['Study A', 'Study B']);
    expect(coveredStudies({ statusAttributeName: 'consent_status' }, STUDIES)).toEqual([]);
  });

  it('says which worklists a study lands in', () => {
    const worklists = [
      { name: 'Worklist 1', statusAttributeName: 'image_status' },
      { name: 'Worklist 2', statusAttributeName: 'qc_status' },
    ];
    expect(worklistsForStatusAttribute(worklists, 'qc_status')).toEqual(['Worklist 2']);
    expect(worklistsForStatusAttribute([...worklists, { name: 'All', statusAttributeName: null }], 'qc_status'))
      .toEqual(['Worklist 2', 'All']);
    expect(statusAttributesInUse([{ statusAttributeName: 'consent_status' }], STUDIES))
      .toEqual(['consent_status', 'image_status', 'qc_status']);
  });

  it('starts a new worklist on an assigned status attribute, preferring one no worklist covers', () => {
    expect(assignedStatusAttributes(STUDIES)).toEqual(['image_status', 'qc_status']);
    expect(statusAttributeForNewWorklist([], [])).toBeNull();
    expect(statusAttributeForNewWorklist([], STUDIES)).toBe('image_status');
    expect(statusAttributeForNewWorklist([{ statusAttributeName: 'image_status' }], STUDIES)).toBe('qc_status');
    expect(statusAttributeForNewWorklist([{ statusAttributeName: null }], STUDIES)).toBe('image_status');
    const draft = addWorklist(toDraft(loaded([])), 'qc_status');
    expect(draft.worklists[0].statusAttributeName).toBe('qc_status');
    expect(addWorklist(toDraft(loaded([]))).worklists[0].statusAttributeName).toBeNull();
  });

  it('lets each worklist read its own status attribute', () => {
    const draft = toDraft(loaded([
      { name: 'Worklist 1', ...readsStatus('image_status'), statusAttributeName: 'image_status' },
      { name: 'Worklist 2', ...readsStatus('qc_status'), statusAttributeName: 'qc_status' },
    ]));
    expect(statusAttributeMismatches(draft.worklists, STUDIES)).toEqual([]);
    expect(validate(draft)).toEqual([]);
  });

  it('refuses a worklist reading another status attribute than its own, on the field that does', () => {
    const draft = toDraft(loaded([{ name: 'Worklist 1', ...readsStatus('qc_status'), statusAttributeName: 'image_status' }]));
    expect(statusAttributeMismatches(draft.worklists, STUDIES)).toEqual([{
      worklistIndex: 0, worklist: 'Worklist 1', worklistStatusAttribute: 'image_status', attributeName: 'qc_status', studies: [],
    }]);
    expect(validate(draft).map((e) => e.path)).toContain('worklists[0].fields[0].fieldName');
  });

  it('refuses a worklist naming none that reads a status attribute only some studies use', () => {
    const draft = toDraft(loaded([{ name: 'Worklist 1', ...readsStatus('image_status') }]));
    const [m] = statusAttributeMismatches(draft.worklists, STUDIES);
    expect(m).toMatchObject({ worklist: 'Worklist 1', worklistStatusAttribute: null, attributeName: 'image_status' });
    expect(m.studies.map((s) => s.label)).toEqual(['Study C']);
    expect(validate(draft).map((e) => e.path)).toContain('worklists[0].fields[0].fieldName');
  });

  it('only checks attribute availability in the studies a worklist covers', () => {
    const draft = toDraft(loaded([
      { name: 'Q', ...readsStatus('tumor_stage'), statusAttributeName: 'qc_status' },
    ]));
    // Only study C (qc_status) defines tumor_stage; A and B are not covered.
    const errs = validateDraft(draft, { assignedStudies: { studies: STUDIES, defines: (studyId) => studyId === 3 } });
    expect(errs).toEqual([]);
  });
});
