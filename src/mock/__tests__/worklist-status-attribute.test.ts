import { beforeEach, describe, expect, it } from 'vitest';

import type { WorkflowDocument } from '@/features/workflows/types';

import { resetMockDb } from '../db';
import { handle, MockHttpError } from '../server';

/**
 * One status attribute per worklist, through the mock the studio runs against:
 * studies A and B keep status in one attribute, study C in another, so
 * Worklist 1 (image) serves A and B and Worklist 2 (qc) serves C. Mirrors the
 * API's integration scenario.
 */

const ADMIN = { userName: 'admin@indx.ai', roleId: 1 };
const QC_LEAD = { userName: 'quinn.lead', roleId: 5 };
type User = { userName: string; roleId: number };

const A = 3;
const B = 5;
const C = 11;
const IMAGE = 'it_image_status';
const QC = 'it_qc_status';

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
      const data = typeof description === 'object' ? (description as { data: Record<string, unknown> }).data : {};
      return { status: err.status, code: (data.code as string | undefined) ?? null, data };
    }
    throw err;
  }
  throw new Error(`${method} ${url} did not fail`);
}

const readsStatus = (attribute: string) => ({
  fields: [{
    fieldSource: 'ENTITY_ATTRIBUTE', fieldName: attribute, displayName: null, displayOrder: 1,
    isVisible: true, isFilter: false, isSortable: true, filterType: null,
  }],
  filters: [{ role: null, fieldSource: 'ENTITY_ATTRIBUTE', fieldName: attribute, operator: 'IS_NOT_EMPTY', valueSource: null, valueLiteral: null }],
});

function worklist(name: string, extra: Record<string, unknown> = {}) {
  return { name, worklistType: 'SYSTEM', handlerName: null, isActive: true, statuses: ['Open'], roles: ['QC Lead'], ...extra };
}

let id: number;
const doc = () => call(ADMIN, 'GET', `/workflows/${id}`) as WorkflowDocument;
const save = (worklists: unknown[]) => {
  const d = doc();
  return {
    version: d.version,
    changeReasonDetail: 'x',
    workflowName: d.workflowName,
    entityName: d.entityName,
    description: null,
    statuses: [{ name: 'Open', stage: null, sequenceOrder: 1, isInitial: true, isFinal: false }],
    transitions: [{ name: 'Enter', fromStatus: null, toStatus: 'Open', requiresApproval: false, roles: ['QC Lead'] }],
    worklists,
  };
};
const assign = (studyId: number, statusAttributeName: string) =>
  call(ADMIN, 'POST', `/workflows/${id}/assignments`, { studyId, statusAttributeName, changeReasonDetail: 'x' }) as { worklists: string[] };

beforeEach(() => {
  resetMockDb();
  id = (call(ADMIN, 'POST', '/workflows', { workflowName: 'Status attr', entityName: 'storage' }) as { id: number }).id;
  for (const [studyId, attributeName] of [[A, IMAGE], [B, IMAGE], [C, QC], [C, IMAGE], [9, QC]] as const) {
    call(ADMIN, 'POST', `/workflows/${id}/status-attributes`, { studyId, attributeName, displayName: attributeName, changeReasonDetail: 'x' });
  }
  // Studies first, then the worklists made for them. B is left for later.
  assign(A, IMAGE);
  assign(C, QC);
  call(ADMIN, 'PUT', `/workflows/${id}`, save([
    worklist('Worklist 1', { ...readsStatus(IMAGE), statusAttributeName: IMAGE }),
    worklist('Worklist 2', { ...readsStatus(QC), statusAttributeName: QC }),
  ]));
});

describe('one status attribute per worklist (mock)', () => {
  it('stores each worklist\'s status attribute', () => {
    expect(doc().worklists.map((w) => [w.name, w.statusAttributeName])).toEqual([['Worklist 1', IMAGE], ['Worklist 2', QC]]);
  });

  it('puts a study assigned later into the worklist working with its status attribute', () => {
    expect(assign(B, IMAGE).worklists).toEqual(['Worklist 1']);
    expect(assign(9, QC).worklists).toEqual(['Worklist 2']);
  });

  it('refuses a worklist whose status attribute no assigned study uses', () => {
    const refused = failure(ADMIN, 'PUT', `/workflows/${id}`, save([
      worklist('Worklist 1', { ...readsStatus(IMAGE), statusAttributeName: IMAGE }),
      worklist('Worklist 2', { ...readsStatus(QC), statusAttributeName: QC }),
      worklist('Worklist 3', { statusAttributeName: 'it_nobody' }),
    ]));
    expect(refused).toMatchObject({ status: 409, code: 'STATUS_ATTRIBUTE_NOT_ASSIGNED' });
    expect(refused.data.assignedStatusAttributes).toEqual([IMAGE, QC]);
  });

  it('refuses a worklist reading another status attribute than its own', () => {
    const refused = failure(ADMIN, 'PUT', `/workflows/${id}`, save([
      worklist('Worklist 1', { ...readsStatus(QC), statusAttributeName: IMAGE }),
      worklist('Worklist 2', { ...readsStatus(QC), statusAttributeName: QC }),
    ]));
    expect(refused).toMatchObject({ status: 409, code: 'STATUS_ATTRIBUTE_MISMATCH' });
  });

  it('keeps the stored status attribute when a client sends none', () => {
    const kept = call(ADMIN, 'PUT', `/workflows/${id}`, save([
      worklist('Worklist 1', readsStatus(IMAGE)),
      worklist('Worklist 2', readsStatus(QC)),
    ])) as { changed: boolean };
    expect(kept.changed).toBe(false);
  });

  it('opens each queue over its own studies only', () => {
    assign(B, IMAGE);
    call(ADMIN, 'POST', `/workflows/${id}/deploy`, { changeReasonDetail: 'x' });
    const queues = (call(QC_LEAD, 'GET', '/worklists') as {
      data: Array<{ worklistId: number; worklistName: string; workflowId: number; studies: Array<{ studyId: number }> }>;
    }).data.filter((q) => q.workflowId === id);
    const studies = (n: string) => queues.find((q) => q.worklistName === n)!.studies.map((s) => s.studyId);
    expect(studies('Worklist 1')).toEqual([A, B]);
    expect(studies('Worklist 2')).toEqual([C]);
    const w2 = queues.find((q) => q.worklistName === 'Worklist 2')!.worklistId;
    expect(failure(QC_LEAD, 'GET', `/worklists/${w2}/records?studyId=${A}`).status).toBe(404);
  });

  it('lands a study whose status attribute no worklist uses in none', () => {
    call(ADMIN, 'POST', `/workflows/${id}/status-attributes`, { studyId: 9, attributeName: 'it_other', displayName: 'x', changeReasonDetail: 'x' });
    expect(assign(9, 'it_other').worklists).toEqual([]);
  });
});
