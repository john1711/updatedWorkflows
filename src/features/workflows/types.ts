/**
 * Shapes of /api/v2/workflows — the admin (studio) family.
 *
 * The authoring model is document-shaped and name-keyed: GET and PUT carry
 * statuses, transitions and worklists in one body, with no surrogate ids.
 * A rename is expressed by setting `newName` on an item while leaving `name`
 * as the stored value; every other reference in the same document uses the
 * final name.
 *
 * Schema v2 (workflow-worklist-field-design §2): a workflow governs exactly one
 * entity, held in `workflow.entity_name`. Assignments, worklists and fields all
 * inherit it through `workflow_id`, so none of them repeats it.
 */

/**
 * The definition lifecycle, not a record status.
 *
 *   Draft ──activate──> Active ──pause──> Inactive ──resume──> Active
 *                       Active | Inactive ──retire──> Retired
 *
 * Inactive is a reversible pause: the workflow's queues close, auto-entry
 * stops and no transition runs, on records in flight or not. Nothing is
 * written to the records, so resuming restores the queues unchanged. Retired
 * is the one-way end — its in-flight records keep moving, but the document
 * becomes read-only and nothing new enters.
 */
export type WorkflowState = 'Draft' | 'Active' | 'Inactive' | 'Retired';
export type WorklistType = 'SYSTEM' | 'CUSTOM';
export type FieldSource = 'ENTITY_COLUMN' | 'ENTITY_ATTRIBUTE';
export type FilterType = 'text' | 'number' | 'date';
/** worklist_filter operators. IS_NOT_EMPTY is the one that binds to nothing. */
export type FilterOperator = 'EQ' | 'NOT_EQ' | 'IN' | 'IS_NOT_EMPTY';
/**
 * What the server substitutes at query time. The three CURRENT_USER_* sources
 * resolve from the caller; LITERAL compares against the authored
 * `valueLiteral` instead, for a scope restriction that is the same for
 * everyone and — unlike a field's `isFilter` box — cannot be cleared.
 */
export type FilterValueSource = 'CURRENT_USER_NAME' | 'CURRENT_USER_ID' | 'CURRENT_USER_FULLNAME' | 'LITERAL';

/* ------------------------------------------------------------------ */
/* Index                                                              */
/* ------------------------------------------------------------------ */

interface WorkflowAssignmentSummary {
  studyId: number;
  studyName: string | null;
}

export interface WorkflowSummary {
  workflowId: number;
  workflowName: string;
  /** Anchor entity: the row grain of every worklist of this workflow. */
  entityName: string;
  description: string | null;
  workflowState: WorkflowState;
  version: number;
  statusCount: number;
  transitionCount: number;
  worklistCount: number;
  assignments: WorkflowAssignmentSummary[];
  dateCreated: string;
  createdBy: string | null;
  dateModified: string | null;
  modifiedBy: string | null;
}

export interface WorkflowListResponse {
  data: WorkflowSummary[];
  totalCount: number;
}

export interface WorkflowListParams {
  searchTerm?: string;
  workflowState?: WorkflowState | '';
  page?: number;
  count?: number;
  sortBy?: 'workflowName' | 'workflowState' | 'dateCreated' | 'dateModified';
  sortOrder?: 'asc' | 'desc';
  dateCreatedFrom?: string;
  dateCreatedTo?: string;
  dateModifiedFrom?: string;
  dateModifiedTo?: string;
}

/**
 * A 21 CFR Part 11 signature as it goes on the wire: the reason that lands on
 * every audit row, the identity that gave it, and — where an auth client could
 * mint one — exactly one credential (`kc_token` for SSO, `password` otherwise).
 * Built only by `lib/esignature.ts`; every mutating call spreads one into its
 * body. Standing alone this app has no broker, so the credential is absent and
 * the signature is identity-only; see `lib/auth-client.ts`.
 */
export interface ESignature {
  username: string;
  changeReasonDetail: string;
  password?: string;
  kc_token?: string;
  [field: string]: unknown;
}

/* ------------------------------------------------------------------ */
/* Document                                                           */
/* ------------------------------------------------------------------ */

