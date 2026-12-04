import { describe, expect, it } from 'vitest';

import { addWorklist, toDraft, type DraftDocument, type ScopeStudy } from '../document';
import { routingFlow } from '../routing-flow';
import type { WorkflowDocument } from '../types';

/* Studies A and B keep status in image_status, study C in qc_status. */
const STUDIES: ScopeStudy[] = [
  { studyId: 1, label: 'Study A', statusAttributeName: 'image_status' },
  { studyId: 2, label: 'Study B', statusAttributeName: 'image_status' },
  { studyId: 3, label: 'Study C', statusAttributeName: 'qc_status' },
];

function draft(worklists: Array<Record<string, unknown>> = []): DraftDocument {
  return toDraft({
    workflowId: 1, workflowName: 'W', entityName: 'storage', description: null, workflowState: 'Draft', version: 1,
    dateCreated: '', createdBy: null, dateModified: null, modifiedBy: null,
    statuses: [{ name: 'Open', stage: null, sequenceOrder: 1, isInitial: true, isFinal: false }],
    transitions: [],
    worklists: worklists.map((w) => ({
      worklistType: 'SYSTEM', handlerName: null, isActive: true, statuses: ['Open'], roles: ['QC Lead'],
      fields: [], filters: [], statusAttributeName: null, ...w,
    })) as unknown as WorkflowDocument['worklists'],
    inUseCounts: { statuses: {}, autoEntered: {}, transitions: {}, worklists: {}, byAssignment: [] },
  });
}

describe('routing flow', () => {
  it('starts by asking for a study', () => {
    const flow = routingFlow([], []);
    expect(flow.next).toEqual({ kind: 'assign' });
    expect(flow.stages).toEqual({ studies: 'current', worklists: 'todo', setup: 'todo' });
    expect(flow.groups).toEqual([]);
  });

  it('groups the studies by status attribute and asks for a worklist for the first group without one', () => {
    const flow = routingFlow(draft([{ name: 'Images', statusAttributeName: 'image_status' }]).worklists, STUDIES);
    expect(flow.groups.map((g) => [g.statusAttributeName, g.studies.map((s) => s.label), g.worklists.map((w) => w.name)]))
      .toEqual([['image_status', ['Study A', 'Study B'], ['Images']], ['qc_status', ['Study C'], []]]);
    expect(flow.next).toMatchObject({ kind: 'create', statusAttributeName: 'qc_status' });
    expect(flow.stages.studies).toBe('done');
    expect(flow.stages.worklists).toBe('current');
    expect(flow.coveredGroups).toBe(1);
  });

  it('then asks to set up a worklist with no statuses or roles', () => {
    const d = addWorklist(draft([{ name: 'Images', statusAttributeName: 'image_status' }]), 'qc_status');
    const flow = routingFlow(d.worklists, STUDIES);
    expect(flow.next).toEqual({ kind: 'setup', index: 1, name: 'New worklist', missing: ['statuses', 'roles'] });
    expect(flow.stages).toEqual({ studies: 'done', worklists: 'done', setup: 'current' });
    expect(flow.groups[1].worklists[0]).toMatchObject({ name: 'New worklist', isNew: true, ready: false });
  });

  it('is done when every group has a set-up worklist; one naming none covers every group', () => {
    const flow = routingFlow(draft([{ name: 'All' }]).worklists, STUDIES);
    expect(flow.next).toEqual({ kind: 'done' });
    expect(flow.groups.every((g) => g.worklists[0]?.coversAll)).toBe(true);
    expect(flow.stages).toEqual({ studies: 'done', worklists: 'done', setup: 'done' });
  });

  it('lists worklists whose status attribute no assigned study uses as idle', () => {
    const flow = routingFlow(draft([{ name: 'Old', statusAttributeName: 'consent_status' }]).worklists, STUDIES);
    expect(flow.idle.map((w) => w.name)).toEqual(['Old']);
  });
});
