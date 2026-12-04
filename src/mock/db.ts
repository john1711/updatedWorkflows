/**
 * In-browser stand-in for icoreDB, shaped after the v2 workflow schema
 * (workflow-worklist-field-design §2) and seeded with its §4 sample data.
 *
 * Tables are kept close to the DDL so the handlers in `server.ts` read like
 * the queries in the design: `workflow`, `workflow_status`,
 * `workflow_transition` (+ `transition_role` as `roleIds`),
 * `workflow_assignment`, `worklist` (+ `worklist_status`, `worklist_role`,
 * `worklist_field`, `worklist_filter` inline), plus the existing EAV tables it
 * consumes — `study`, `role`, `study_attribute`, `attribute_master`, and one
 * record table per entity whose `attrs` play `<entity>_attribute_value`.
 *
 * A record's position in a workflow is the EAV attribute named by the
 * assignment's `statusAttributeName`, holding `workflow_status_id` as text —
 * exactly as the design stores it. Absence = not entered.
 *
 * Persisted to localStorage so a demo survives a reload; `resetMockDb()`
 * restores the seed.
 */

import type {
  DocWorklistField, FieldSource, FilterOperator, FilterValueSource, WorkflowState, WorklistType,
} from '@/features/workflows/types';

interface RoleRow { roleId: number; roleName: string }
interface UserRow { userId: number; userName: string; fullName: string }
/** Which user the dev identity switcher offers for a role (dev server: user_role). */
interface UserRoleRow { roleId: number; userId: number }
interface StudyRow { studyId: number; studyIdentifier: string; shortName: string }
interface AttributeMasterRow { attributeName: string; dataType: string }
interface StudyAttributeRow {
  studyAttributeId: number;
  /** Null, as icorev5 allows: declared for the entity in every study. */
  studyId: number | null;
  entity: string;
  attributeName: string;
  displayName: string;
}
export interface WorkflowRow {
  workflowId: number;
  workflowName: string;
  entityName: string;
  description: string | null;
  workflowState: WorkflowState;
  version: number;
  dateCreated: string;
  createdBy: string;
  dateModified: string | null;
  modifiedBy: string | null;
}
export interface StatusRow {
  workflowStatusId: number;
  workflowId: number;
  statusName: string;
  /** workflow_status.status_stage: the author's own grouping, null when unset. */
  statusStage: string | null;
  sequenceOrder: number;
  isInitial: boolean;
  isFinal: boolean;
}
interface TransitionRow {
  workflowTransitionId: number;
  workflowId: number;
  transitionName: string;
  fromStatusId: number | null;
  toStatusId: number;
  requiresApproval: boolean;
  /** transition_role */
  roleIds: number[];
}
export interface AssignmentRow {
  workflowAssignmentId: number;
  workflowId: number;
  studyId: number;
  statusAttributeName: string;
  dateCreated: string;
  createdBy: string;
}
export interface FilterRow {
  roleId: number | null;
  fieldSource: FieldSource;
  fieldName: string;
  operator: FilterOperator;
  valueSource: FilterValueSource | null;
  /** worklist_filter.value_literal — set only for the LITERAL value source. */
  valueLiteral: string | null;
}
export interface WorklistRow {
  worklistId: number;
  workflowId: number;
  worklistName: string;
  worklistType: WorklistType;
  handlerName: string | null;
  isActive: boolean;
  displayOrder: number;
  /** worklist_status */
  statusIds: number[];
  /** worklist_role */
  roleIds: number[];
  /** worklist_field */
  fields: DocWorklistField[];
  /** worklist_filter */
  filters: FilterRow[];
  /**
   * worklist.status_attribute_name: the one status attribute it works with,
   * covering the studies assigned with it. Absent/null = every study.
   */
  statusAttributeName?: string | null;
}
export interface RecordRow {
  id: number;
  studyId: number;
  /** Fixed entity-table columns (ENTITY_COLUMN). */
  columns: Record<string, string>;
  /** `<entity>_attribute_value`, one live row per name. */
  attrs: Record<string, string>;
}
/** `aud_<entity>_attribute_value`, narrowed to what history needs. */
interface AuditRow {
  entity: string;
  recordId: number;
  attributeName: string;
  fromValue: string | null;
  toValue: string | null;
  dateChanged: string;
  changedBy: string;
  changeReasonDetail: string | null;
}

