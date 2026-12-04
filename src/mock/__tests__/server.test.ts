import { beforeEach, describe, expect, it } from 'vitest';

import type { WorkflowDocument } from '@/features/workflows/types';
import type { QueueRow, RecordsResponse, TransitionResponse } from '@/features/worklists/types';

import { getDb, resetMockDb } from '../db';
import { handle, MockHttpError } from '../server';

/**
 * Drives the mock through the design doc's §4 walk-through, so the demo the
 * UI runs against behaves the way the schema says it should.
 */

const ADMIN = { userName: 'admin@indx.ai', roleId: 1 };
const REVIEWER = { userName: 'rita.reviewer', roleId: 3 };
const ANALYST = { userName: 'ana.analyst', roleId: 4 };
const QC_LEAD = { userName: 'quinn.lead', roleId: 5 };
const SENIOR = { userName: 'sam.senior', roleId: 6 };
const LAB_TECH = { userName: 'lee.tech', roleId: 7 };

type User = { userName: string; roleId: number };

function call(user: User, method: string, url: string, body: Record<string, unknown> = {}) {
  const [path, search = ''] = url.split('?');
  return handle({ method, path, query: new URLSearchParams(search), body, user }).data;
}

function failure(user: User, method: string, url: string, body: Record<string, unknown> = {}) {
  try {
    call(user, method, url, body);
  } catch (err) {
    if (err instanceof MockHttpError) {
      const description = (err.body as { description: unknown }).description;
      const code = typeof description === 'object' ? (description as { data: { code: string } }).data.code : null;
      return { status: err.status, code, description };
    }
    throw err;
  }
  throw new Error(`${method} ${url} did not fail`);
}

const records = (user: User, worklistId: number, studyId: number, extra = '') =>
  call(user, 'GET', `/worklists/${worklistId}/records?studyId=${studyId}&count=500${extra}`) as RecordsResponse;

const recordRow = (id: number) => getDb().records.storage.find((r) => r.id === id)!;

beforeEach(() => resetMockDb());

describe('runtime: access, scope, queue, row filters (§4)', () => {
  it('shows an Image Reviewer only Selected / QC Failed images assigned to them', () => {
    const rows = records(REVIEWER, 1, 3).data;
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(['Selected', 'QC Failed']).toContain(row.status.name);
      expect(recordRow(row.recordId).attrs.assigned_reviewer).toBe('rita.reviewer');
    }
  });

  it('shows the QC Lead the whole queue, unnarrowed', () => {
    const lead = records(QC_LEAD, 1, 3);
    expect(lead.totalCount).toBeGreaterThan(records(REVIEWER, 1, 3).totalCount);
    expect((call(QC_LEAD, 'GET', '/worklists/1?studyId=3') as { narrowedBy: string[] }).narrowedBy).toEqual([]);
  });

  it('shows a Lab Tech only what they uploaded, with no transitions to run', () => {
    const rows = records(LAB_TECH, 1, 3).data;
    for (const row of rows) expect(recordRow(row.recordId).columns.created_by).toBe('lee.tech');
    expect((call(LAB_TECH, 'GET', '/worklists/1?studyId=3') as { transitions: unknown[] }).transitions).toEqual([]);
  });

  it('applies segregation of duties and role-scoped narrowing to the Analyst queue', () => {
    for (const studyId of [3, 5, 9]) {
      for (const row of records(ANALYST, 2, studyId).data) {
        const r = recordRow(row.recordId);
        expect(r.attrs.assigned_analyst).toBe('ana.analyst');
        expect(r.attrs.actioned_by).not.toBe('ana.analyst');
      }
    }
  });

  it('keeps the unassigned pool from the Senior Analyst', () => {
    const rows = records(SENIOR, 2, 5).data;
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(recordRow(row.recordId).attrs.assigned_analyst).toBeTruthy();
  });

  it('hides a queue from a role without worklist_role', () => {
    expect(failure(ANALYST, 'GET', '/worklists/1').status).toBe(404);
    const mine = call(ANALYST, 'GET', '/worklists') as { data: Array<{ worklistName: string }> };
    expect(mine.data.map((w) => w.worklistName)).toEqual(['Analyst Action Queue']);
  });
});