export interface DocStatus {
  name: string;
  /** Set to rename in place; `name` stays the stored value. */
  newName?: string;
  /**
   * Author-defined grouping, free text, null when unset. Presentation only: it
   * names the swimlane the builder draws the status in and the runtime never
   * reads it — `isInitial` and `isFinal` still carry all the semantics. Stages
   * are not declared anywhere; a stage exists because a status names it.
   */
  stage: string | null;
  sequenceOrder: number;
  isInitial: boolean;
  isFinal: boolean;
}

export interface DocTransition {
  name: string;
  newName?: string;
  /** null = entry transition: accepts records that hold no status yet. */
  fromStatus: string | null;
  toStatus: string;
  requiresApproval: boolean;
  roles: string[];
}

/**
 * One `worklist_field` row. No `entityName` (every field is on the workflow's
 * entity) and no `studyId` (one field list serves every assigned study; a study
 * lacking an attribute resolves it `isAvailable: false` at query time).
 */
export interface DocWorklistField {
  fieldSource: FieldSource;
  fieldName: string;
  /** Header override; null falls back to `fieldName`. */
  displayName: string | null;
  displayOrder: number;
  /** Renders the column. Independent of `isFilter`. */
  isVisible: boolean;
  /** Exposes a filter control. A field may be filterable without being a column. */
  isFilter: boolean;
  /**
   * Offers the column as a sort key. Only meaningful alongside `isVisible` —
   * the server sorts on columns it renders — so turning it off is how a visible
   * column is kept out of the sort menu.
   */
  isSortable: boolean;
  /** null = derived from attribute_master.data_type at query time (the default). */
  filterType: FilterType | null;
}

/**
 * A row predicate the server always applies. Unlike a column with `isFilter`,
 * the end user cannot see or clear it — it narrows the queue before they get
 * it, which is what makes it usable as a segregation-of-duties control.
 */
export interface DocWorklistFilter {
  /**
   * Role name the predicate binds to; null applies it to every role that can
   * open the queue. An exclusion (NOT_EQ) must be null — scoping it to one role
   * exempts every other role from the control (ck_worklist_filter_not_eq_all_roles).
   */
  role: string | null;
  fieldSource: FieldSource;
  fieldName: string;
  operator: FilterOperator;
  /** null only for IS_NOT_EMPTY, which tests presence rather than comparing. */
  valueSource: FilterValueSource | null;
  /**
   * The compared value when `valueSource` is LITERAL; null for every other
   * source, which resolves from the caller instead. Not part of the predicate's
   * identity (uk_wklx_predicate), so changing it edits the row in place.
   */
  valueLiteral: string | null;
}

export interface DocWorklist {
  name: string;
  newName?: string;
  worklistType: WorklistType;
  handlerName: string | null;
  isActive: boolean;
  /**
   * The one status attribute the worklist works with: it covers exactly the
   * assigned studies whose `statusAttributeName` is this. null = every study.
   * Optional because a server or export that predates it leaves it out (read
   * as null); a save that omits it keeps the stored one.
   */
  statusAttributeName?: string | null;
  /** Status names whose records make up the queue. */
  statuses: string[];
  /** Role names allowed to open the queue. */
  roles: string[];
  /** CUSTOM worklists declare columns in their handler and must have none here. */
  fields: DocWorklistField[];
  /** Server-applied narrowing. CUSTOM worklists express theirs in the handler. */
  filters: DocWorklistFilter[];
}

/** Records currently held, keyed by item name. Anything above 0 blocks removal. */
interface InUseCounts {
  /**
   * Records holding a *stored* status, per status name. This is the guard: it
   * is what makes removing a status or the workflow a refusal, because those
   * records would lose state that exists.
   */
  statuses: Record<string, number>;
  /**
   * Records shown at the initial status with no row written for them, per
   * status name — so every entry but the initial one is 0, and all are 0
   * unless the workflow is Active. They are in the queues and belong in any
   * count labelled "records", but they hold nothing to lose and no refusal
   * reads them.
   */
  autoEntered: Record<string, number>;
  transitions: Record<string, number>;
  /** Stored plus auto-entered: what opening the queue would actually show. */
  worklists: Record<string, number>;
  byAssignment: Array<{
    assignmentId: number;
    studyId: number;
    statusId: number;
    count: number;
  }>;
}