export interface MockDb {
  schemaVersion: number;
  seq: number;
  roles: RoleRow[];
  users: UserRow[];
  userRoles: UserRoleRow[];
  studies: StudyRow[];
  attributeMaster: AttributeMasterRow[];
  studyAttributes: StudyAttributeRow[];
  /** ENTITY_COLUMN whitelist per entity (config/entityFields.json). */
  entityColumns: Record<string, Array<{ name: string; dataType: string }>>;
  workflows: WorkflowRow[];
  statuses: StatusRow[];
  transitions: TransitionRow[];
  assignments: AssignmentRow[];
  worklists: WorklistRow[];
  records: Record<string, RecordRow[]>;
  audit: AuditRow[];
}

/** Bumped whenever the seed's shape changes, so stale browser copies are dropped. */
const SCHEMA_VERSION = 4;
const STORAGE_KEY = 'workflow-v2-schema.mock-db';

/* ------------------------------------------------------------------ */
/* Seed                                                               */
/* ------------------------------------------------------------------ */

/** Deterministic PRNG so every fresh seed is the same demo. */
function prng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

const iso = (d: Date) => d.toISOString();

function seed(): MockDb {
  const rand = prng(20260722);
  const pick = <T,>(xs: T[]): T => xs[Math.floor(rand() * xs.length)];

  const roles: RoleRow[] = [
    { roleId: 1, roleName: 'Workflow Admin' },
    { roleId: 3, roleName: 'Image Reviewer' },
    { roleId: 4, roleName: 'Analyst' },
    { roleId: 5, roleName: 'QC Lead' },
    { roleId: 6, roleName: 'Senior Analyst' },
    { roleId: 7, roleName: 'Lab Tech' },
    { roleId: 8, roleName: 'Consent Officer' },
  ];
  const users: UserRow[] = [
    { userId: 101, userName: 'admin@indx.ai', fullName: 'Ada Admin' },
    { userId: 102, userName: 'rita.reviewer', fullName: 'Rita Reyes' },
    { userId: 103, userName: 'ravi.reviewer', fullName: 'Ravi Rao' },
    { userId: 104, userName: 'quinn.lead', fullName: 'Quinn Liu' },
    { userId: 105, userName: 'lee.tech', fullName: 'Lee Tan' },
    { userId: 106, userName: 'ana.analyst', fullName: 'Ana Alvarez' },
    { userId: 107, userName: 'omar.analyst', fullName: 'Omar Okafor' },
    { userId: 108, userName: 'sam.senior', fullName: 'Sam Singh' },
    { userId: 109, userName: 'kim.tech', fullName: 'Kim Park' },
  ];
  // The pairs /_dev/identities serves: one user per role, as the dev
  // database's user_role table does.
  const userRoles: UserRoleRow[] = [
    { roleId: 1, userId: 101 },
    { roleId: 3, userId: 102 },
    { roleId: 4, userId: 106 },
    { roleId: 5, userId: 104 },
    { roleId: 6, userId: 108 },
    { roleId: 7, userId: 105 },
  ];
  const studies: StudyRow[] = [
    { studyId: 3, studyIdentifier: 'LIP-003', shortName: 'Lung Imaging Pilot' },
    { studyId: 5, studyIdentifier: 'BBC-005', shortName: 'Breast Biopsy Cohort' },
    { studyId: 9, studyIdentifier: 'CSR-009', shortName: 'Colon Screening' },
    { studyId: 11, studyIdentifier: 'PMR-011', shortName: 'Prostate MRI' },
    { studyId: 12, studyIdentifier: 'DRM-012', shortName: 'Dermatology Atlas' },
  ];
  const attributeMaster: AttributeMasterRow[] = [
    { attributeName: 'image_workflow_status', dataType: 'text' },
    { attributeName: 'consent_workflow_status', dataType: 'text' },
    { attributeName: 'image_modality', dataType: 'text' },
    { attributeName: 'scan_date', dataType: 'date' },
    { attributeName: 'tumor_stage', dataType: 'text' },
    { attributeName: 'biopsy_site', dataType: 'text' },
    { attributeName: 'slice_count', dataType: 'int' },
    { attributeName: 'assigned_reviewer', dataType: 'text' },
    { attributeName: 'assigned_analyst', dataType: 'text' },
    { attributeName: 'actioned_by', dataType: 'text' },
    { attributeName: 'sample_workflow_status', dataType: 'text' },
    { attributeName: 'tissue_type', dataType: 'text' },
  ];
  const entityColumns: MockDb['entityColumns'] = {
    storage: [
      { name: 'storage_barcode', dataType: 'text' },
      { name: 'storage_type', dataType: 'text' },
      { name: 'created_by', dataType: 'text' },
      { name: 'date_created', dataType: 'date' },
    ],
    case_sample: [
      { name: 'case_sample_barcode', dataType: 'text' },
      { name: 'sample_type', dataType: 'text' },
      { name: 'created_by', dataType: 'text' },
      { name: 'date_created', dataType: 'date' },
    ],
    accession: [
      { name: 'accession_number', dataType: 'text' },
      { name: 'created_by', dataType: 'text' },
      { name: 'date_created', dataType: 'date' },
    ],
    subject: [
      { name: 'subject_identifier', dataType: 'text' },
      { name: 'created_by', dataType: 'text' },
      { name: 'date_created', dataType: 'date' },
    ],
  };

  let saId = 1;
  const studyAttributes: StudyAttributeRow[] = [];
  const defineAttr = (studyId: number, entity: string, attributeName: string, displayName: string) =>
    studyAttributes.push({ studyAttributeId: saId++, studyId, entity, attributeName, displayName });
  const STORAGE_COMMON: Array<[string, string]> = [
    ['image_workflow_status', 'Image workflow status'],
    ['image_modality', 'Modality'],
    ['scan_date', 'Scan date'],
    ['tumor_stage', 'Tumor stage'],
    ['assigned_reviewer', 'Assigned reviewer'],
    ['assigned_analyst', 'Assigned analyst'],
    ['actioned_by', 'Actioned by'],
  ];
  for (const studyId of [3, 5, 9]) {
    for (const [name, label] of STORAGE_COMMON) defineAttr(studyId, 'storage', name, label);
  }
  // Every study Single Image is assigned to defines every attribute its
  // worklists read — assigning or saving is refused otherwise
  // (ATTRIBUTES_MISSING). Only study 5's records hold biopsy_site values.
  for (const studyId of [3, 5, 9]) defineAttr(studyId, 'storage', 'biopsy_site', 'Biopsy site');
  // Study 9 lacks scan_date's sibling slice_count; study 3 has it.
  defineAttr(3, 'storage', 'slice_count', 'Slice count');
  // A second workflow governs study 3 / storage through its own attribute.
  defineAttr(3, 'storage', 'consent_workflow_status', 'Consent workflow status');
  // Study 11 has storage attributes but no status attribute yet: assigning it
  // exercises the "create attribute" path.
  for (const [name, label] of STORAGE_COMMON.filter(([n]) => n !== 'image_workflow_status')) {
    defineAttr(11, 'storage', name, label);
  }
  for (const studyId of [3, 5]) {
    defineAttr(studyId, 'case_sample', 'sample_workflow_status', 'Sample workflow status');
    defineAttr(studyId, 'case_sample', 'tissue_type', 'Tissue type');
  }

  /* -- Workflow 1: Single Image over storage (§4) ------------------- */
  const t0 = new Date('2026-07-22T09:00:00Z');
  const workflows: WorkflowRow[] = [
    {
      workflowId: 1,
      workflowName: 'Single Image',
      entityName: 'storage',
      description: 'Image QC and actionability review, from selection to completion.',
      workflowState: 'Active',
      version: 4,
      dateCreated: iso(t0),
      createdBy: 'admin@indx.ai',
      dateModified: iso(new Date('2026-08-03T14:20:00Z')),
      modifiedBy: 'admin@indx.ai',
    },
    {
      workflowId: 2,
      workflowName: 'Consent Review',
      entityName: 'storage',
      description: 'Second workflow on study 3 / storage, tracked in its own status attribute.',
      workflowState: 'Active',
      version: 2,
      dateCreated: iso(new Date('2026-08-10T10:00:00Z')),
      createdBy: 'admin@indx.ai',
      dateModified: iso(new Date('2026-08-11T10:00:00Z')),
      modifiedBy: 'admin@indx.ai',
    },
    {
      workflowId: 3,
      workflowName: 'Single Image (case_sample)',
      entityName: 'case_sample',
      description: 'The Single Image state machine exported and re-imported over case_sample (§6.4). Not yet assigned.',
      workflowState: 'Draft',
      version: 1,
      dateCreated: iso(new Date('2026-09-01T08:30:00Z')),
      createdBy: 'admin@indx.ai',
      dateModified: null,
      modifiedBy: null,
    },
  ];

  const statuses: StatusRow[] = [
    { workflowStatusId: 1, workflowId: 1, statusName: 'Selected', statusStage: 'Intake', sequenceOrder: 1, isInitial: true, isFinal: false },
    { workflowStatusId: 2, workflowId: 1, statusName: 'QC Passed', statusStage: 'QC', sequenceOrder: 2, isInitial: false, isFinal: false },
    { workflowStatusId: 3, workflowId: 1, statusName: 'QC Failed', statusStage: 'QC', sequenceOrder: 3, isInitial: false, isFinal: false },
    { workflowStatusId: 4, workflowId: 1, statusName: 'Actionable', statusStage: 'Triage', sequenceOrder: 4, isInitial: false, isFinal: false },
    { workflowStatusId: 5, workflowId: 1, statusName: 'Not Actionable', statusStage: 'Triage', sequenceOrder: 5, isInitial: false, isFinal: false },
    { workflowStatusId: 6, workflowId: 1, statusName: 'Completed', statusStage: 'Closed', sequenceOrder: 6, isInitial: false, isFinal: true },
    // Workflow 2
    { workflowStatusId: 7, workflowId: 2, statusName: 'Consent Pending', statusStage: null, sequenceOrder: 1, isInitial: true, isFinal: false },
    { workflowStatusId: 8, workflowId: 2, statusName: 'Consent Verified', statusStage: null, sequenceOrder: 2, isInitial: false, isFinal: true },
    { workflowStatusId: 9, workflowId: 2, statusName: 'Consent Withdrawn', statusStage: null, sequenceOrder: 3, isInitial: false, isFinal: true },
    // Workflow 3 (copy of 1)
    { workflowStatusId: 10, workflowId: 3, statusName: 'Selected', statusStage: null, sequenceOrder: 1, isInitial: true, isFinal: false },
    { workflowStatusId: 11, workflowId: 3, statusName: 'QC Passed', statusStage: null, sequenceOrder: 2, isInitial: false, isFinal: false },
    { workflowStatusId: 12, workflowId: 3, statusName: 'QC Failed', statusStage: null, sequenceOrder: 3, isInitial: false, isFinal: false },
    { workflowStatusId: 13, workflowId: 3, statusName: 'Completed', statusStage: null, sequenceOrder: 4, isInitial: false, isFinal: true },
  ];

  const transitions: TransitionRow[] = [
    { workflowTransitionId: 1, workflowId: 1, transitionName: 'Enter workflow', fromStatusId: null, toStatusId: 1, requiresApproval: false, roleIds: [5] },
    { workflowTransitionId: 2, workflowId: 1, transitionName: 'Selected -> QC Pass', fromStatusId: 1, toStatusId: 2, requiresApproval: false, roleIds: [3, 5] },
    { workflowTransitionId: 3, workflowId: 1, transitionName: 'Selected -> QC Fail', fromStatusId: 1, toStatusId: 3, requiresApproval: false, roleIds: [3, 5] },
    { workflowTransitionId: 4, workflowId: 1, transitionName: 'QC Fail -> Reselect', fromStatusId: 3, toStatusId: 1, requiresApproval: false, roleIds: [3, 5] },
    { workflowTransitionId: 5, workflowId: 1, transitionName: 'QC Pass -> Actionable', fromStatusId: 2, toStatusId: 4, requiresApproval: false, roleIds: [4, 6] },
    { workflowTransitionId: 6, workflowId: 1, transitionName: 'QC Pass -> Not Actionable', fromStatusId: 2, toStatusId: 5, requiresApproval: false, roleIds: [4, 6] },
    { workflowTransitionId: 7, workflowId: 1, transitionName: 'Actionable -> Complete', fromStatusId: 4, toStatusId: 6, requiresApproval: true, roleIds: [4, 6] },
    { workflowTransitionId: 8, workflowId: 1, transitionName: 'Not Actionable -> Complete', fromStatusId: 5, toStatusId: 6, requiresApproval: false, roleIds: [4, 6] },
    // Workflow 2
    { workflowTransitionId: 9, workflowId: 2, transitionName: 'Open consent check', fromStatusId: null, toStatusId: 7, requiresApproval: false, roleIds: [8] },
    { workflowTransitionId: 10, workflowId: 2, transitionName: 'Verify consent', fromStatusId: 7, toStatusId: 8, requiresApproval: true, roleIds: [8] },
    { workflowTransitionId: 11, workflowId: 2, transitionName: 'Record withdrawal', fromStatusId: 7, toStatusId: 9, requiresApproval: true, roleIds: [8] },
    // Workflow 3
    { workflowTransitionId: 12, workflowId: 3, transitionName: 'Enter workflow', fromStatusId: null, toStatusId: 10, requiresApproval: false, roleIds: [5] },
    { workflowTransitionId: 13, workflowId: 3, transitionName: 'Selected -> QC Pass', fromStatusId: 10, toStatusId: 11, requiresApproval: false, roleIds: [3, 5] },
    { workflowTransitionId: 14, workflowId: 3, transitionName: 'Selected -> QC Fail', fromStatusId: 10, toStatusId: 12, requiresApproval: false, roleIds: [3, 5] },
    { workflowTransitionId: 15, workflowId: 3, transitionName: 'QC Pass -> Complete', fromStatusId: 11, toStatusId: 13, requiresApproval: true, roleIds: [4, 6] },
  ];

  const assignments: AssignmentRow[] = [
    { workflowAssignmentId: 1, workflowId: 1, studyId: 3, statusAttributeName: 'image_workflow_status', dateCreated: iso(t0), createdBy: 'admin@indx.ai' },
    { workflowAssignmentId: 2, workflowId: 1, studyId: 5, statusAttributeName: 'image_workflow_status', dateCreated: iso(t0), createdBy: 'admin@indx.ai' },
    { workflowAssignmentId: 3, workflowId: 1, studyId: 9, statusAttributeName: 'image_workflow_status', dateCreated: iso(t0), createdBy: 'admin@indx.ai' },
    { workflowAssignmentId: 4, workflowId: 2, studyId: 3, statusAttributeName: 'consent_workflow_status', dateCreated: iso(new Date('2026-08-10T10:05:00Z')), createdBy: 'admin@indx.ai' },
  ];

  const f = (
    fieldSource: DocWorklistField['fieldSource'],
    fieldName: string,
    displayName: string | null,
    displayOrder: number,
    isVisible: boolean,
    isFilter: boolean,
    // Sortable unless the seed says otherwise: the default the API applies.
    isSortable = true,
  ): DocWorklistField =>
    ({ fieldSource, fieldName, displayName, displayOrder, isVisible, isFilter, isSortable, filterType: null });

  const worklists: WorklistRow[] = [
    {
      worklistId: 1,
      workflowId: 1,
      worklistName: 'Image Reviewer Queue',
      worklistType: 'SYSTEM',
      handlerName: null,
      isActive: true,
      displayOrder: 1,
      statusIds: [1, 3],
      roleIds: [3, 5, 7],
      fields: [
        f('ENTITY_COLUMN', 'storage_barcode', 'Barcode', 1, true, true),
        f('ENTITY_ATTRIBUTE', 'image_modality', 'Modality', 2, true, true),
        f('ENTITY_ATTRIBUTE', 'scan_date', null, 3, true, false),
        f('ENTITY_ATTRIBUTE', 'assigned_reviewer', 'Reviewer', 4, true, false),
      ],
      filters: [
        { roleId: 3, fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'assigned_reviewer', operator: 'EQ', valueSource: 'CURRENT_USER_NAME', valueLiteral: null },
        { roleId: 7, fieldSource: 'ENTITY_COLUMN', fieldName: 'created_by', operator: 'EQ', valueSource: 'CURRENT_USER_NAME', valueLiteral: null },
      ],
    },
    {
      worklistId: 2,
      workflowId: 1,
      worklistName: 'Analyst Action Queue',
      worklistType: 'SYSTEM',
      handlerName: null,
      isActive: true,
      displayOrder: 2,
      statusIds: [2, 4],
      roleIds: [4, 6],
      fields: [
        f('ENTITY_COLUMN', 'storage_barcode', null, 1, true, false),
        f('ENTITY_ATTRIBUTE', 'tumor_stage', 'Stage', 2, true, true),
        f('ENTITY_ATTRIBUTE', 'biopsy_site', null, 3, false, true),
        f('ENTITY_ATTRIBUTE', 'assigned_analyst', 'Analyst', 4, true, false),
        f('ENTITY_ATTRIBUTE', 'actioned_by', 'Actioned by', 5, true, false),
      ],
      filters: [
        { roleId: null, fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'actioned_by', operator: 'NOT_EQ', valueSource: 'CURRENT_USER_NAME', valueLiteral: null },
        { roleId: 4, fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'assigned_analyst', operator: 'EQ', valueSource: 'CURRENT_USER_NAME', valueLiteral: null },
        { roleId: 6, fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'assigned_analyst', operator: 'IS_NOT_EMPTY', valueSource: null, valueLiteral: null },
      ],
    },
    {
      worklistId: 3,
      workflowId: 2,
      worklistName: 'Consent Desk',
      worklistType: 'SYSTEM',
      handlerName: null,
      isActive: true,
      displayOrder: 1,
      statusIds: [7],
      roleIds: [8],
      fields: [
        f('ENTITY_COLUMN', 'storage_barcode', 'Barcode', 1, true, true),
        f('ENTITY_ATTRIBUTE', 'consent_workflow_status', 'Consent status', 2, true, false),
        f('ENTITY_ATTRIBUTE', 'image_modality', 'Modality', 3, true, false),
      ],
      filters: [],
    },
    {
      worklistId: 4,
      workflowId: 3,
      worklistName: 'Sample Reviewer Queue',
      worklistType: 'SYSTEM',
      handlerName: null,
      isActive: true,
      displayOrder: 1,
      statusIds: [10, 12],
      roleIds: [3, 5],
      fields: [
        f('ENTITY_COLUMN', 'case_sample_barcode', 'Barcode', 1, true, true),
        // Carried over from the storage original: unresolved on case_sample
        // until an assignment's study defines it (§6.4).
        f('ENTITY_ATTRIBUTE', 'image_modality', 'Modality', 2, true, true),
      ],
      filters: [],
    },
  ];

  /* -- Records ------------------------------------------------------ */
  const MODALITIES = ['CT', 'MRI', 'X-Ray', 'Ultrasound', 'PET'];
  const STAGES = ['I', 'II', 'IIA', 'IIB', 'III', 'IV'];
  const SITES = ['Left breast, UOQ', 'Right breast, LIQ', 'Axillary node', 'Left breast, retroareolar'];
  const REVIEWERS = ['rita.reviewer', 'ravi.reviewer'];
  const ANALYSTS = ['ana.analyst', 'omar.analyst'];
  const UPLOADERS = ['lee.tech', 'kim.tech'];
  const TYPES = ['DICOM series', 'Whole-slide image', 'Key image'];

  const storage: RecordRow[] = [];
  const audit: AuditRow[] = [];
  let recordId = 1000;

  // Canonical paths through workflow 1 to each status, for a plausible history.
  const PATHS: Record<number, number[]> = {
    1: [1],
    3: [1, 3],
    2: [1, 2],
    4: [1, 2, 4],
    5: [1, 2, 5],
    6: [1, 2, 4, 6],
  };
  const ACTORS: Record<number, string[]> = {
    1: ['quinn.lead'],
    2: REVIEWERS,
    3: REVIEWERS,
    4: ANALYSTS,
    5: ANALYSTS,
    6: ['sam.senior', 'omar.analyst'],
  };
  const statusWeights: Array<[number | null, number]> = [
    [null, 3], [1, 6], [3, 2], [2, 5], [4, 3], [5, 1], [6, 2],
  ];
  const pickStatus = () => {
    const total = statusWeights.reduce((n, [, w]) => n + w, 0);
    let r = rand() * total;
    for (const [s, w] of statusWeights) {
      r -= w;
      if (r <= 0) return s;
    }
    return 1;
  };

  const perStudy: Array<[number, string, number]> = [[3, 'LIP', 26], [5, 'BBC', 20], [9, 'CSR', 14], [11, 'PMR', 8]];
  for (const [studyId, prefix, n] of perStudy) {
    for (let i = 0; i < n; i += 1) {
      recordId += 1;
      const created = new Date(t0.getTime() - Math.floor(rand() * 60) * 86400000);
      const uploader = pick(UPLOADERS);
      const attrs: Record<string, string> = {
        image_modality: pick(MODALITIES),
        scan_date: iso(new Date(created.getTime() - Math.floor(rand() * 20) * 86400000)).slice(0, 10),
        tumor_stage: pick(STAGES),
      };
      if (studyId === 5) attrs.biopsy_site = pick(SITES);
      if (studyId === 3) attrs.slice_count = String(64 + Math.floor(rand() * 400));

      const status = studyId === 11 ? null : pickStatus();
      if (status !== null) {
        if (rand() < 0.8) attrs.assigned_reviewer = pick(REVIEWERS);
        if ([2, 4, 5, 6].includes(status) && rand() < 0.85) attrs.assigned_analyst = pick(ANALYSTS);
        attrs.image_workflow_status = String(status);
        let when = new Date(created.getTime() + 3600000);
        let prev: number | null = null;
        for (const step of PATHS[status]) {
          const actor = step === 2 || step === 3
            ? (attrs.assigned_reviewer ?? pick(REVIEWERS))
            : step === 4 || step === 5
              ? (attrs.assigned_analyst ?? pick(ANALYSTS))
              : pick(ACTORS[step]);
          if (step === 4 || step === 5) attrs.actioned_by = actor;
          audit.push({
            entity: 'storage',
            recordId,
            attributeName: 'image_workflow_status',
            fromValue: prev === null ? null : String(prev),
            toValue: String(step),
            dateChanged: iso(when),
            changedBy: actor,
            changeReasonDetail: prev === null ? 'Selected for image review' : 'Reviewed per SOP-IMG-04',
          });
          prev = step;
          when = new Date(when.getTime() + Math.floor(1 + rand() * 48) * 3600000);
        }
      }
      // Some of study 3 also sit in the consent workflow.
      if (studyId === 3 && rand() < 0.5) {
        const consent = rand() < 0.7 ? 7 : 8;
        attrs.consent_workflow_status = String(consent);
        audit.push({
          entity: 'storage',
          recordId,
          attributeName: 'consent_workflow_status',
          fromValue: null,
          toValue: '7',
          dateChanged: iso(new Date(created.getTime() + 7200000)),
          changedBy: 'admin@indx.ai',
          changeReasonDetail: 'Consent check opened',
        });
        if (consent === 8) {
          audit.push({
            entity: 'storage',
            recordId,
            attributeName: 'consent_workflow_status',
            fromValue: '7',
            toValue: '8',
            dateChanged: iso(new Date(created.getTime() + 86400000)),
            changedBy: 'admin@indx.ai',
            changeReasonDetail: 'Signed form on file',
          });
        }
      }
      storage.push({
        id: recordId,
        studyId,
        columns: {
          storage_barcode: `${prefix}-${String(i + 1).padStart(4, '0')}`,
          storage_type: pick(TYPES),
          created_by: uploader,
          date_created: iso(created).slice(0, 10),
        },
        attrs,
      });
    }
  }

  const caseSample: RecordRow[] = [];
  for (const [studyId, prefix, n] of [[3, 'CS3', 10], [5, 'CS5', 8]] as Array<[number, string, number]>) {
    for (let i = 0; i < n; i += 1) {
      recordId += 1;
      caseSample.push({
        id: recordId,
        studyId,
        columns: {
          case_sample_barcode: `${prefix}-${String(i + 1).padStart(4, '0')}`,
          sample_type: pick(['FFPE block', 'Fresh frozen', 'Blood']),
          created_by: pick(UPLOADERS),
          date_created: iso(new Date(t0.getTime() - i * 86400000)).slice(0, 10),
        },
        attrs: { tissue_type: pick(['Tumor', 'Normal adjacent', 'Lymph node']) },
      });
    }
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    seq: 10000,
    roles,
    users,
    userRoles,
    studies,
    attributeMaster,
    studyAttributes,
    entityColumns,
    workflows,
    statuses,
    transitions,
    assignments,
    worklists,
    records: { storage, case_sample: caseSample, accession: [], subject: [] },
    audit,
  };
}

/* ------------------------------------------------------------------ */
/* Persistence                                                        */
/* ------------------------------------------------------------------ */

let db: MockDb | null = null;

function load(): MockDb {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as MockDb;
      if (parsed?.schemaVersion === SCHEMA_VERSION) return parsed;
    }
  } catch {
    /* fall through to a fresh seed */
  }
  return seed();
}

export function getDb(): MockDb {
  if (!db) db = load();
  return db;
}

export function persist() {
  if (!db) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  } catch {
    /* best-effort: the demo still works for this session */
  }
}

/** Restores the seed. The caller reloads the page so every screen refetches. */
export function resetMockDb() {
  db = seed();
  persist();
}

export function nextId(): number {
  const d = getDb();
  d.seq += 1;
  return d.seq;
}