describe('runtime: columns resolve per study', () => {
  it('offers the hidden biopsy_site filter only where the study defines it', () => {
    // Assigning and saving both refuse a study lacking what the worklists
    // read, but a study's design can change afterwards: study 3 drops it here.
    const db = getDb();
    db.studyAttributes = db.studyAttributes.filter((a) => !(a.studyId === 3 && a.attributeName === 'biopsy_site'));
    const in5 = (call(ANALYST, 'GET', '/worklists/2?studyId=5') as { columns: Array<{ fieldName: string; isAvailable: boolean; isVisible: boolean }> }).columns;
    const in3 = (call(ANALYST, 'GET', '/worklists/2?studyId=3') as { columns: Array<{ fieldName: string; isAvailable: boolean }> }).columns;
    expect(in5.find((c) => c.fieldName === 'biopsy_site')).toMatchObject({ isAvailable: true, isVisible: false });
    expect(in3.find((c) => c.fieldName === 'biopsy_site')?.isAvailable).toBe(false);

    expect(() => records(SENIOR, 2, 5, '&filters[biopsy_site]=breast')).not.toThrow();
    expect(failure(SENIOR, 'GET', '/worklists/2/records?studyId=3&filters[biopsy_site]=breast').status).toBe(400);
  });

  it('requires a study on a multi-study worklist', () => {
    const detail = call(REVIEWER, 'GET', '/worklists/1') as { requiresStudySelection: boolean; columns: unknown };
    expect(detail.requiresStudySelection).toBe(true);
    expect(detail.columns).toBeNull();
  });
});

describe('runtime: transitions', () => {
  /** The first record in `status` the caller can see in worklist `wl`, across the assigned studies. */
  const firstIn = (user: User, wl: number, status: string) => {
    for (const studyId of [3, 5, 9]) {
      const row = records(user, wl, studyId).data.find((r: QueueRow) => r.status.name === status);
      if (row) return { ...row, studyId };
    }
    throw new Error(`${user.userName} sees no ${status} record in worklist ${wl}`);
  };
  const firstSelected = (user: User) => firstIn(user, 1, 'Selected');

  it('moves a record, refuses a stale from-status, and writes history', () => {
    const row = firstSelected(REVIEWER);
    const body = { recordIds: [row.recordId], transitionId: 2, changeReasonDetail: 'QC ok' };

    const first = call(REVIEWER, 'POST', '/worklists/1/transitions', body) as TransitionResponse;
    expect(first.succeeded).toBe(1);
    expect(recordRow(row.recordId).attrs.image_workflow_status).toBe('2');

    const again = call(QC_LEAD, 'POST', '/worklists/1/transitions', body) as TransitionResponse;
    expect(again.results[0]).toMatchObject({ ok: false });

    // The status trail is aud_<entity>_attribute_value: one row per change.
    const trail = getDb().audit.filter((a) => a.recordId === row.recordId && a.attributeName === 'image_workflow_status');
    expect(trail.at(-1)).toMatchObject({ fromValue: '1', toValue: '2', changedBy: 'rita.reviewer', changeReasonDetail: 'QC ok' });
  });

  it('reads a record’s history through a queue the caller can open', () => {
    const row = firstSelected(QC_LEAD);
    const history = call(QC_LEAD, 'GET', `/worklists/1/records/${row.recordId}/history?studyId=${row.studyId}`) as {
      data: Array<{ action: string; toStatus: string }>;
    };
    expect(history.data[0]).toMatchObject({ action: 'ENTERED', toStatus: 'Selected' });
  });

  it('refuses a transition on a record outside the caller’s legal set', () => {
    const others = records(QC_LEAD, 1, 3).data.filter(
      (r) => r.status.name === 'Selected' && recordRow(r.recordId).attrs.assigned_reviewer !== 'rita.reviewer',
    );
    expect(others.length).toBeGreaterThan(0);
    const res = call(REVIEWER, 'POST', '/worklists/1/transitions', {
      recordIds: [others[0].recordId], transitionId: 2, changeReasonDetail: 'x',
    }) as TransitionResponse;
    expect(res.results[0]).toMatchObject({ ok: false, code: 'NOT_IN_SCOPE' });
  });

  it('takes a record actioned by the caller out of their own approval queue', () => {
    const passed = firstIn(ANALYST, 2, 'QC Passed');
    call(ANALYST, 'POST', '/worklists/2/transitions', {
      recordIds: [passed.recordId], transitionId: 5, changeReasonDetail: 'actionable',
    });
    expect(records(ANALYST, 2, passed.studyId).data.some((r) => r.recordId === passed.recordId)).toBe(false);
    expect(recordRow(passed.recordId).attrs.actioned_by).toBe('ana.analyst');
    const complete = call(ANALYST, 'POST', '/worklists/2/transitions', {
      recordIds: [passed.recordId], transitionId: 7, changeReasonDetail: 'done', confirm: true,
    }) as TransitionResponse;
    expect(complete.results[0]).toMatchObject({ ok: false, code: 'NOT_IN_SCOPE' });
  });

  it('demands confirmation for a requiresApproval transition', () => {
    const actionable = firstIn(SENIOR, 2, 'Actionable');
    expect(failure(SENIOR, 'POST', '/worklists/2/transitions', {
      recordIds: [actionable.recordId], transitionId: 7, changeReasonDetail: 'x',
    }).code).toBe('CONFIRMATION_REQUIRED');
  });
});

