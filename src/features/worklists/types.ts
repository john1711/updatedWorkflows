/**
 * Shapes of /api/v2/worklists — the end-user (queue) family.
 *
 * Every endpoint runs the same access -> scope -> queue resolution server-side,
 * so nothing here can widen what the caller's role may see. `columns` is
 * resolved per study: an attribute a study does not define comes back with
 * `isAvailable: false` and a null value rather than being dropped.
 *
 * One field list serves every study (design §3); `studyId` only decides
 * availability. `isVisible` and `isFilter` are independent: a field may be
 * filterable without occupying a column.
 */

import type { FilterType, WorklistType } from '@/features/workflows/types';

export type { FilterType, WorklistType };

/** Runtime field source; CUSTOM worklists report HANDLER for handler columns. */
type RuntimeFieldSource = 'ENTITY_COLUMN' | 'ENTITY_ATTRIBUTE' | 'HANDLER';

/* ------------------------------------------------------------------ */
/* My queues                                                          */
/* ------------------------------------------------------------------ */

export interface MyWorklist {
  worklistId: number;
  worklistName: string;
  /** The workflow's anchor entity — the row grain. */
  entityName: string;
  worklistType: WorklistType;
  workflowId: number;
  workflowName: string;
  /**
   * Only the two runnable states reach a client. A paused (Inactive) workflow
   * is left out of this listing entirely, and opening one of its queues is
   * refused with 409 WORKFLOW_INACTIVE — so no queue here can be paused.
   */
  workflowState: 'Active' | 'Retired';
  /** Status names that make up this queue. */
  statuses: string[];
  studies: Array<{ studyId: number; studyName: string | null; count: number }>;
  totalCount: number;
}

/* ------------------------------------------------------------------ */
/* Queue metadata                                                     */
/* ------------------------------------------------------------------ */

export interface WorklistColumn {
  fieldName: string;
  fieldSource: RuntimeFieldSource;
  /** `display_name`, already falling back to `field_name`. */
  displayName: string;
  displayOrder: number;
  /** Rendered as a grid column. */
  isVisible: boolean;
  /** Offered as a filter control, whether or not it is visible. */
  isFilter: boolean;
  /** Offered as a sort key. Requires isVisible: the server sorts on columns it renders. */
  isSortable: boolean;
  /** Derived from attribute_master.data_type when not set explicitly. */
  filterType: FilterType | null;
  /** false when the study does not define this attribute: shown, but blank and unfilterable. */
  isAvailable: boolean;
}

/** A transition the caller's role may run somewhere in this workflow. */
export interface RoleTransition {
  transitionId: number;
  transitionName: string;
  fromStatus: string | null;
  toStatus: string;
  requiresApproval: boolean;
}

/** A transition available from a specific record's current status. */
export interface AvailableTransition {
  transitionId: number;
  transitionName: string;
  toStatusId: number;
  toStatus: string;
  requiresApproval: boolean;
}

export interface WorklistDetail {
  worklistId: number;
  worklistName: string;
  entityName: string;
  worklistType: WorklistType;
  handlerName: string | null;
  isActive: boolean;
  workflowId: number;
  workflowName: string;
  /** Runnable only: a paused workflow's queue refuses to open at all. */
  workflowState: 'Active' | 'Retired';
  statuses: Array<{ id: number; name: string }>;
  studies: Array<{ studyId: number; studyName: string | null; studyIdentifier: string | null }>;
  /**
   * Server-applied row predicates (`worklist_filter`) in force for this caller,
   * one readable phrase each. They are not clearable from here — the counts,
   * the rows, the record read and the transitions all honour them — so the only
   * thing the client can do is say so. Empty when the queue is unnarrowed.
   */
  narrowedBy: string[];
  transitions: RoleTransition[];
  /** null until a study is chosen on a multi-study worklist. */
  studyId: number | null;
  requiresStudySelection: boolean;
  /** Only present once a study is resolved. */
  statusAttributeName?: string;
  /** Only present once a study is resolved; names the queue's status column. */
  statusColumn?: StatusColumn;
  /** null until a study is chosen. */
  columns: WorklistColumn[] | null;
}

/* ------------------------------------------------------------------ */
/* Records                                                            */
/* ------------------------------------------------------------------ */

export type CellValue = string | number | boolean | null;

/**
 * The queue's status column. Every queue has one, so it is not authored as a
 * field: the field list is one per workflow while the status attribute is per
 * study, and a field row could only ever name one study's attribute.
 * `displayName` is that study's `study_attribute.display_name`, so the header
 * follows the study the queue is showing.
 */
