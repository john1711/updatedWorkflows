import { beforeEach, describe, expect, it, vi } from 'vitest';

import { worklistApi } from '../api';

/**
 * The api layer is where a response becomes the shape the screens assume.
 *
 * It matters because the screens read these lists straight — `narrowedBy.length`,
 * `statuses.map(...)` — and the app's error boundary turns a throw there into a
 * visible failure rather than a working page. A server deployed a little behind
 * the client omits a new field rather than sending `[]`, so "the field is
 * missing" is a normal state to survive, not a corrupt response.
 */

vi.mock('@/lib/axiosClient', () => ({
  default: { get: vi.fn(), post: vi.fn() },
  buildQuery: () => '',
}));

const axios = (await import('@/lib/axiosClient')).default as unknown as {
  get: ReturnType<typeof vi.fn>;
  post: ReturnType<typeof vi.fn>;
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('worklistApi list defaults', () => {
  it('fills the queue metadata lists a server may not send', async () => {
    // Everything list-shaped omitted, as an older API would leave it.
    axios.get.mockResolvedValue({ data: { worklistId: 21, worklistName: 'Q', columns: null } });

    const detail = await worklistApi.get(21);

    expect(detail.narrowedBy).toEqual([]);
    expect(detail.statuses).toEqual([]);
    expect(detail.studies).toEqual([]);
    expect(detail.transitions).toEqual([]);
    // null is a real state here — "no study chosen yet" — so it survives.
    expect(detail.columns).toBeNull();
  });

  it('keeps the lists a server does send', async () => {
    axios.get.mockResolvedValue({
      data: { worklistId: 21, narrowedBy: ['qc_performed_by is not you'], statuses: [{ id: 1, name: 'Selected' }] },
    });

    const detail = await worklistApi.get(21);

    expect(detail.narrowedBy).toEqual(['qc_performed_by is not you']);
    expect(detail.statuses).toHaveLength(1);
  });

  it('fills the record, history and transition lists too', async () => {
    axios.get.mockResolvedValue({ data: { recordId: 1 } });
    const record = await worklistApi.record(21, 1);
    expect(record.columns).toEqual([]);
    expect(record.availableTransitions).toEqual([]);
    expect(record.values).toEqual({});

    const history = await worklistApi.history(21, 1);
    expect(history.data).toEqual([]);

    axios.post.mockResolvedValue({ data: { transitionId: 88, succeeded: 0, failed: 0 } });
    const result = await worklistApi.transition(21, { recordIds: [1], transitionId: 88, changeReasonDetail: 'x' });
    expect(result.results).toEqual([]);
  });

  it('survives an empty body on the queue list rather than throwing', async () => {
    axios.get.mockResolvedValue({ data: {} });
    expect(await worklistApi.mine()).toEqual([]);

    axios.get.mockResolvedValue({ data: { studyId: 1, totalCount: 0 } });
    const records = await worklistApi.records(21);
    expect(records.data).toEqual([]);
    expect(records.columns).toEqual([]);
  });
});
