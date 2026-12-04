import axiosClient, { buildQuery } from '@/lib/axiosClient';
import type {
  EntryCandidatesParams,
  EntryCandidatesResponse,
  HistoryResponse,
  MyWorklist,
  RecordDetail,
  RecordsParams,
  RecordsResponse,
  TransitionRequest,
  TransitionResponse,
  WorklistDetail,
} from './types';

/**
 * Guarantees the array-shaped fields of a response exist.
 *
 * The screens render straight from these objects, and the app has no error
 * boundary, so a single missing list is not a blank column — it is
 * `undefined.length` during render and a blank page. A server that predates a
 * field omits it rather than sending `[]`, which is exactly what happens while
 * an API and its client are deployed minutes apart, so the client treats every
 * list as optional on the wire and required thereafter.
 */
const list = <T,>(v: T[] | undefined | null): T[] => (Array.isArray(v) ? v : []);

/** /api/v2/worklists — the end-user family. */
export const worklistApi = {
  /** Queues the caller's role may open, with live counts per study. */
  mine() {
    return axiosClient.get<{ data: MyWorklist[] }>('/worklists').then((r) =>
      list(r.data?.data).map((w) => ({ ...w, statuses: list(w.statuses), studies: list(w.studies) })));
  },

  /**
   * Queue metadata. Omitting studyId on a multi-study worklist returns
   * requiresStudySelection: true and columns: null rather than an error.
   */
  get(worklistId: number, studyId?: number) {
    return axiosClient
      .get<WorklistDetail>(`/worklists/${worklistId}${buildQuery({ studyId })}`)
      .then((r) => ({
        ...r.data,
        statuses: list(r.data.statuses),
        studies: list(r.data.studies),
        transitions: list(r.data.transitions),
        narrowedBy: list(r.data.narrowedBy),
        // Deliberately not defaulted: null means "no study chosen yet", which
        // is a different thing from a queue that resolved to no columns.
        columns: r.data.columns ?? null,
      }));
  },

  records(worklistId: number, params: RecordsParams = {}) {
    return axiosClient
      .get<RecordsResponse>(`/worklists/${worklistId}/records${buildQuery({ ...params })}`)
      .then((r) => ({ ...r.data, columns: list(r.data.columns), data: list(r.data.data) }));
  },

  /**
   * Records in scope that have not entered the workflow, i.e. what an entry
   * transition can be run on. The queue inner-joins the status row, so nothing
   * here is reachable through `records`.
   */
  entryCandidates(worklistId: number, params: EntryCandidatesParams = {}) {
    return axiosClient
      .get<EntryCandidatesResponse>(`/worklists/${worklistId}/entry-candidates${buildQuery({ ...params })}`)
      .then((r) => ({
        ...r.data,
        entryTransitions: list(r.data.entryTransitions),
        columns: list(r.data.columns),
        data: list(r.data.data),
      }));
  },

  record(worklistId: number, recordId: number, studyId?: number) {
    return axiosClient
      .get<RecordDetail>(`/worklists/${worklistId}/records/${recordId}${buildQuery({ studyId })}`)
      .then((r) => ({
        ...r.data,
        columns: list(r.data.columns),
        availableTransitions: list(r.data.availableTransitions),
        values: r.data.values ?? {},
      }));
  },

  history(worklistId: number, recordId: number, studyId?: number) {
    return axiosClient
      .get<HistoryResponse>(`/worklists/${worklistId}/records/${recordId}/history${buildQuery({ studyId })}`)
      .then((r) => ({ ...r.data, data: list(r.data.data) }));
  },

  /**
   * Runs one transition over one or many records. The request succeeds even
   * when individual records fail, so callers must inspect `results`.
   */
  transition(worklistId: number, body: TransitionRequest) {
    return axiosClient
      .post<TransitionResponse>(`/worklists/${worklistId}/transitions`, body)
      .then((r) => ({ ...r.data, results: list(r.data.results) }));
  },
};