interface StatusColumn {
  attributeName: string;
  displayName: string;
}

export interface QueueRow {
  recordId: number;
  status: { id: number; name: string | null };
  /** One entry per resolved column, keyed by fieldName. */
  values: Record<string, CellValue>;
  /**
   * How many rows of the entity table carry this record id, when that is more
   * than one. The queue lists each id once, so the row shown is the first of
   * them and the others' column values are not displayed — but they share a
   * single status, so a transition here moves all of them.
   *
   * Only possible where the entity table does not enforce its pk: icorev5's
   * `accession` has no primary key and repeats `accession_id`. Absent on a
   * record with the one row it should have.
   */
  duplicateRows?: number;
}

export interface RecordsResponse {
  studyId: number;
  statusColumn: StatusColumn;
  columns: WorklistColumn[];
  data: QueueRow[];
  totalCount: number;
  page: number;
  count: number;
}

export interface RecordsParams {
  studyId?: number;
  /** Serialised as filters[fieldName]=value. The reserved "status" key takes comma-separated names. */
  filters?: Record<string, string>;
  page?: number;
  count?: number;
  /** A column fieldName, or the reserved recordId / status. */
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
}

export interface RecordDetail {
  recordId: number;
  studyId: number;
  entityName: string;
  status: { id: number; name: string | null };
  statusColumn: StatusColumn;
  /** Empty for CUSTOM worklists, which resolve columns in their handler. */
  columns: WorklistColumn[];
  values: Record<string, CellValue>;
  availableTransitions: AvailableTransition[];
}

/* ------------------------------------------------------------------ */
/* Entry candidates                                                   */
/* ------------------------------------------------------------------ */

/**
 * A record in the worklist's study scope that the workflow does not hold — no
 * status row, or one left by another workflow. Since auto-entry these are also
 * in the queue, shown at the initial status; this listing is what the explicit
 * entry path reads.
 */
interface EntryCandidateRow {
  recordId: number;
  values: Record<string, CellValue>;
}

export interface EntryCandidatesResponse {
  studyId: number;
  statusAttributeName: string;
  statusColumn: StatusColumn;
  /**
   * Entry transitions (`fromStatus: null`) the caller's role may run. Empty
   * means the role can see these records but has no way into the workflow.
   */
  entryTransitions: AvailableTransition[];
  /** The queue's resolved columns; the status attribute's own column is always null here. */
  columns: WorklistColumn[];
  data: EntryCandidateRow[];
  totalCount: number;
  page: number;
  count: number;
}

/** As RecordsParams, but the server answers 400 for a status filter or sort. */
export interface EntryCandidatesParams {
  studyId?: number;
  /** Serialised as filters[fieldName]=value. The reserved "status" key is refused. */
  filters?: Record<string, string>;
  page?: number;
  count?: number;
  /** A column fieldName, or the reserved recordId. "status" is refused. */
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
}

/* ------------------------------------------------------------------ */
/* History                                                            */
/* ------------------------------------------------------------------ */

export interface HistoryEntry {
  dateChanged: string;
  changedBy: string | null;
  /** ENTERED / CHANGED / REMOVED, mapped from the audit row's change_reason. */
  action: string;
  fromStatus: string | null;
  toStatus: string | null;
  changeReasonDetail: string | null;
}

export interface HistoryResponse {
  recordId: number;
  studyId: number;
  statusAttributeName: string;
  data: HistoryEntry[];
}

/* ------------------------------------------------------------------ */
/* Transitions                                                        */
/* ------------------------------------------------------------------ */

export interface TransitionRequest {
  recordIds: number[];
  transitionId: number;
  changeReasonDetail: string;
  comment?: string;
  /** Required true when the transition has requiresApproval. */
  confirm?: boolean;
  /**
   * The e-signature that authorises the move, spread in from
   * `buildESignatureModel` — it supplies `changeReasonDetail` and, where a
   * broker could mint one, the credential. See `lib/esignature.ts`.
   */
  username?: string;
  password?: string;
  kc_token?: string;
}

/** Per-record outcome. A false `ok` carries a reason instead of failing the request. */
export interface TransitionResult {
  recordId: number;
  ok: boolean;
  studyId?: number;
  fromStatus?: string | null;
  toStatus?: string;
  /** NOT_IN_SCOPE, TRANSITION_FAILED, or a runtime guard code. */
  code?: string;
  httpStatus?: number;
  currentStatus?: string | null;
}

export interface TransitionResponse {
  transitionId: number;
  transitionName: string;
  toStatus: string;
  succeeded: number;
  failed: number;
  results: TransitionResult[];
}