export interface WorkflowDocument {
  workflowId: number;
  workflowName: string;
  /** Immutable once any assignment exists (409). */
  entityName: string;
  description: string | null;
  workflowState: WorkflowState;
  version: number;
  dateCreated?: string;
  createdBy?: string | null;
  dateModified?: string | null;
  modifiedBy?: string | null;
  statuses: DocStatus[];
  transitions: DocTransition[];
  worklists: DocWorklist[];
  inUseCounts: InUseCounts;
}

/** The PUT body: the document plus the optimistic lock and the audit reason. */
export interface WorkflowDocumentPayload {
  version: number;
  changeReasonDetail: string;
  workflowName: string;
  entityName: string;
  description: string | null;
  statuses: DocStatus[];
  transitions: DocTransition[];
  worklists: DocWorklist[];
}

export interface SaveDocumentResponse {
  msg: string;
  version: number;
  changed: boolean;
}

export interface CreateWorkflowResponse {
  msg: string;
  id: number;
  version: number;
}

export interface LifecycleResponse {
  msg: string;
  workflowState: WorkflowState;
}

/* ------------------------------------------------------------------ */
/* Assignments                                                        */
/* ------------------------------------------------------------------ */

export interface Assignment {
  assignmentId: number;
  studyId: number;
  studyIdentifier: string | null;
  studyName: string | null;
  statusAttributeName: string;
  /**
   * Records holding a *stored* status under this assignment. Above 0 locks it:
   * the attribute becomes immutable and removal needs an explicit release.
   */
  recordCount: number;
  /**
   * Records in this study that the workflow shows at the initial status
   * without having written a row for them (auto-entry). They are in the queues
   * and belong in the displayed total, but they are never a guard — there is
   * no stored value to release. 0 unless the workflow is Active.
   */
  autoEnteredCount: number;
  dateCreated: string;
  createdBy: string | null;
}

export interface AddAssignmentResponse {
  msg: string;
  id: number;
  /**
   * Worklist fields this study has no matching study_attribute for. Always
   * empty now: a study lacking one is refused with ATTRIBUTES_MISSING.
   */
  unresolvedFields: Array<{ worklistName: string; fieldName: string }>;
  /**
   * Every worklist that now covers the study: those working with its status
   * attribute, and those naming none. Empty: its records are in no queue yet.
   */
  worklists?: string[];
}

/** PATCH /workflows/:id/assignments/:aid — the same assignment, under another status attribute. */
export interface ChangeAssignmentAttributeResponse {
  msg: string;
  assignmentId: number;
  statusAttributeName: string;
  previousStatusAttributeName: string;
  /** Every worklist that now covers the study. Empty: its records are in no queue yet. */
  worklists: string[];
}

/**
 * Body for `POST /workflows/:id/status-attributes`: defines an attribute on
 * (study, workflow.entity_name) so it can be assigned.
 */
export interface CreateStatusAttributeBody {
  studyId: number;
  /** Stored name: letters, digits and underscores, not starting with a digit. */
  attributeName: string;
  displayName: string;
  /** Catalog type. A workflow status attribute is always `text`. */
  dataType?: 'text' | 'int' | 'date' | 'timestamp';
  description?: string;
  displayOrder?: number;
  changeReasonDetail: string;
}

export interface CreateStatusAttributeResponse {
  msg: string;
  /** `study_attribute_id`. */
  id: number;
  /** False when the study already declared it here and it was relabelled. */
  created: boolean;
  studyId: number;
  entityName: string;
  attributeName: string;
  displayName: string;
  /** The catalog type now in force; an already-catalogued name keeps its own. */
  dataType: string;
}

/**
 * A study the workflow could run on: by default one its entity actually
 * reaches, either because records of the entity resolve to it or because it
 * declares attributes on the entity. Offering any other study invites an
 * assignment whose queue can never have a row in it — which is why the rest
 * appear only behind `includeAll`, and then with `reachesEntity` false.
 */
export interface CandidateStudy {
  studyId: number;
  studyIdentifier: string | null;
  studyName: string | null;
  /** Records of the workflow's entity the study holds. 0 = configured, not loaded. */
  recordCount: number;
  /**
   * Attributes this study declares on the workflow's entity — how configured
   * it is for the workflow, which is what the picker shows. 0 = the study has
   * records of the entity but nothing declared on it yet.
   */
  attributeCount: number;
  /**
   * Whether the workflow's entity reaches this study. Always true in the
   * filtered list; under `includeAll` it marks the rows the filter removes.
   */
  reachesEntity: boolean;
  /** Set when this workflow is already assigned to the study. */
  assignedStatusAttributeName: string | null;
}