describe('admin: the workflow document', () => {
  const doc = () => call(ADMIN, 'GET', '/workflows/1') as WorkflowDocument;

  it('is admin-only', () => {
    expect(failure(REVIEWER, 'GET', '/workflows').status).toBe(403);
  });

  it('renames a status by newName and rewrites nothing else on the wire', () => {
    const d = doc();
    const payload = {
      ...d,
      changeReasonDetail: 'rename',
      statuses: d.statuses.map((s) => (s.name === 'Selected' ? { ...s, newName: 'Shortlisted' } : s)),
      transitions: d.transitions.map((t) => ({
        ...t,
        fromStatus: t.fromStatus === 'Selected' ? 'Shortlisted' : t.fromStatus,
        toStatus: t.toStatus === 'Selected' ? 'Shortlisted' : t.toStatus,
      })),
      worklists: d.worklists.map((w) => ({ ...w, statuses: w.statuses.map((s) => (s === 'Selected' ? 'Shortlisted' : s)) })),
    };
    const res = call(ADMIN, 'PUT', '/workflows/1', payload) as { version: number; changed: boolean };
    expect(res).toMatchObject({ changed: true, version: d.version + 1 });
    expect(doc().statuses[0].name).toBe('Shortlisted');
    expect(failure(ADMIN, 'PUT', '/workflows/1', payload).code).toBe('VERSION_CONFLICT');
  });

  it('refuses to delete a status that holds records, naming the blockers', () => {
    const d = doc();
    const f = failure(ADMIN, 'PUT', '/workflows/1', {
      ...d,
      changeReasonDetail: 'drop',
      statuses: d.statuses.filter((s) => s.name !== 'QC Failed'),
      transitions: d.transitions.filter((t) => t.fromStatus !== 'QC Failed' && t.toStatus !== 'QC Failed'),
      worklists: d.worklists.map((w) => ({ ...w, statuses: w.statuses.filter((s) => s !== 'QC Failed') })),
    });
    expect(f.code).toBe('STATUS_IN_USE');
  });

  it('locks the entity once an assignment exists', () => {
    const d = doc();
    expect(failure(ADMIN, 'PUT', '/workflows/1', { ...d, changeReasonDetail: 'x', entityName: 'case_sample' }).code)
      .toBe('INVALID_STATE');
  });

  it('refuses an exclusion scoped to one role (ck_worklist_filter_not_eq_all_roles)', () => {
    const d = doc();
    const worklists = d.worklists.map((w) => w.name !== 'Analyst Action Queue' ? w : ({
      ...w,
      filters: w.filters.map((x) => (x.operator === 'NOT_EQ' ? { ...x, role: 'Senior Analyst' } : x)),
    }));
    expect(failure(ADMIN, 'PUT', '/workflows/1', { ...d, changeReasonDetail: 'x', worklists }).code).toBe('INVALID_DOCUMENT');
  });
});

