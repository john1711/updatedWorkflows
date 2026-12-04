import { beforeEach, describe, expect, it, vi } from 'vitest';

import axiosClient from '@/lib/axiosClient';

import { workflowApi } from '../api';
import type { CandidateStudy } from '../types';

/**
 * `allCandidateStudies` walks the endpoint's pages so the picker can show the
 * whole study list in one scroll. The endpoint's 200-row ceiling stays — it is
 * what bounds the per-page record-count subqueries — so the walk is the thing
 * that has to be right: it must stop, and it must stop even when `totalCount`
 * disagrees with what the pages actually hand back.
 */

vi.mock('@/lib/axiosClient', async () => {
  const actual = await vi.importActual<typeof import('@/lib/axiosClient')>('@/lib/axiosClient');
  return { ...actual, default: { get: vi.fn() } };
});

const get = axiosClient.get as unknown as ReturnType<typeof vi.fn>;

const study = (studyId: number): CandidateStudy => ({
  studyId,
  studyIdentifier: `STUDY-${studyId}`,
  studyName: null,
  recordCount: 1,
  attributeCount: 1,
  reachesEntity: true,
  assignedStatusAttributeName: null,
});

/** One page of `size` studies, out of a set of `totalCount`. */
const page = (from: number, size: number, totalCount: number) => ({
  data: {
    entityName: 'storage',
    includeAll: false,
    totalCount,
    data: Array.from({ length: size }, (_, i) => study(from + i)),
  },
});

const urls = () => get.mock.calls.map((c) => c[0] as string);

beforeEach(() => vi.clearAllMocks());

describe('workflowApi.allCandidateStudies', () => {
  it('asks once when the first page already holds everything', async () => {
    get.mockResolvedValueOnce(page(1, 122, 122));

    const r = await workflowApi.allCandidateStudies(21);

    expect(r.data).toHaveLength(122);
    expect(get).toHaveBeenCalledTimes(1);
    expect(urls()[0]).toContain('page=1&count=200');
  });

  it('walks the pages until it has the whole set', async () => {
    get
      .mockResolvedValueOnce(page(1, 200, 450))
      .mockResolvedValueOnce(page(201, 200, 450))
      .mockResolvedValueOnce(page(401, 50, 450));

    const r = await workflowApi.allCandidateStudies(21);

    expect(r.data).toHaveLength(450);
    expect(r.data[449].studyId).toBe(450);
    expect(urls()).toEqual([
      expect.stringContaining('page=1&count=200'),
      expect.stringContaining('page=2&count=200'),
      expect.stringContaining('page=3&count=200'),
    ]);
  });

  it('stops on an empty page rather than spinning on a totalCount that never arrives', async () => {
    // A count that overstates the pages — the loop has to end on the data.
    get.mockResolvedValueOnce(page(1, 200, 10_000)).mockResolvedValueOnce(page(201, 0, 10_000));

    const r = await workflowApi.allCandidateStudies(21);

    expect(r.data).toHaveLength(200);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('carries the search term and the toggle into every page', async () => {
    get.mockResolvedValueOnce(page(1, 200, 300)).mockResolvedValueOnce(page(201, 100, 300));

    await workflowApi.allCandidateStudies(21, { searchTerm: 'abbvie', includeAll: true });

    for (const url of urls()) {
      expect(url).toContain('searchTerm=abbvie');
      expect(url).toContain('includeAll=true');
    }
  });
});