/** One record of `GET /workflows/:id/sample-records`, with the asked-for fields' values. */
export interface SampleRecord {
  recordId: number;
  /** Null when the record holds no status of this workflow in that study. */
  statusName: string | null;
  columns: Record<string, unknown>;
  attributes: Record<string, unknown>;
}

export interface SampleRecordsResponse {
  studyId: number;
  /** The study's assignment attribute, or null when the study is not assigned. */
  statusAttributeName: string | null;
  data: SampleRecord[];
}

export interface CandidateStudiesResponse {
  entityName: string;
  /** Echoes the request, so a stale page cannot be read as the wrong list. */
  includeAll: boolean;
  totalCount: number;
  data: CandidateStudy[];
}

/**
 * What an attribute already is on the workflow's entity, across every study:
 *  - STATUS — some workflow already tracks status in it.
 *  - UNUSED — no record holds a value in it yet.
 *  - DATA   — records hold values in it that no workflow governs. The API
 *    refuses it as a status attribute (409 ATTRIBUTE_HOLDS_DATA): the status
 *    guard would lock those values against ordinary edits in every study.
 */
export type StatusAttributeUsage = 'STATUS' | 'UNUSED' | 'DATA';

export interface StatusAttributeCandidate {
  attributeName: string;
  displayName: string | null;
  claimedBy: number | null;
  claimedByName: string | null;
  /** Absent from servers that predate it; treated as usable. */
  usage?: StatusAttributeUsage;
}

/* ------------------------------------------------------------------ */
/* Entity registry                                                    */
/* ------------------------------------------------------------------ */

/** One entry of the registry `workflow.entity_name` is validated against. */
export interface WorkflowEntity {
  entityName: string;
  /** The record table behind it; two entities may share one (storage/pipeline). */
  recordTable: string;
  /**
   * False where this environment carries no records of the entity: a workflow
   * can be authored on it, but no study can be assigned.
   */
  isAvailable: boolean;
  /** Whitelisted ENTITY_COLUMN names, the same list the server will accept. */
  columns: string[];
}

/** `GET /workflows/entities`. */
export interface EntitiesResponse {
  data: WorkflowEntity[];
}

/* ------------------------------------------------------------------ */
/* Field picker                                                       */
/* ------------------------------------------------------------------ */

export interface AvailableField {
  fieldSource: FieldSource;
  fieldName: string;
  displayName?: string | null;
  dataType: string | null;
  /** How many of the workflow's assigned studies define this attribute. */
  availableInStudies: number;
  totalStudies: number;
  /** Which of them: a worklist may only read an attribute every assigned study defines. */
  studyIds: number[];
}

/** `GET /workflows/:id/available-fields` — the picker universe for the workflow's entity. */
export interface AvailableFieldsResponse {
  entityName: string;
  totalStudies: number;
  data: AvailableField[];
}

/* ------------------------------------------------------------------ */
/* Portability                                                        */
/* ------------------------------------------------------------------ */

/** Portable document: no surrogate ids, no version, no assignments. */
export interface PortableDocument {
  workflowName: string;
  entityName: string;
  description: string | null;
  statuses: Array<Omit<DocStatus, 'newName'>>;
  transitions: Array<Omit<DocTransition, 'newName'>>;
  worklists: Array<Omit<DocWorklist, 'newName'>>;
}

export interface ExportEnvelope {
  formatVersion: number;
  sourceEnvironment: string | null;
  exportedAt: string;
  exportedBy: string;
  document: PortableDocument;
}

/** `validateOnly: true` resolution report. */
export interface ImportReport {
  valid: boolean;
  nameCollision: boolean;
  missingRoles: string[];
  missingHandlers: string[];
  /** false when the envelope's formatVersion is newer than this environment reads. */
  formatVersionSupported: boolean;
  /** The entity the import will land on, after any `entityName` override. */
  entityName: string;
  errors: Array<{ path: string; message: string }>;
}

export interface ImportResponse {
  msg: string;
  id: number;
  workflowState: WorkflowState;
  version: number;
  report: ImportReport;
}