describe('admin: assignments and portability', () => {
  it('lets two workflows govern one (study, entity) only through different attributes', () => {
    const created = call(ADMIN, 'POST', '/workflows', { workflowName: 'Third', entityName: 'storage' }) as { id: number };
    expect(failure(ADMIN, 'POST', `/workflows/${created.id}/assignments`, {
      studyId: 3, statusAttributeName: 'image_workflow_status', changeReasonDetail: 'x',
    }).code).toBe('ASSIGNMENT_CONFLICT');

    call(ADMIN, 'POST', `/workflows/${created.id}/status-attributes`, {
      studyId: 3, attributeName: 'third_status', displayName: 'Third status', changeReasonDetail: 'x',
    });
    const res = call(ADMIN, 'POST', `/workflows/${created.id}/assignments`, {
      studyId: 3, statusAttributeName: 'third_status', changeReasonDetail: 'x',
    }) as { unresolvedFields: unknown[] };
    expect(res.unresolvedFields).toEqual([]);
  });

  it('changes an assignment’s status attribute in place only while no record holds a status', () => {
    const created = call(ADMIN, 'POST', '/workflows', { workflowName: 'Third', entityName: 'storage' }) as { id: number };
    for (const attributeName of ['third_status', 'third_status_b']) {
      call(ADMIN, 'POST', `/workflows/${created.id}/status-attributes`, {
        studyId: 3, attributeName, displayName: attributeName, changeReasonDetail: 'x',
      });
    }
    const { id } = call(ADMIN, 'POST', `/workflows/${created.id}/assignments`, {
      studyId: 3, statusAttributeName: 'third_status', changeReasonDetail: 'x',
    }) as { id: number };
    const patch = (statusAttributeName: string) => [`/workflows/${created.id}/assignments/${id}`, { statusAttributeName, changeReasonDetail: 'x' }] as const;

    // Refused as a new assignment would be: unchanged, undeclared, claimed by Single Image.
    expect(failure(ADMIN, 'PATCH', ...patch('third_status')).status).toBe(400);
    expect(failure(ADMIN, 'PATCH', ...patch('never_declared')).status).toBe(400);
    expect(failure(ADMIN, 'PATCH', ...patch('image_workflow_status')).code).toBe('ASSIGNMENT_CONFLICT');

    const moved = call(ADMIN, 'PATCH', ...patch('third_status_b')) as { assignmentId: number; previousStatusAttributeName: string };
    expect(moved).toMatchObject({ assignmentId: id, previousStatusAttributeName: 'third_status' });
    expect(getDb().assignments.find((a) => a.workflowAssignmentId === id)?.statusAttributeName).toBe('third_status_b');

    // Single Image's own study 3 has records in flight: its attribute is locked.
    const busy = getDb().assignments.find((a) => a.workflowId === 1 && a.studyId === 3)!;
    expect(failure(ADMIN, 'PATCH', `/workflows/1/assignments/${busy.workflowAssignmentId}`, {
      statusAttributeName: 'third_status', changeReasonDetail: 'x',
    }).code).toBe('ASSIGNMENT_IN_USE');
  });

  it('refuses a study that lacks an attribute the worklists read, as a field or in a row filter', () => {
    const db = getDb();
    db.studyAttributes = db.studyAttributes.filter((a) => !(a.studyId === 11 && a.attributeName === 'actioned_by'));
    call(ADMIN, 'POST', '/workflows/1/status-attributes', {
      studyId: 11, attributeName: 'image_workflow_status', displayName: 'Status', changeReasonDetail: 'x',
    });
    const refused = failure(ADMIN, 'POST', '/workflows/1/assignments', {
      studyId: 11, statusAttributeName: 'image_workflow_status', changeReasonDetail: 'x',
    });
    expect(refused).toMatchObject({ status: 409, code: 'ATTRIBUTES_MISSING' });
    const data = (refused.description as { data: { missingAttributes: Array<{ attributeName: string }> } }).data;
    // biopsy_site is a field of the Analyst queue; actioned_by is in its row filter.
    expect(data.missingAttributes.map((m) => m.attributeName)).toEqual(['actioned_by', 'biopsy_site']);
    expect(getDb().assignments.some((a) => a.workflowId === 1 && a.studyId === 11)).toBe(false);
  });

  it('refuses a save that would read an attribute an assigned study lacks', () => {
    const d = call(ADMIN, 'GET', '/workflows/1') as WorkflowDocument;
    // tissue_type is catalogued but no storage study defines it.
    const worklists = d.worklists.map((w, i) => (i === 0
      ? {
        ...w,
        fields: [...w.fields, {
          fieldSource: 'ENTITY_ATTRIBUTE' as const, fieldName: 'tissue_type', displayName: null, displayOrder: 99,
          isVisible: true, isFilter: false, isSortable: true, filterType: null,
        }],
      }
      : w));
    const refused = failure(ADMIN, 'PUT', '/workflows/1', { ...d, worklists, changeReasonDetail: 'x' });
    expect(refused).toMatchObject({ status: 409, code: 'ATTRIBUTES_MISSING' });
    const data = (refused.description as { data: { missingAttributes: Array<{ attributeName: string; studies: Array<{ studyId: number }> }> } }).data;
    expect(data.missingAttributes.map((m) => [m.attributeName, m.studies.map((s) => s.studyId)])).toEqual([['tissue_type', [3, 5, 9]]]);
  });

  it('counts an attribute declared with no study as defined in every study', () => {
    getDb().studyAttributes.push({ studyAttributeId: 9100, studyId: null, entity: 'storage', attributeName: 'file_etag', displayName: 'ETag' });
    const fields = call(ADMIN, 'GET', '/workflows/1/available-fields') as {
      data: Array<{ fieldName: string; availableInStudies: number; studyIds: number[] }>;
    };
    expect(fields.data.find((f) => f.fieldName === 'file_etag')).toMatchObject({ availableInStudies: 3, studyIds: [3, 5, 9] });
    const candidates = call(ADMIN, 'GET', '/workflows/1/status-attributes?studyId=11') as { data: Array<{ attributeName: string }> };
    expect(candidates.data.map((c) => c.attributeName)).toContain('file_etag');

    // A save reading it is not refused, and the queue offers it in every study.
    const d = call(ADMIN, 'GET', '/workflows/1') as WorkflowDocument;
    const worklists = d.worklists.map((w, i) => (i === 0
      ? {
        ...w,
        fields: [...w.fields, {
          fieldSource: 'ENTITY_ATTRIBUTE' as const, fieldName: 'file_etag', displayName: null, displayOrder: 99,
          isVisible: true, isFilter: false, isSortable: true, filterType: null,
        }],
      }
      : w));
    expect(() => call(ADMIN, 'PUT', '/workflows/1', { ...d, worklists, changeReasonDetail: 'x' })).not.toThrow();
    const columns = (call(QC_LEAD, 'GET', '/worklists/1?studyId=9') as { columns: Array<{ fieldName: string; isAvailable: boolean }> }).columns;
    expect(columns.find((c) => c.fieldName === 'file_etag')?.isAvailable).toBe(true);
  });

  it('offers every attribute any study declares on the entity, counting only the assigned studies', () => {
    const fields = call(ADMIN, 'GET', '/workflows/1/available-fields') as {
      totalStudies: number; data: Array<{ fieldName: string; availableInStudies: number; studyIds: number[]; dataType: string | null }>;
    };
    const field = (n: string) => fields.data.find((f) => f.fieldName === n);
    expect(fields.totalStudies).toBe(3);
    // Declared on case_sample only: not an attribute of this workflow's entity.
    expect(field('tissue_type')).toBeUndefined();
    // Declared on storage by study 3 alone: offered, as 1 of 3.
    expect(field('slice_count')).toMatchObject({ availableInStudies: 1, studyIds: [3], dataType: 'int' });
    // Declared on storage by study 11, which this workflow is not assigned to.
    expect(field('image_modality')).toMatchObject({ availableInStudies: 3 });
    expect(field('biopsy_site')).toMatchObject({ availableInStudies: 3, studyIds: [3, 5, 9] });
  });

  it('offers every attribute of the entity before any study is assigned', () => {
    const created = call(ADMIN, 'POST', '/workflows', { workflowName: 'Studies later', entityName: 'storage' }) as { id: number };
    const fields = call(ADMIN, 'GET', `/workflows/${created.id}/available-fields`) as {
      totalStudies: number; data: Array<{ fieldName: string; fieldSource: string; availableInStudies: number }>;
    };
    expect(fields.totalStudies).toBe(0);
    const attributes = fields.data.filter((f) => f.fieldSource === 'ENTITY_ATTRIBUTE');
    expect(attributes.map((f) => f.fieldName)).toEqual(expect.arrayContaining(['assigned_reviewer', 'biopsy_site', 'slice_count']));
    expect(attributes.every((f) => f.availableInStudies === 0)).toBe(true);
  });

  it('round-trips export → import onto another entity as a Draft', () => {
    const envelope = call(ADMIN, 'GET', '/workflows/1/export') as { document: { workflowName: string } };
    const document = { ...envelope.document, workflowName: 'Single Image (accession)' };
    const report = call(ADMIN, 'POST', '/workflows/import', { document, entityName: 'accession', validateOnly: true }) as {
      valid: boolean; entityName: string;
    };
    // storage_barcode is not a column of accession, so the report says so.
    expect(report.entityName).toBe('accession');
    expect(report.valid).toBe(false);

    const sameEntity = call(ADMIN, 'POST', '/workflows/import', { document }) as { id: number; workflowState: string };
    expect(sameEntity.workflowState).toBe('Draft');
    expect((call(ADMIN, 'GET', `/workflows/${sameEntity.id}`) as WorkflowDocument).worklists).toHaveLength(2);
  });

  it('will not deploy without an assignment', () => {
    expect(failure(ADMIN, 'POST', '/workflows/3/deploy', { changeReasonDetail: 'go' }).code).toBe('INVALID_DOCUMENT');
  });
});

