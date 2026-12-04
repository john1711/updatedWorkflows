import axiosClient, { buildQuery } from '@/lib/axiosClient';
import type {
  AddAssignmentResponse,
  Assignment,
  AvailableFieldsResponse,
  CandidateStudiesResponse,
  ChangeAssignmentAttributeResponse,
  EntitiesResponse,
  ESignature,
  CreateStatusAttributeBody,
  CreateStatusAttributeResponse,
  CreateWorkflowResponse,
  ExportEnvelope,
  ImportReport,
  ImportResponse,
  LifecycleResponse,
  PortableDocument,
  SampleRecordsResponse,
  SaveDocumentResponse,
  StatusAttributeCandidate,
  WorkflowDocument,
  WorkflowDocumentPayload,
  WorkflowListParams,
  WorkflowListResponse,
} from './types';

/**
 * /api/v2/workflows — the admin family. One function per endpoint, no caching
 * and no error handling: callers own both (see `useAsync` and `toApiError`).
 */
export const workflowApi = {
  list(params: WorkflowListParams = {}) {
    return axiosClient
      .get<WorkflowListResponse>(`/workflows${buildQuery({ ...params })}`)
      .then((r) => r.data);
  },

  /** `entityName` is chosen once here and anchors every worklist of the workflow. */
  create(body: {
    workflowName: string;
    entityName: string;
    description?: string | null;
    changeReasonDetail?: string;
  }) {
    return axiosClient.post<CreateWorkflowResponse>('/workflows', body).then((r) => r.data);
  },

  get(workflowId: number) {
    return axiosClient.get<WorkflowDocument>(`/workflows/${workflowId}`).then((r) => r.data);
  },

  /** Replaces the whole document. 409 VERSION_CONFLICT when `version` is stale. */
  save(workflowId: number, payload: WorkflowDocumentPayload) {
    return axiosClient.put<SaveDocumentResponse>(`/workflows/${workflowId}`, payload).then((r) => r.data);
  },

  /**
   * DELETE carries a body, which axios only sends via the `data` option.
   *
   * `signature` is the model from `buildESignatureModel`: it already holds
   * `changeReasonDetail` plus the credential, so it is spread into the body
   * whole rather than having the reason picked out of it. Everything below
   * that mutates takes it the same way.
   */
  remove(workflowId: number, signature: ESignature) {
    return axiosClient
      .delete<{ msg: string }>(`/workflows/${workflowId}`, { data: { ...signature } })
      .then((r) => r.data);
  },

  /** Draft -> Active. The path kept its name when the state was renamed. */
  deploy(workflowId: number, signature: ESignature) {
    return axiosClient
      .post<LifecycleResponse>(`/workflows/${workflowId}/deploy`, { ...signature })
      .then((r) => r.data);
  },

  /** Active -> Inactive: the pause. Closes every queue of the workflow. */
  deactivate(workflowId: number, signature: ESignature) {
    return axiosClient
      .post<LifecycleResponse>(`/workflows/${workflowId}/deactivate`, { ...signature })
      .then((r) => r.data);
  },

  /** Inactive -> Active: the resume. Re-validated like an activation. */
  activate(workflowId: number, signature: ESignature) {
    return axiosClient
      .post<LifecycleResponse>(`/workflows/${workflowId}/activate`, { ...signature })
      .then((r) => r.data);
  },

  retire(workflowId: number, signature: ESignature) {
    return axiosClient
      .post<LifecycleResponse>(`/workflows/${workflowId}/retire`, { ...signature })
      .then((r) => r.data);
  },

  /* -------------------------------------------------------------- */
  /* Assignments                                                    */
  /* -------------------------------------------------------------- */

  assignments(workflowId: number) {
    return axiosClient
      .get<{ data: Assignment[] }>(`/workflows/${workflowId}/assignments`)
      .then((r) => r.data.data);
  },

  /**
   * Binds a study. The entity is the workflow's, so only the study and the
   * attribute that will hold each record's status are sent. Validated against
   * `study_attribute (studyId, workflow.entity_name)` and refused
   * (ASSIGNMENT_CONFLICT) when another workflow already claims the attribute.
   */
  addAssignment(
    workflowId: number,
    body: {
      studyId: number;
      statusAttributeName: string;
      changeReasonDetail: string;
    },
  ) {
    return axiosClient
      .post<AddAssignmentResponse>(`/workflows/${workflowId}/assignments`, body)
      .then((r) => r.data);
  },

  /**
   * 409 ASSIGNMENT_IN_USE while any record holds a status under it, unless
   * `releaseRecords` is set: nothing takes a record out of a workflow on its
   * own (every transition lands on a status), so that is the only way to
   * unbind a study whose records have entered. Those records' status rows are
   * soft-deleted — the audit table keeps the values — and they become entry
   * candidates again. `released` says how many.
   *
   * `statusAttributeName` is immutable once records carry values; before
   * then, `changeAssignmentAttribute` rebinds in place.
   */
  removeAssignment(
    workflowId: number,
    assignmentId: number,
    signature: ESignature,
    releaseRecords = false,
  ) {
    return axiosClient
      .delete<{ msg: string; released: number }>(`/workflows/${workflowId}/assignments/${assignmentId}`, {
        data: { ...signature, ...(releaseRecords ? { releaseRecords: true } : {}) },
      })
      .then((r) => r.data);
  },

  /**
   * Points an assignment at another status attribute, in place: it keeps its
   * id, and a refusal leaves it as it was. Only while no record holds a
   * status under it (409 ASSIGNMENT_IN_USE after that); the new attribute
   * passes every check a new assignment does.
   */
  changeAssignmentAttribute(
    workflowId: number,
    assignmentId: number,
    body: { statusAttributeName: string; changeReasonDetail: string },
  ) {
    return axiosClient
      .patch<ChangeAssignmentAttributeResponse>(`/workflows/${workflowId}/assignments/${assignmentId}`, body)
      .then((r) => r.data);
  },

  /* -------------------------------------------------------------- */
  /* Pickers                                                        */
  /* -------------------------------------------------------------- */

  /**
   * Studies this workflow can be assigned to — the ones its entity reaches,
   * with their record counts. A generic studies list cannot answer this:
   * whether `storage` or `case_sample` exists in a study is a question about
   * that entity's join graph, which only the workflow API knows.
   *
   * `includeAll` lifts the entity filter and lists every study; rows then
   * carry `reachesEntity: false` for the ones the filter would have removed.
   */
  candidateStudies(
    workflowId: number,
    params: { searchTerm?: string; includeAll?: boolean; page?: number; count?: number } = {},
  ) {
    return axiosClient
      .get<CandidateStudiesResponse>(`/workflows/${workflowId}/candidate-studies${buildQuery({ ...params })}`)
      .then((r) => r.data);
  },

  /**
   * Every candidate study, not one page of them — what the picker wants, since
   * a study list the user has to paginate to find a name in is worse than one
   * long scroll.
   *
   * The endpoint stays paged and its page ceiling stays at 200: that bound is
   * what keeps the per-page record-count subquery from growing with the study
   * list, so it is walked rather than raised. In practice an instance with 122
   * studies is one request; the loop only earns its keep on a much larger one.
   *
   * `totalCount` is the size of the whole filtered set, so it is the stop
   * condition — with an empty page as a backstop, because a count that never
   * catches up must end the walk rather than spin.
   */
  async allCandidateStudies(
    workflowId: number,
    params: { searchTerm?: string; includeAll?: boolean } = {},
  ): Promise<CandidateStudiesResponse> {
    const count = 200;
    const first = await workflowApi.candidateStudies(workflowId, { ...params, page: 1, count });
    const data = [...first.data];
    for (let page = 2; data.length < first.totalCount; page += 1) {
      const next = await workflowApi.candidateStudies(workflowId, { ...params, page, count });
      if (next.data.length === 0) break;
      data.push(...next.data);
    }
    return { ...first, data };
  },

  /**
   * The first few records of one study with the named fields' values — the
   * queue preview's rows. The fields are the draft's, so they are sent rather
   * than read from the saved document.
   */
  sampleRecords(workflowId: number, params: { studyId: number; columns: string[]; attributes: string[] }) {
    return axiosClient
      .get<SampleRecordsResponse>(`/workflows/${workflowId}/sample-records${buildQuery(params)}`)
      .then((r) => r.data);
  },

  /** Candidate status attributes on the workflow's entity, each flagged with its claimant. */
  statusAttributes(workflowId: number, studyId: number) {
    return axiosClient
      .get<{ data: StatusAttributeCandidate[] }>(
        `/workflows/${workflowId}/status-attributes${buildQuery({ studyId })}`,
      )
      .then((r) => r.data.data);
  },

  /**
   * The same candidates for several studies in one request, keyed by study id.
   * Every requested study gets a key, including one that declares nothing.
   */
  statusAttributesBatch(workflowId: number, studyIds: number[]) {
    return axiosClient
      .get<{ data: Record<string, StatusAttributeCandidate[]> }>(
        `/workflows/${workflowId}/status-attributes${buildQuery({ studyIds })}`,
      )
      .then((r) => Object.fromEntries(
        Object.entries(r.data.data).map(([id, list]) => [Number(id), list]),
      ) as Record<number, StatusAttributeCandidate[]>);
  },

  /**
   * Defines an attribute on (study, workflow.entity_name) so it can be
   * assigned — the "create attribute" path of the assignment editor (§7).
   * Re-declaring relabels it and answers `created: false`. 409
   * ATTRIBUTE_TYPE_MISMATCH when the name is catalogued under another type.
   */
  createStatusAttribute(workflowId: number, body: CreateStatusAttributeBody) {
    return axiosClient
      .post<CreateStatusAttributeResponse>(`/workflows/${workflowId}/status-attributes`, body)
      .then((r) => r.data);
  },

  /**
   * Entities a workflow can govern. The server validates `entityName` against
   * this same registry on create, so the picker asks rather than repeating it.
   */
  entities() {
    return axiosClient.get<EntitiesResponse>('/workflows/entities').then((r) => r.data.data);
  },

  /** Field universe for the worklist column picker. */
  availableFields(workflowId: number, params: { studyId?: number } = {}) {
    return axiosClient
      .get<AvailableFieldsResponse>(`/workflows/${workflowId}/available-fields${buildQuery({ ...params })}`)
      .then((r) => r.data);
  },

  /* -------------------------------------------------------------- */
  /* Portability                                                    */
  /* -------------------------------------------------------------- */

  export(workflowId: number) {
    return axiosClient.get<ExportEnvelope>(`/workflows/${workflowId}/export`).then((r) => r.data);
  },

  /** Dry run: returns the resolution report without writing anything. */
  validateImport(body: {
    formatVersion?: number;
    document: PortableDocument;
    roleMapping?: Record<string, string>;
    /** Overrides the document's entity — how one state machine is reused on another entity. */
    entityName?: string;
  }) {
    return axiosClient
      .post<ImportReport>('/workflows/import', { ...body, validateOnly: true })
      .then((r) => r.data);
  },

  /** Always creates a Draft, never overwrites an existing workflow. */
  import(body: {
    formatVersion?: number;
    document: PortableDocument;
    roleMapping?: Record<string, string>;
    entityName?: string;
    changeReasonDetail?: string;
  }) {
    return axiosClient.post<ImportResponse>('/workflows/import', body).then((r) => r.data);
  },
};