describe('a record id carried by more than one entity row', () => {
  it('lists it once and flags how many rows share it', () => {
    // icorev5's `accession` has no primary key and repeats accession_id, so
    // two physical rows arrive under one id. They share a single status row,
    // which is why listing both was wrong rather than merely untidy.
    const db = getDb();
    const original = db.records.storage.find((r) => r.studyId === 3 && r.attrs.image_workflow_status === '1')!;
    db.records.storage.push({ ...original, columns: { ...original.columns, storage_barcode: 'TWIN' } });

    const rows = records(QC_LEAD, 1, 3).data;
    const mine = rows.filter((r) => r.recordId === original.id);
    expect(mine).toHaveLength(1);
    expect(mine[0].duplicateRows).toBe(2);

    // And the count agrees with the grid rather than double-counting.
    expect(records(QC_LEAD, 1, 3).totalCount).toBe(rows.length);
  });

  it('says nothing on a record with the one row it should have', () => {
    const row = records(QC_LEAD, 1, 3).data[0];
    expect(row.duplicateRows).toBeUndefined();
  });
});

describe('auto-entry: an active workflow takes records on its own', () => {
  /** Study 3 records that hold no status of workflow 1 at all. */
  const unstatused = () => getDb().records.storage
    .filter((r) => r.studyId === 3 && r.attrs.image_workflow_status === undefined)
    .map((r) => r.id);

  it('shows a record with no status row at the initial status', () => {
    const ids = unstatused();
    expect(ids.length).toBeGreaterThan(0);

    const rows = records(QC_LEAD, 1, 3).data;
    const shown = rows.filter((r) => ids.includes(r.recordId));
    expect(shown.map((r) => r.recordId).sort()).toEqual([...ids].sort());
    for (const row of shown) expect(row.status.name).toBe('Selected');
    // Nothing was written to get them there.
    for (const id of ids) expect(recordRow(id).attrs.image_workflow_status).toBeUndefined();
  });

  it('keeps them out of a queue that does not list the initial status', () => {
    // Worklist 2 is Selected-less, so an auto-entered record has no business there.
    const ids = unstatused();
    const rows = records(ANALYST, 2, 3).data;
    expect(rows.filter((r) => ids.includes(r.recordId))).toEqual([]);
  });

  it('writes the status row on the first transition, not before', () => {
    const recordId = unstatused()[0];
    const before = recordRow(recordId);
    expect(before.attrs.image_workflow_status).toBeUndefined();

    // 'Selected -> QC Pass' starts at the initial status, so it applies.
    const pass = (call(QC_LEAD, 'GET', '/worklists/1?studyId=3') as { transitions: Array<{ transitionId: number; fromStatus: string | null; toStatus: string }> })
      .transitions.find((t) => t.fromStatus === 'Selected' && t.toStatus === 'QC Passed')!;
    expect(pass).toBeTruthy();

    const result = call(QC_LEAD, 'POST', '/worklists/1/transitions', {
      recordIds: [recordId], transitionId: pass.transitionId, changeReasonDetail: 'First move',
    }) as TransitionResponse;

    expect(result.succeeded).toBe(1);
    expect(result.results[0].fromStatus).toBe('Selected');
    expect(recordRow(recordId).attrs.image_workflow_status).toBe('2');
  });

  it('stops taking new records once the workflow is retired', () => {
    const ids = unstatused();
    expect(records(QC_LEAD, 1, 3).data.some((r) => ids.includes(r.recordId))).toBe(true);
    const held = records(QC_LEAD, 1, 3).data.filter((r) => !ids.includes(r.recordId)).map((r) => r.recordId);
    expect(held.length).toBeGreaterThan(0);

    getDb().workflows.find((w) => w.workflowId === 1)!.workflowState = 'Retired';

    // Retired takes no new entries; the records already in it keep moving.
    const after = records(QC_LEAD, 1, 3).data.map((r) => r.recordId);
    expect(after.filter((id) => ids.includes(id))).toEqual([]);
    expect(after.sort()).toEqual([...held].sort());
  });
});

describe('lifecycle: pausing closes every queue, and resuming restores it', () => {
  const REASON = { changeReasonDetail: 'protocol review' };
  const stateOf = () => getDb().workflows.find((w) => w.workflowId === 1)!.workflowState;
  const myQueues = (user: User) =>
    (call(user, 'GET', '/worklists') as { data: Array<{ workflowId: number }> }).data;

  it('refuses every read of a paused workflow’s queue, and says it is paused', () => {
    const before = records(QC_LEAD, 1, 3).data;
    expect(before.length).toBeGreaterThan(0);
    expect(myQueues(QC_LEAD).some((w) => w.workflowId === 1)).toBe(true);

    expect(call(ADMIN, 'POST', '/workflows/1/deactivate', REASON)).toMatchObject({
      workflowState: 'Inactive',
    });

    // The queue leaves "my queues" rather than sitting there unopenable.
    expect(myQueues(QC_LEAD).some((w) => w.workflowId === 1)).toBe(false);

    // Opening it says it is paused, rather than the 404 used for a queue the
    // caller was never shown — they were working in this one a moment ago.
    for (const url of ['/worklists/1', '/worklists/1/records?studyId=3', '/worklists/1/entry-candidates?studyId=3']) {
      expect(failure(QC_LEAD, 'GET', url)).toMatchObject({ status: 409, code: 'WORKFLOW_INACTIVE' });
    }
  });

  it('freezes records already in flight, which is what separates a pause from a retirement', () => {
    // Row filters differ per study, so scan for one this caller can actually
    // see — the same way the transitions suite picks its subject.
    const found = [3, 5, 9]
      .flatMap((studyId) => records(REVIEWER, 1, studyId).data.map((r) => ({ ...r, studyId })))
      .find((r) => r.status.name === 'Selected');
    expect(found, 'no Selected record visible to the reviewer').toBeTruthy();
    const row = found!;
    const stored = recordRow(row.recordId).attrs.image_workflow_status;

    call(ADMIN, 'POST', '/workflows/1/deactivate', REASON);

    expect(failure(REVIEWER, 'POST', '/worklists/1/transitions', {
      recordIds: [row.recordId], transitionId: 2, ...REASON,
    })).toMatchObject({ status: 409, code: 'WORKFLOW_INACTIVE' });

    // Nothing was written to the record, so it is still exactly where it was.
    expect(recordRow(row.recordId).attrs.image_workflow_status).toBe(stored);

    // And resuming finds it at the status it held all along.
    call(ADMIN, 'POST', '/workflows/1/activate', REASON);
    const after = records(REVIEWER, 1, row.studyId).data.find((r) => r.recordId === row.recordId);
    expect(after?.status.name).toBe('Selected');
  });

  it('puts the queue back holding exactly what it held', () => {
    const before = records(QC_LEAD, 1, 3).data;

    call(ADMIN, 'POST', '/workflows/1/deactivate', REASON);
    expect(call(ADMIN, 'POST', '/workflows/1/activate', REASON)).toMatchObject({ workflowState: 'Active' });

    const after = records(QC_LEAD, 1, 3).data;
    expect(after.map((r) => r.recordId)).toEqual(before.map((r) => r.recordId));
    expect(after.map((r) => r.status.name)).toEqual(before.map((r) => r.status.name));
    expect(myQueues(QC_LEAD).some((w) => w.workflowId === 1)).toBe(true);
  });

  it('refuses the moves that do not belong to the state it is in', () => {
    // Paused is not Draft: activating from scratch is a different move.
    call(ADMIN, 'POST', '/workflows/1/deactivate', REASON);
    expect(failure(ADMIN, 'POST', '/workflows/1/deploy', REASON)).toMatchObject({ code: 'INVALID_STATE' });
    expect(failure(ADMIN, 'POST', '/workflows/1/deactivate', REASON)).toMatchObject({ code: 'INVALID_STATE' });

    call(ADMIN, 'POST', '/workflows/1/activate', REASON);
    expect(failure(ADMIN, 'POST', '/workflows/1/activate', REASON)).toMatchObject({ code: 'INVALID_STATE' });
  });

  it('retires straight from paused: stopping for good need not reopen the queues', () => {
    call(ADMIN, 'POST', '/workflows/1/deactivate', REASON);
    expect(call(ADMIN, 'POST', '/workflows/1/retire', REASON)).toMatchObject({ workflowState: 'Retired' });
    expect(stateOf()).toBe('Retired');
  });

  it('leaves the document editable while paused — it is a runtime switch, not a lock', () => {
    call(ADMIN, 'POST', '/workflows/1/deactivate', REASON);
    const doc = call(ADMIN, 'GET', '/workflows/1') as WorkflowDocument;
    expect(doc.workflowState).toBe('Inactive');

    const saved = call(ADMIN, 'PUT', '/workflows/1', {
      ...doc, description: 'Paused for protocol review', version: doc.version, ...REASON,
    }) as { version: number };
    expect(saved.version).toBe(doc.version + 1);
  });
});
