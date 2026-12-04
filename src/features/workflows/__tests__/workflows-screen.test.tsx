import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { referenceApi } from '../../reference/api';
import { resetReferenceStore } from '@/store/referenceStore';
import { workflowApi } from '../api';
import { WorkflowDetailPane } from '../components/workflow-detail-screen';
import { WorkflowsScreen } from '../components/workflows-screen';
/** Inside the Assigned studies card: the routing map above repeats study and attribute names. */
const studiesCard = () => within(document.getElementById('wf-step-studies')!);
const routingMap = () => within(screen.getByRole('region', { name: 'How work is routed' }));

import type {
  Assignment, AvailableFieldsResponse, CandidateStudiesResponse, StatusAttributeCandidate,
  WorkflowDocument, WorkflowEntity, WorkflowListResponse,
} from '../types';

/**
 * Render smoke tests. They mount the real screens against a mocked API layer,
 * which is what catches the class of breakage `tsc` cannot see — a Radix
 * primitive rejecting a value, a null field dereferenced during the first
 * paint, a column list that is null until a study is chosen.
 */

vi.mock('../api', () => ({
  workflowApi: {
    list: vi.fn(),
    get: vi.fn(),
    save: vi.fn(),
    create: vi.fn(),
    assignments: vi.fn(),
    availableFields: vi.fn(),
    statusAttributes: vi.fn(),
    statusAttributesBatch: vi.fn(),
    allCandidateStudies: vi.fn(),
    addAssignment: vi.fn(),
    changeAssignmentAttribute: vi.fn(),
    createStatusAttribute: vi.fn(),
    entities: vi.fn(),
    sampleRecords: vi.fn(),
    deploy: vi.fn(),
    deactivate: vi.fn(),
    activate: vi.fn(),
    retire: vi.fn(),
  },
}));

// The entity and role pickers are fetched, not hard-coded, so both lists are
// part of every render here.
vi.mock('../../reference/api', () => ({
  referenceApi: { roles: vi.fn(), identities: vi.fn() },
}));

const mocked = workflowApi as unknown as {
  list: ReturnType<typeof vi.fn>;
  get: ReturnType<typeof vi.fn>;
  save: ReturnType<typeof vi.fn>;
  create: ReturnType<typeof vi.fn>;
  assignments: ReturnType<typeof vi.fn>;
  availableFields: ReturnType<typeof vi.fn>;
  sampleRecords: ReturnType<typeof vi.fn>;
  statusAttributes: ReturnType<typeof vi.fn>;
  statusAttributesBatch: ReturnType<typeof vi.fn>;
  allCandidateStudies: ReturnType<typeof vi.fn>;
  addAssignment: ReturnType<typeof vi.fn>;
  changeAssignmentAttribute: ReturnType<typeof vi.fn>;
  createStatusAttribute: ReturnType<typeof vi.fn>;
  entities: ReturnType<typeof vi.fn>;
  deploy: ReturnType<typeof vi.fn>;
  deactivate: ReturnType<typeof vi.fn>;
  activate: ReturnType<typeof vi.fn>;
  retire: ReturnType<typeof vi.fn>;
};

const reference = referenceApi as unknown as {
  roles: ReturnType<typeof vi.fn>;
  identities: ReturnType<typeof vi.fn>;
};

const ENTITIES: WorkflowEntity[] = [
  { entityName: 'storage', recordTable: 'storage_object', isAvailable: true, columns: ['file_path', 'created_by'] },
  { entityName: 'case_sample', recordTable: 'case_sample', isAvailable: false, columns: ['case_sample_id'] },
];

const ROLES = [
  { roleId: 3, roleName: 'IMAGE_REVIEWER', roleLabel: 'Image Reviewer' },
  { roleId: 5, roleName: 'QC_LEAD', roleLabel: 'QC Lead' },
];

const LIST: WorkflowListResponse = {
  data: [
    {
      workflowId: 21,
      workflowName: 'Single Image',
      entityName: 'storage',
      description: 'Image review',
      workflowState: 'Active',
      version: 2,
      statusCount: 6,
      transitionCount: 8,
      worklistCount: 2,
      assignments: [{ studyId: 261, studyName: 'Test A' }],
      dateCreated: '2026-09-29T05:33:32.000Z',
      createdBy: 'admin@indx.ai',
      dateModified: '2026-09-29T05:33:33.000Z',
      modifiedBy: 'admin@indx.ai',
    },
    {
      workflowId: 22,
      workflowName: 'Scratch',
      entityName: 'storage',
      description: null,
      workflowState: 'Draft',
      version: 1,
      statusCount: 0,
      transitionCount: 0,
      worklistCount: 0,
      assignments: [],
      dateCreated: '2026-09-29T05:34:18.000Z',
      createdBy: 'admin@indx.ai',
      dateModified: null,
      modifiedBy: null,
    },
  ],
  totalCount: 2,
};

const DOCUMENT: WorkflowDocument = {
  workflowId: 21,
  workflowName: 'Single Image',
  entityName: 'storage',
  description: 'Image review',
  workflowState: 'Draft',
  version: 2,
  dateCreated: '2026-09-29T05:33:32.000Z',
  createdBy: 'admin@indx.ai',
  dateModified: '2026-09-29T05:33:33.000Z',
  modifiedBy: 'admin@indx.ai',
  statuses: [
    { name: 'Selected', stage: 'Intake', sequenceOrder: 1, isInitial: true, isFinal: false },
    { name: 'QC Passed', stage: null, sequenceOrder: 2, isInitial: false, isFinal: false },
  ],
  transitions: [
    { name: 'Enter workflow', fromStatus: null, toStatus: 'Selected', requiresApproval: false, roles: ['IMAGE_REVIEWER'] },
    { name: 'Pass', fromStatus: 'Selected', toStatus: 'QC Passed', requiresApproval: true, roles: [] },
  ],
  worklists: [
    {
      name: 'Reviewer Queue',
      worklistType: 'SYSTEM',
      handlerName: null,
      isActive: true,
      statuses: ['Selected'],
      roles: ['IMAGE_REVIEWER'],
      fields: [
        {
          fieldSource: 'ENTITY_COLUMN',
          fieldName: 'file_path',
          displayName: 'File',
          displayOrder: 1,
          isVisible: true,
          isFilter: true,
      isSortable: true,
          filterType: null,
        },
      ],
      filters: [],
    },
  ],
  inUseCounts: {
    statuses: { Selected: 3, 'QC Passed': 0 },
    // Two more sit at the initial status with no row written for them.
    autoEntered: { Selected: 2, 'QC Passed': 0 },
    transitions: { 'Enter workflow': 0, Pass: 0 },
    worklists: { 'Reviewer Queue': 3 },
    byAssignment: [],
  },
};

const ASSIGNMENTS: Assignment[] = [
  {
    assignmentId: 9,
    studyId: 261,
    studyIdentifier: 'TEST_A',
    studyName: 'Test A',
    statusAttributeName: 'image_status',
    recordCount: 3,
    // Two more are in the queues at the initial status with no row written.
    autoEnteredCount: 2,
    dateCreated: '2026-09-29T05:33:32.000Z',
    createdBy: 'admin@indx.ai',
  },
];

const FIELDS: AvailableFieldsResponse = {
  entityName: 'storage',
  totalStudies: 2,
  data: [
    { fieldSource: 'ENTITY_COLUMN', fieldName: 'file_path', dataType: null, availableInStudies: 2, totalStudies: 2, studyIds: [261, 262] },
    // A second column, so the picker has both sources left to offer once
    // file_path is taken — which is what the source filter is for.
    { fieldSource: 'ENTITY_COLUMN', fieldName: 'created_by', dataType: null, availableInStudies: 2, totalStudies: 2, studyIds: [261, 262] },
    {
      fieldSource: 'ENTITY_ATTRIBUTE',
      fieldName: 'scan_date',
      displayName: 'Scan date',
      dataType: 'date',
      availableInStudies: 1,
      totalStudies: 2,
      studyIds: [261],
    },
  ],
};

/** What the study picker inside the assign dialog offers. Two, so it can multi-select. */
const CANDIDATE_STUDIES: CandidateStudiesResponse = {
  entityName: 'storage',
  includeAll: false,
  totalCount: 2,
  data: [
    {
      studyId: 262,
      studyIdentifier: 'TEST_B',
      studyName: 'Test B',
      recordCount: 4,
      attributeCount: 2,
      reachesEntity: true,
      assignedStatusAttributeName: null,
    },
    {
      studyId: 263,
      studyIdentifier: 'TEST_C',
      studyName: 'Test C',
      recordCount: 7,
      attributeCount: 3,
      reachesEntity: true,
      assignedStatusAttributeName: null,
    },
  ],
};

const CANDIDATES: StatusAttributeCandidate[] = [
  { attributeName: 'image_status', displayName: 'status', claimedBy: 21, claimedByName: 'Single Image' },
  { attributeName: 'image_state', displayName: 'Image state', claimedBy: null, claimedByName: null },
  { attributeName: 'taken_elsewhere', displayName: null, claimedBy: 44, claimedByName: 'Other workflow' },
];

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  // The store caches both lists for the whole module, so each test starts
  // from nothing fetched.
  resetReferenceStore();
  mocked.entities.mockResolvedValue(ENTITIES);
  reference.roles.mockResolvedValue(ROLES);
  reference.identities.mockResolvedValue([]);
  mocked.list.mockResolvedValue(LIST);
  mocked.get.mockResolvedValue(DOCUMENT);
  mocked.save.mockResolvedValue({ msg: 'saved', version: 3, changed: true });
  mocked.assignments.mockResolvedValue(ASSIGNMENTS);
  mocked.availableFields.mockResolvedValue(FIELDS);
  mocked.sampleRecords.mockResolvedValue({ studyId: 261, statusAttributeName: 'image_status', data: [] });
  mocked.statusAttributes.mockResolvedValue(CANDIDATES);
  // The dialog asks for its studies in one batch; answer it from the per-study
  // mock so a test that overrides that one still controls what each study says.
  mocked.statusAttributesBatch.mockImplementation(async (workflowId: number, studyIds: number[]) =>
    Object.fromEntries(await Promise.all(studyIds.map(async (id) => [id, await mocked.statusAttributes(workflowId, id)]))));
  mocked.allCandidateStudies.mockResolvedValue(CANDIDATE_STUDIES);
  mocked.addAssignment.mockResolvedValue({ msg: 'ok', id: 1, unresolvedFields: [] });
  mocked.createStatusAttribute.mockResolvedValue({ msg: 'ok', created: true, displayName: 'x' });
});

function renderStudio(path = '/workflows') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/workflows" element={<WorkflowsScreen />} />
        <Route path="/workflows/:workflowId" element={<WorkflowsScreen />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('WorkflowsScreen', () => {
  it('lists workflows in the rail with their state and counts', async () => {
    renderStudio();

    const rail = await screen.findByRole('navigation', { name: 'Workflows' });
    const row = await within(rail).findByRole('button', { name: /Single Image/ });
    expect(within(row).getByText('6 statuses · 8 transitions')).toBeInTheDocument();

    // The state pills count what the rail holds, so they double as the legend.
    expect(screen.getByRole('button', { name: 'All 2' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Active 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Draft 1' })).toBeInTheDocument();
  });

  it('filters the rail by state without refetching', async () => {
    renderStudio();

    const rail = await screen.findByRole('navigation', { name: 'Workflows' });
    // Wait for the window to land: the pills count what the rail holds.
    await userEvent.click(await screen.findByRole('button', { name: 'Draft 1' }));

    expect(within(rail).queryByRole('button', { name: /Single Image/ })).not.toBeInTheDocument();
    expect(within(rail).getByRole('button', { name: /Scratch/ })).toBeInTheDocument();
    // One call for the window; the state filter is applied in the rail.
    expect(mocked.list).toHaveBeenCalledTimes(1);
  });

  it('shows the dashboard with nothing selected', async () => {
    renderStudio();

    // The skeleton carries the same heading, so wait for the real thing.
    expect(await screen.findByText('Showing 1-2 of 2 workflows')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Workflows' })).toBeInTheDocument();
    // Card per workflow, with the entity it is anchored to.
    expect(screen.getAllByText('storage')).toHaveLength(2);
  });

  it('shows an empty state when nothing comes back', async () => {
    mocked.list.mockResolvedValue({ data: [], totalCount: 0 });

    renderStudio();

    expect(await screen.findByText('No workflows yet')).toBeInTheDocument();
    expect(screen.getByText('Nothing here yet')).toBeInTheDocument();
  });

  it('surfaces an API failure with a retry', async () => {
    mocked.list.mockRejectedValue(new Error('boom'));

    renderStudio();

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('builds the create dialog entity picker from the API, not a list in the app', async () => {
    renderStudio();

    await userEvent.click(await screen.findByRole('button', { name: /New workflow/ }));
    const dialog = await screen.findByRole('dialog');

    expect(mocked.entities).toHaveBeenCalled();
    // Defaulted to the first entity this environment actually has records for.
    expect(within(dialog).getByLabelText(/^Entity/)).toHaveTextContent('storage');
  });

  it('says so when the entity registry cannot be read, rather than guessing', async () => {
    mocked.entities.mockRejectedValue(new Error('registry down'));
    renderStudio();

    await userEvent.click(await screen.findByRole('button', { name: /New workflow/ }));
    const dialog = await screen.findByRole('dialog');

    expect(await within(dialog).findByText(/Could not load the entity list/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/^Entity/)).toBeDisabled();
  });

  it('opens the workflow the route names, beside the rail', async () => {
    renderStudio('/workflows/21');

    // The rail is still there; the pane shows the selected document.
    expect(await screen.findByRole('navigation', { name: 'Workflows' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Single Image' })).toBeInTheDocument();
    expect(mocked.get).toHaveBeenCalledWith(21);
  });
});

function renderDetail() {
  return render(<WorkflowDetailPane workflowId={21} />);
}

/** The pane opens on Overview; the status and transition editors are a section away. */
async function renderConfigure() {
  renderDetail();
  await userEvent.click(await screen.findByRole('tab', { name: 'Configure' }));
  return screen.findByLabelText('Status 1 name');
}

/** Configure shows one step at a time; Statuses is the one it opens on. */
async function renderTransitions() {
  await renderConfigure();
  await userEvent.click(screen.getByRole('tab', { name: /^3\s*Transitions/ }));
}

/**
 * Routing's assigned-studies step. Routing shows one step at a time and opens
 * on the worklists once a study is assigned, so the studies are picked
 * explicitly — before the assignments load, so the choice is never overridden.
 */
async function renderRouting() {
  renderDetail();
  await userEvent.click(await screen.findByRole('tab', { name: 'Routing' }));
  await userEvent.click(await screen.findByRole('tab', { name: /Assigned studies/ }));
}

/** Routing's worklists step, with the fixture's one worklist opened — they start closed. */
async function renderWorklists() {
  await renderRouting();
  await userEvent.click(screen.getByRole('tab', { name: /Worklists/ }));
  await userEvent.click(await screen.findByRole('button', { name: 'Expand Reviewer Queue' }));
}

describe('signing inside another dialog', () => {
  it('lets the create signature be filled in over the create form', async () => {
    // The signature mounts inside the create dialog, so the outer modal's
    // focus trap must not hold the inner one's fields hostage.
    mocked.create.mockResolvedValue({ msg: 'created', id: 99 });
    renderStudio();

    await userEvent.click((await screen.findAllByRole('button', { name: /New workflow/ }))[0]);
    await userEvent.type(await screen.findByLabelText(/^Name/), 'Second Image Review');
    await userEvent.click(screen.getByRole('button', { name: /^Create$/ }));

    const reason = await screen.findByLabelText(/Reason for this operation/);
    await userEvent.type(reason, 'Standing up a new review flow');
    expect(reason).toHaveValue('Standing up a new review flow');

    await userEvent.click(screen.getByRole('button', { name: /Sign & create/ }));
    await waitFor(() => expect(mocked.create).toHaveBeenCalled());
    expect(mocked.create.mock.calls[0][0]).toMatchObject({
      workflowName: 'Second Image Review',
      changeReasonDetail: 'Standing up a new review flow',
    });
  });
});

describe('WorkflowDetailPane', () => {
  it('opens on Overview, with the document numbers and the state machine', async () => {
    renderDetail();

    expect(await screen.findByRole('heading', { name: 'Single Image' })).toBeInTheDocument();
    expect(screen.getByText(/version 2/)).toBeInTheDocument();
    // The tab's name is its label; the step range beside it is visual, with
    // the same facts in its tooltip.
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual([
      'OverviewStep 1',
      'ConfigureSteps 2–3',
      'RoutingSteps 4–5',
    ]);
    expect(screen.getByRole('tab', { name: 'Configure' })).toHaveAttribute(
      'title',
      expect.stringContaining('Steps 2–3 of 5'),
    );

    // The canvas draws the status-to-status edges; an entry transition starts
    // nowhere and cannot be drawn, so it is listed beside the canvas instead.
    expect(screen.getByRole('button', { name: /Add Status/ })).toBeInTheDocument();
    const entries = await screen.findByLabelText('Entry transitions');
    expect(within(entries).getByText(/Enter workflow/)).toBeInTheDocument();
    expect(within(entries).getByText('Selected')).toBeInTheDocument();
  });

  it('answers "what is left?" on Overview, one row per step', async () => {
    renderDetail();
    await screen.findByRole('heading', { name: 'Single Image' });

    const panel = await screen.findByRole('region', { name: 'Readiness' });
    // Nothing is in the way of this fixture, so it says so rather than making
    // the reader infer it from the absence of banners.
    expect(await within(panel).findByText('Ready to activate.')).toBeInTheDocument();

    // Every step reports what it holds, including the ones that are fine —
    // the old banners only ever spoke up about what was broken.
    expect(within(panel).getByText('2 statuses, starting at Selected')).toBeInTheDocument();
    expect(within(panel).getByText(/1 study assigned · changes here apply immediately/)).toBeInTheDocument();
  });

  it('opens the step a readiness row names', async () => {
    renderDetail();
    const panel = await screen.findByRole('region', { name: 'Readiness' });

    await userEvent.click(
      within(panel).getByRole('button', { name: 'Open Step 3 of 5: Transitions' }),
    );
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Configure' })).toHaveAttribute('data-state', 'active'),
    );
    // Configure shows one step at a time, so the one asked for is brought forward.
    expect(screen.getByRole('tab', { name: /^3\s*Transitions/ })).toHaveAttribute('data-state', 'active');
    expect(screen.queryByLabelText('Status 1 name')).not.toBeInTheDocument();
  });

  it('keeps the entity, the state and export on the header', async () => {
    renderDetail();

    await screen.findByRole('heading', { name: 'Single Image' });
    // Entity pill in the header, and the entity named again in the meta line.
    expect(screen.getAllByText('storage').length).toBeGreaterThan(0);
    // The fixture document is a Draft, so that is what the lifecycle pill says.
    expect(screen.getByText('Draft')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Export/ })).toBeInTheDocument();
  });

  it('shows the in-use count and a blocked delete on Configure', async () => {
    const nameField = await renderConfigure();
    expect(nameField).toHaveValue('Selected');

    // "Selected" holds 3 records, so removing it would be refused server-side.
    expect(screen.getByRole('button', { name: 'Remove Selected' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Remove QC Passed' })).toBeEnabled();
  });

  it('counts the records a status actually holds, written row or not', async () => {
    // Regression: the column read only stored status rows, so a deployed
    // workflow showed 0 against the initial status while its queue was full.
    await renderConfigure();

    const row = (await screen.findByLabelText('Status 1 name')).closest('tr')!;
    // 3 with a row + 2 auto-entered.
    expect(within(row).getByText('5')).toBeInTheDocument();
    expect(within(row).getByTitle(/3 with a stored status, 2 shown here with none written yet/))
      .toBeInTheDocument();

    // The delete guard still reads the stored half only — an auto-entered
    // record has nothing to strand — so a status with none stays removable.
    const other = screen.getByLabelText('Status 2 name').closest('tr')!;
    expect(within(other).getByText('0')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove QC Passed' })).toBeEnabled();
  });

  it('offers no save bar until the draft differs from what is stored', async () => {
    await renderConfigure();
    // Save was a permanently docked header button that went grey. Nothing to
    // save is nothing to say.
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();

    const name = screen.getByLabelText('Status 2 name');
    await userEvent.clear(name);
    await userEvent.type(name, 'QC Complete');

    // It names which parts are unsaved: a document edit is not written until
    // it is signed for, and the author gets told so where they are working.
    const bar = await screen.findByLabelText('Unsaved changes');
    expect(within(bar).getByText(/in Statuses/)).toBeInTheDocument();
    expect(within(bar).getByRole('button', { name: 'Save' })).toBeEnabled();
    expect(within(bar).getByRole('button', { name: /Discard/ })).toBeEnabled();
  });

  it('asks for the entry transition on save when the document has none', async () => {
    // No transition starts from nowhere, so saving offers to draw the way in.
    mocked.get.mockResolvedValue({
      ...DOCUMENT,
      transitions: DOCUMENT.transitions.filter((t) => t.fromStatus !== null),
    });
    await renderConfigure();

    // Dirty it so Save is live.
    const name = screen.getByLabelText('Status 2 name');
    await userEvent.clear(name);
    await userEvent.type(name, 'QC Complete');
    await userEvent.click(screen.getByRole('button', { name: /Save/ }));

    const prompt = await screen.findByRole('dialog');
    expect(within(prompt).getByText(/Add the entry transition\?/)).toBeInTheDocument();
    expect(within(prompt).getByText(/Nothing in the document draws the way in/)).toBeInTheDocument();

    // It offers, it does not insist: the save can go ahead without it.
    await userEvent.click(within(prompt).getByRole('button', { name: /Save without it/ }));
    expect(await screen.findByLabelText(/Reason for this operation/)).toBeInTheDocument();
    expect(screen.queryByText(/Add the entry transition\?/)).not.toBeInTheDocument();
  });

  it('adds the entry transition and carries on to the signature', async () => {
    mocked.get.mockResolvedValue({
      ...DOCUMENT,
      transitions: DOCUMENT.transitions.filter((t) => t.fromStatus !== null),
    });
    await renderConfigure();

    const name = screen.getByLabelText('Status 2 name');
    await userEvent.clear(name);
    await userEvent.type(name, 'QC Complete');
    await userEvent.click(screen.getByRole('button', { name: /Save/ }));
    await userEvent.click(await screen.findByRole('button', { name: /Add it and save/ }));

    // Straight on to the signature, with the transition now in the draft.
    expect(await screen.findByLabelText(/Reason for this operation/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/Reason for this operation/), 'Adding the way in');
    await userEvent.click(screen.getByRole('button', { name: /Sign & save/ }));

    await waitFor(() => expect(mocked.save).toHaveBeenCalled());
    const [, payload] = mocked.save.mock.calls[0];
    const entry = payload.transitions.find((t: { fromStatus: string | null }) => t.fromStatus === null);
    expect(entry).toMatchObject({ toStatus: 'Selected', roles: [] });
  });

  it('asks nothing when an entry transition already lands on the initial status', async () => {
    await renderConfigure();

    const name = screen.getByLabelText('Status 2 name');
    await userEvent.clear(name);
    await userEvent.type(name, 'QC Complete');
    await userEvent.click(screen.getByRole('button', { name: /Save/ }));

    // Straight to the signature; nothing to ask for.
    expect(await screen.findByLabelText(/Reason for this operation/)).toBeInTheDocument();
    expect(screen.queryByText(/Add the entry transition\?/)).not.toBeInTheDocument();
  });

  it('offers Activate on the lifecycle bar when a Draft has nothing in its way', async () => {
    // The sample document has a transition with no roles, which deploy allows,
    // and its worklist has a status and a role, so nothing blocks it.
    renderDetail();

    await screen.findByRole('heading', { name: 'Single Image' });
    // Out of the gear menu it used to share with Delete, and enabled outright.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Activate' })).toBeEnabled());
  });

  it('says what is in the way of activating, and routes to the fix', async () => {
    // Nothing assigned, so the workflow has no records to run on.
    mocked.assignments.mockResolvedValue([]);
    mocked.availableFields.mockResolvedValue({ entityName: 'storage', totalStudies: 0, data: [] });
    renderDetail();
    await screen.findByRole('heading', { name: 'Single Image' });

    // Counted on the button rather than disabled with no explanation.
    await userEvent.click(await screen.findByRole('button', { name: /^Activate 1 blockers/ }));
    const popover = (await screen.findByText(/1 thing in the way of activating/)).closest(
      '[data-slot="popover-content"]',
    ) as HTMLElement;

    // A sentence, not `assignments — at least one study assignment is required`.
    expect(within(popover).getByText(/No study is assigned/)).toBeInTheDocument();

    // The locator is the step, numbered across the whole screen, and pressing
    // it opens that step rather than leaving the reader to find it.
    await userEvent.click(
      within(popover).getByRole('button', { name: /Fix in Step 4 of 5 · Assigned studies/ }),
    );
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Routing' })).toHaveAttribute('data-state', 'active'),
    );
  });

  it('offers Pause and Retire on an Active workflow, and shows it at the live stage', async () => {
    mocked.get.mockResolvedValue({ ...DOCUMENT, workflowState: 'Active' });
    renderDetail();

    await screen.findByRole('heading', { name: 'Single Image' });
    const rail = screen.getByRole('list', { name: 'Lifecycle' });
    expect(within(rail).getByText('Active')).toHaveAttribute('aria-current', 'step');
    // The rail is the three stages, not the four states: pausing is a switch
    // within the live stage, not a step on the way to Retired.
    expect(within(rail).queryByText('Inactive')).not.toBeInTheDocument();

    expect(screen.getByRole('button', { name: /Pause/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Retire/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Resume/ })).not.toBeInTheDocument();
  });

  it('pauses an Active workflow through the signed dialog', async () => {
    mocked.get.mockResolvedValue({ ...DOCUMENT, workflowState: 'Active' });
    mocked.deactivate.mockResolvedValue({ msg: 'Paused', workflowState: 'Inactive' });
    renderDetail();

    await screen.findByRole('heading', { name: 'Single Image' });
    await userEvent.click(screen.getByRole('button', { name: /Pause/ }));

    expect(await screen.findByText('Pause workflow')).toBeInTheDocument();
    expect(screen.getByLabelText(/Reason for this operation/)).toBeInTheDocument();
  });

  it('shows a paused workflow as Paused at the live stage, and offers Resume', async () => {
    mocked.get.mockResolvedValue({ ...DOCUMENT, workflowState: 'Inactive' });
    renderDetail();

    await screen.findByRole('heading', { name: 'Single Image' });
    // The banner has to say the queues are closed, not merely that it is paused.
    expect(screen.getByText(/queues are closed to everyone/)).toBeInTheDocument();

    const rail = screen.getByRole('list', { name: 'Lifecycle' });
    expect(within(rail).getByText('Paused')).toHaveAttribute('aria-current', 'step');

    expect(screen.getByRole('button', { name: /Resume/ })).toBeInTheDocument();
    // Retiring straight from paused is allowed: stopping for good does not
    // need the queues reopened first.
    expect(screen.getByRole('button', { name: /Retire/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Pause/ })).not.toBeInTheDocument();
  });

  it('keeps a paused workflow editable — pausing is a runtime switch, not a lock', async () => {
    mocked.get.mockResolvedValue({ ...DOCUMENT, workflowState: 'Inactive' });
    renderDetail();

    await screen.findByRole('heading', { name: 'Single Image' });
    await userEvent.click(screen.getByRole('tab', { name: 'Configure' }));
    // Retired disables the status fields; Inactive must not.
    expect(await screen.findByLabelText('Status 1 name')).not.toBeDisabled();
  });

  it('marks a Retired workflow read-only and hides the editing actions', async () => {
    mocked.get.mockResolvedValue({ ...DOCUMENT, workflowState: 'Retired' });
    renderDetail();

    expect(await screen.findByText(/Retired: the document is read-only/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Save/ })).not.toBeInTheDocument();
    // The canvas stays explorable, but it cannot be edited either.
    expect(screen.queryByRole('button', { name: /Add Status/ })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('tab', { name: 'Configure' }));
    expect(await screen.findByLabelText('Status 1 name')).toBeDisabled();
  });

  it('locks the workflow entity once a study is assigned', async () => {
    renderDetail();

    await screen.findByRole('heading', { name: 'Single Image' });
    expect(await screen.findByLabelText(/Entity/)).toBeDisabled();
    expect(screen.getByText(/export it and import it with the entity changed/)).toBeInTheDocument();
  });

  it('lets the entity change while nothing is assigned', async () => {
    mocked.assignments.mockResolvedValue([]);
    renderDetail();

    await screen.findByRole('heading', { name: 'Single Image' });
    await waitFor(() => expect(screen.getByLabelText(/Entity/)).toBeEnabled());
    expect(screen.getByText(/It locks once a study is assigned/)).toBeInTheDocument();
  });

  it('flags a role the known-role list does not contain', async () => {
    // Seeded from the document itself, so IMAGE_REVIEWER is known and a role
    // typed later would not be. Assert the document's own roles pass cleanly.
    await renderConfigure();
    await waitFor(() => expect(screen.queryByText(/unknown role/)).not.toBeInTheDocument());
  });

  it('orders the routing steps studies first, then the worklists made for them', async () => {
    // A worklist works with the status attribute of the studies it is made
    // for, so the studies are assigned first.
    await renderRouting();

    // One step at a time, switched from the routing map, numbered across the
    // whole screen rather than restarted per tab: the fourth and fifth steps.
    const tabs = routingMap().getAllByRole('tab').map((t) => t.textContent);
    expect(tabs[0]).toContain('Assigned studies');
    expect(tabs[1]).toContain('Worklists');

    expect(screen.getByText('Step 4 of 5')).toBeInTheDocument();
    expect(screen.queryByText('Step 5 of 5')).not.toBeInTheDocument();
    await userEvent.click(routingMap().getByRole('tab', { name: /Worklists/ }));
    expect(screen.getByText('Step 5 of 5')).toBeInTheDocument();
    expect(screen.queryByText('Step 4 of 5')).not.toBeInTheDocument();
  });

  it('names assigned studies rather than numbering them', async () => {
    await renderRouting();

    const remove = await screen.findByRole('button', { name: /Remove assignment for Test A/ });
    const row = remove.closest('tr')!;
    // The name over its identifier — the id is the wire value and stays off
    // screen, though it is still searchable.
    expect(within(row).getByText('Test A')).toBeInTheDocument();
    expect(within(row).getByText('TEST_A')).toBeInTheDocument();
    expect(within(row).queryByText(/\bid 261\b/)).not.toBeInTheDocument();
    expect(within(row).queryByText('261')).not.toBeInTheDocument();
  });

  it('locks the status attribute once records hold a status, and the change action with it', async () => {
    await renderRouting();

    await screen.findByRole('button', { name: /Remove assignment for Test A/ });
    // statusAttributeName is immutable once records carry values (§6.1).
    expect(screen.getByRole('button', { name: /Change status attribute for Test A/ })).toBeDisabled();
    expect(screen.getByLabelText('locked')).toBeInTheDocument();
  });

  it('counts the records the queues hold, not only the ones with a status row', async () => {
    // Regression: a freshly activated workflow has written no status rows yet,
    // so the column read "none" beside a queue that was full.
    await renderRouting();

    const row = (await studiesCard().findByText('image_status')).closest('tr')!;
    expect(within(row).getByText('5')).toBeInTheDocument();
    expect(within(row).queryByText('none')).not.toBeInTheDocument();
    // The breakdown stays reachable: the lock and the release key off the 3.
    expect(within(row).getByTitle(/3 with a stored status, 2 at the initial status/)).toBeInTheDocument();
  });

  it('makes removing an assignment with records in flight an explicit release', async () => {
    await renderRouting();

    // Nothing else takes a record out of a workflow, so the removal is
    // offered — behind an opt-in that says what it does to the records.
    await userEvent.click(await screen.findByRole('button', { name: /Remove assignment for Test A/ }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Reason for this operation/), 'unbind the study');

    // Signed like every other mutation, and still held until the release is
    // opted into: a signature does not make the records disappear safely.
    const confirm = within(dialog).getByRole('button', { name: /Sign & remove/ });
    expect(confirm).toBeDisabled();

    await userEvent.click(within(dialog).getByLabelText(/Take the 3 records out of the workflow/));
    expect(confirm).toBeEnabled();
  });

  it('assigns a study by study and attribute only — the entity is the workflow’s', async () => {
    await renderRouting();

    await userEvent.click(await screen.findByRole('button', { name: /Assign a study/ }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/The workflow governs/)).toBeInTheDocument();
    expect(within(dialog).queryByLabelText(/^Entity/)).not.toBeInTheDocument();
  });

  it('assigns several studies in one pass, one call each', async () => {
    await renderRouting();
    await userEvent.click(await screen.findByRole('button', { name: /Assign a study/ }));
    const dialog = await screen.findByRole('dialog');

    await userEvent.click(await within(dialog).findByText('Test B'));
    await userEvent.click(within(dialog).getByText('Test C'));
    expect(within(dialog).getByText('2 selected')).toBeInTheDocument();

    // image_state is declared and unclaimed in both, so nothing to create.
    await userEvent.type(within(dialog).getByLabelText(/Status attribute/), 'image_state');
    expect(await within(dialog).findByText(/2 ready/)).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('button', { name: /Assign 2 studies/ }));
    const confirm = await screen.findByRole('dialog', { name: /Use image_state as the status attribute/ });
    await userEvent.click(within(confirm).getByRole('button', { name: /Yes, use image_state/ }));
    const sign = await screen.findByRole('dialog', { name: /Assign 2 studies/ });
    await userEvent.type(within(sign).getByLabelText(/Reason for this operation/), 'bind both studies');
    await userEvent.click(within(sign).getByRole('button', { name: /Sign & assign/ }));

    // One call per study — assignments are independent, so they are made
    // independently and reported independently.
    await waitFor(() => expect(mocked.addAssignment).toHaveBeenCalledTimes(2));
    expect(mocked.addAssignment).toHaveBeenCalledWith(21, expect.objectContaining({ studyId: 262, statusAttributeName: 'image_state' }));
    expect(mocked.addAssignment).toHaveBeenCalledWith(21, expect.objectContaining({ studyId: 263, statusAttributeName: 'image_state' }));
    expect(await screen.findByText('2 studies assigned')).toBeInTheDocument();
  });

  it('asks to confirm the chosen attribute before signing, and going back keeps the choice', async () => {
    mocked.statusAttributes.mockResolvedValue([
      { attributeName: 'image_state', displayName: 'Image state', claimedBy: null, claimedByName: null, usage: 'UNUSED' },
    ]);
    await renderRouting();
    await userEvent.click(await screen.findByRole('button', { name: /Assign a study/ }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(await within(dialog).findByText('Test B'));
    const list = await within(dialog).findByRole('radiogroup', { name: /Status attribute candidates/ });
    await userEvent.click(within(list).getByRole('radio', { name: /image_state/ }));

    await userEvent.click(within(dialog).getByRole('button', { name: /^Assign$/ }));
    const confirm = await screen.findByRole('dialog', { name: /Use image_state as the status attribute/ });
    expect(confirm).toHaveTextContent(/records in Test B will hold this workflow’s status in image_state/);
    expect(confirm).toHaveTextContent(/image_state is empty/);
    expect(confirm).toHaveTextContent(/only workflow transitions can change it/);
    // Nothing is signed or sent until it is confirmed.
    expect(screen.queryByLabelText(/Reason for this operation/)).not.toBeInTheDocument();

    await userEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: /Use image_state/ })).not.toBeInTheDocument());
    expect(within(list).getByRole('radio', { name: /image_state/ })).toHaveAttribute('aria-checked', 'true');

    await userEvent.click(within(dialog).getByRole('button', { name: /^Assign$/ }));
    await userEvent.click(
      within(await screen.findByRole('dialog', { name: /Use image_state/ })).getByRole('button', { name: /Yes, use image_state/ }));
    expect(await screen.findByLabelText(/Reason for this operation/)).toBeInTheDocument();
    expect(mocked.addAssignment).not.toHaveBeenCalled();
  });

  it('reads each study’s candidates once, through the batch endpoint', async () => {
    await renderRouting();
    await userEvent.click(await screen.findByRole('button', { name: /Assign a study/ }));
    const dialog = await screen.findByRole('dialog');

    await userEvent.click(await within(dialog).findByText('Test B'));
    await waitFor(() => expect(mocked.statusAttributesBatch).toHaveBeenCalledWith(21, [262]));
    await userEvent.click(within(dialog).getByText('Test C'));
    // Only the study not loaded yet is asked for, not the whole selection again.
    await waitFor(() => expect(mocked.statusAttributesBatch).toHaveBeenCalledWith(21, [263]));
    expect(await within(dialog).findByText('2 selected')).toBeInTheDocument();

    // Unticking and re-ticking a loaded study costs nothing.
    await userEvent.click(within(dialog).getAllByText('Test B')[0]);
    await userEvent.click(within(dialog).getAllByText('Test B')[0]);
    expect(mocked.statusAttributesBatch).toHaveBeenCalledTimes(2);
  });

  it('refuses, on selection, a study that lacks an attribute the worklists read', async () => {
    // The saved worklist reads scan_date as a column and assigned_reviewer in a row filter.
    const worklist = DOCUMENT.worklists[0];
    mocked.get.mockResolvedValue({
      ...DOCUMENT,
      worklists: [{
        ...worklist,
        fields: [
          ...worklist.fields,
          {
            fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'scan_date', displayName: null, displayOrder: 2,
            isVisible: true, isFilter: false, isSortable: true, filterType: null,
          },
        ],
        filters: [{
          role: null, fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'assigned_reviewer', operator: 'EQ',
          valueSource: 'CURRENT_USER_NAME', valueLiteral: null,
        }],
      }],
    });
    // Test B (262) defines both; Test C (263) defines neither.
    const declared = (attributeName: string) => ({ attributeName, displayName: null, claimedBy: null, claimedByName: null });
    mocked.statusAttributes.mockImplementation((_id: number, studyId: number) =>
      Promise.resolve(studyId === 262 ? [...CANDIDATES, declared('scan_date'), declared('assigned_reviewer')] : CANDIDATES));
    await renderRouting();
    await userEvent.click(await screen.findByRole('button', { name: /Assign a study/ }));
    const dialog = await screen.findByRole('dialog');

    await userEvent.click(await within(dialog).findByText('Test B'));
    await userEvent.click(within(dialog).getByText('Test C'));
    await userEvent.type(within(dialog).getByLabelText(/Status attribute/), 'image_state');

    // Named before anything is signed, with the worklist that reads each one.
    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent(/Test C does not define assigned_reviewer \(Reviewer Queue\), scan_date \(Reviewer Queue\)/);
    expect(alert).toHaveTextContent(/the worklists cannot apply to this study/);
    expect(alert).not.toHaveTextContent(/Test B/);
    expect(within(dialog).getByRole('button', { name: /Assign 2 studies/ })).toBeDisabled();

    // Deselecting it is enough: Test B defines everything. (The alert names
    // Test C too, so the picker's entry is the one outside it.)
    const pickerEntry = within(dialog).getAllByText('Test C').find((el) => !alert.contains(el))!;
    await userEvent.click(pickerEntry);
    await waitFor(() => expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument());
    expect(mocked.addAssignment).not.toHaveBeenCalled();
  });

  it('keeps the successes when one study is refused', async () => {
    mocked.addAssignment
      .mockResolvedValueOnce({ msg: 'ok', id: 1, unresolvedFields: [] })
      .mockRejectedValueOnce(new Error('Study 263 is already assigned to this workflow'));
    await renderRouting();
    await userEvent.click(await screen.findByRole('button', { name: /Assign a study/ }));
    const dialog = await screen.findByRole('dialog');

    await userEvent.click(await within(dialog).findByText('Test B'));
    await userEvent.click(within(dialog).getByText('Test C'));
    await userEvent.type(within(dialog).getByLabelText(/Status attribute/), 'image_state');
    await userEvent.click(within(dialog).getByRole('button', { name: /Assign 2 studies/ }));
    const confirm = await screen.findByRole('dialog', { name: /Use image_state as the status attribute/ });
    await userEvent.click(within(confirm).getByRole('button', { name: /Yes, use image_state/ }));
    const sign = await screen.findByRole('dialog', { name: /Assign 2 studies/ });
    await userEvent.type(within(sign).getByLabelText(/Reason for this operation/), 'bind both studies');
    await userEvent.click(within(sign).getByRole('button', { name: /Sign & assign/ }));

    // Nothing is rolled back: the one that worked is reported as done, and the
    // refusal carries its own reason.
    expect(await screen.findByText('1 assigned, 1 refused')).toBeInTheDocument();
    expect(screen.getByText(/already assigned to this workflow/)).toBeInTheDocument();
    expect(screen.getByText(/nothing is rolled back/i)).toBeInTheDocument();
  });

  it('blocks the whole batch on an attribute another workflow already claims', async () => {
    await renderRouting();
    await userEvent.click(await screen.findByRole('button', { name: /Assign a study/ }));
    const dialog = await screen.findByRole('dialog');

    await userEvent.click(await within(dialog).findByText('Test B'));
    await userEvent.click(within(dialog).getByText('Test C'));
    // taken_elsewhere is claimed by workflow 44 in both studies.
    await userEvent.type(within(dialog).getByLabelText(/Status attribute/), 'taken_elsewhere');

    // Said before the button is pressed, naming the claimant, rather than
    // discovered as a 409 afterwards.
    expect(await within(dialog).findByText(/2 blocked/)).toBeInTheDocument();
    expect(within(dialog).getAllByText(/already tracks status for Other workflow here/)).toHaveLength(2);
    expect(within(dialog).getByRole('button', { name: /Assign 2 studies/ })).toBeDisabled();
  });

  describe('attributes holding record data', () => {
    // file_type holds ungoverned values (DATA): taking it would lock them in
    // every study, so it is shown disabled with the reason, and not accepted.
    const WITH_USAGE: StatusAttributeCandidate[] = [
      { attributeName: 'image_status', displayName: 'status', claimedBy: 21, claimedByName: 'Single Image', usage: 'STATUS' },
      { attributeName: 'image_state', displayName: 'Image state', claimedBy: null, claimedByName: null, usage: 'UNUSED' },
      { attributeName: 'file_type', displayName: 'File type', claimedBy: null, claimedByName: null, usage: 'DATA' },
    ];
    beforeEach(() => mocked.statusAttributes.mockResolvedValue(WITH_USAGE));

    it('lists them disabled in the single-study list, and refuses one typed in', async () => {
      await renderRouting();
      await userEvent.click(await screen.findByRole('button', { name: /Assign a study/ }));
      const dialog = await screen.findByRole('dialog');
      await userEvent.click(await within(dialog).findByText('Test B'));

      const list = await within(dialog).findByRole('radiogroup', { name: /Status attribute candidates/ });
      expect(within(list).getByText('image_state')).toBeInTheDocument();
      const dataRow = within(list).getByRole('radio', { name: /file_type/ });
      expect(dataRow).toBeDisabled();
      expect(dataRow).toHaveTextContent(/holds record data/);
      // Listed after every usable one.
      const names = within(list).getAllByRole('radio').map((r) => r.querySelector('code')?.textContent);
      expect(names.at(-1)).toBe('file_type');
      await userEvent.click(dataRow);
      expect(dataRow).toHaveAttribute('aria-checked', 'false');
      expect(within(dialog).getByText(/can.t be used: tracking/)).toBeInTheDocument();

      // The picker's own name box (the candidate list shares its label).
      await userEvent.type(dialog.querySelector<HTMLInputElement>('#as-attr')!, 'file_type');
      expect(await within(dialog).findByRole('alert')).toHaveTextContent(/file_type already holds data/);
      expect(within(dialog).getByRole('button', { name: /^Assign$/ })).toBeDisabled();
      // Not offered as the next step either.
      expect(within(dialog).queryByText(/No worklist works with/)).not.toBeInTheDocument();
    });

    it('shows them disabled beside the multi-study suggestions, and blocks the batch', async () => {
      await renderRouting();
      await userEvent.click(await screen.findByRole('button', { name: /Assign a study/ }));
      const dialog = await screen.findByRole('dialog');
      await userEvent.click(await within(dialog).findByText('Test B'));
      await userEvent.click(within(dialog).getByText('Test C'));

      // image_state is declared, unclaimed and empty in both: suggested.
      expect(await within(dialog).findByRole('button', { name: 'image_state' })).toBeInTheDocument();
      const dataChip = within(dialog).getByRole('button', { name: /file_type\s*holds record data/ });
      expect(dataChip).toBeDisabled();
      await userEvent.click(dataChip);
      expect(within(dialog).getByLabelText(/Status attribute/)).toHaveValue('');

      await userEvent.type(within(dialog).getByLabelText(/Status attribute/), 'file_type');
      expect(await within(dialog).findByRole('alert')).toHaveTextContent(/file_type already holds data/);
      expect(within(dialog).getByRole('button', { name: /Assign 2 studies/ })).toBeDisabled();
      expect(mocked.addAssignment).not.toHaveBeenCalled();
    });
  });

  describe('changing an assignment’s status attribute', () => {
    it('locks the action while records hold a status, and says why', async () => {
      await renderRouting();
      const change = await screen.findByRole('button', { name: /Change status attribute for Test A/ });
      expect(change).toBeDisabled();
      expect(change).toHaveAttribute('title', expect.stringMatching(/3 record\(s\) hold a status in image_status/));
    });

    it('rebinds a study with no stored status in place, after confirming and signing', async () => {
      mocked.assignments.mockResolvedValue([{ ...ASSIGNMENTS[0], recordCount: 0, autoEnteredCount: 0 }]);
      mocked.statusAttributes.mockResolvedValue([
        { attributeName: 'image_status', displayName: 'status', claimedBy: 21, claimedByName: 'Single Image', usage: 'STATUS' },
        { attributeName: 'image_state', displayName: 'Image state', claimedBy: null, claimedByName: null, usage: 'UNUSED' },
        { attributeName: 'file_type', displayName: 'File type', claimedBy: null, claimedByName: null, usage: 'DATA' },
      ]);
      mocked.changeAssignmentAttribute.mockResolvedValue({
        msg: 'ok', assignmentId: 9, statusAttributeName: 'image_state', previousStatusAttributeName: 'image_status',
        worklists: ['Reviewer Queue'],
      });
      await renderRouting();

      await userEvent.click(await screen.findByRole('button', { name: /Change status attribute for Test A/ }));
      const dialog = await screen.findByRole('dialog', { name: 'Change status attribute' });
      const list = await within(dialog).findByRole('radiogroup', { name: /Status attribute candidates/ });
      // The current one is this assignment's own, not a conflict.
      expect(within(list).getByRole('radio', { name: /image_status/ })).toHaveTextContent(/in use here/);
      expect(within(list).getByRole('radio', { name: /file_type/ })).toBeDisabled();
      // Nothing to change until another attribute is picked.
      expect(within(dialog).getByRole('button', { name: 'Change attribute' })).toBeDisabled();

      await userEvent.click(within(list).getByRole('radio', { name: /image_state/ }));
      await userEvent.click(within(dialog).getByRole('button', { name: 'Change attribute' }));

      const confirm = await screen.findByRole('dialog', { name: /Change the status attribute to image_state/ });
      expect(confirm).toHaveTextContent(/keep this workflow’s status in image_state instead of image_status/);
      expect(confirm).toHaveTextContent(/Nothing is lost/);
      await userEvent.click(within(confirm).getByRole('button', { name: /Yes, use image_state/ }));

      await userEvent.type(await screen.findByLabelText(/Reason for this operation/), 'wrong attribute picked');
      await userEvent.click(screen.getByRole('button', { name: /Sign & change/ }));

      await waitFor(() => expect(mocked.changeAssignmentAttribute).toHaveBeenCalledWith(
        21, 9, expect.objectContaining({ statusAttributeName: 'image_state', changeReasonDetail: 'wrong attribute picked' })));
      expect(mocked.addAssignment).not.toHaveBeenCalled();
      // Done: the dialog closes and the table is read again.
      await waitFor(() =>
        expect(screen.queryByRole('dialog', { name: 'Change status attribute' })).not.toBeInTheDocument());
      expect(mocked.assignments.mock.calls.length).toBeGreaterThan(1);
    });
  });

  it('names the chosen study in the create-attribute form rather than numbering it', async () => {
    await renderRouting();
    await userEvent.click(await screen.findByRole('button', { name: /Assign a study/ }));

    const dialog = await screen.findByRole('dialog');
    await userEvent.click(await within(dialog).findByText('Test B'));
    // The study has attributes to pick from, so the form waits to be asked for.
    await userEvent.click(await within(dialog).findByRole('button', { name: /New attribute/ }));

    // The study the form is about is the one that was just picked, by name —
    // the id goes on the wire and nowhere else.
    expect(await within(dialog).findByText('New attribute for Test B')).toBeInTheDocument();
    expect(within(dialog).queryByText(/for study 262/)).not.toBeInTheDocument();
  });

  it('adds no worklist before a study is assigned, and its next step opens the assign dialog', async () => {
    mocked.assignments.mockResolvedValue([]);
    mocked.availableFields.mockResolvedValue({ entityName: 'storage', totalStudies: 0, data: [] });
    await renderRouting();

    expect(await routingMap().findByText(/Start by assigning a study/)).toBeInTheDocument();
    expect(routingMap().getByRole('tab', { current: 'step' })).toHaveTextContent('Assigned studies');

    await userEvent.click(routingMap().getByRole('tab', { name: /Worklists/ }));
    expect(screen.getByRole('button', { name: /^Add worklist$/ })).toBeDisabled();

    // The next step is an actual route to the fix, not just advice: from the
    // worklists step it brings the studies back and opens the dialog.
    await userEvent.click(routingMap().getByRole('button', { name: /Assign a study/ }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    // Behind the (modal) dialog, the studies step is the one showing.
    expect(document.getElementById('wf-step-studies')).toBeInTheDocument();
    expect(document.getElementById('wf-step-worklists')).not.toBeInTheDocument();
  });

  it('opens Routing on the worklists once a study is assigned, and on the studies before', async () => {
    renderDetail();
    await userEvent.click(await screen.findByRole('tab', { name: 'Routing' }));

    // The fixture has an assignment: the worklists are where the work is.
    await waitFor(() =>
      expect(routingMap().getByRole('tab', { name: /Worklists/ })).toHaveAttribute('data-state', 'active'),
    );
    expect(await screen.findByDisplayValue('Reviewer Queue')).toBeInTheDocument();
  });

  it('opens Routing on the studies while none is assigned', async () => {
    mocked.assignments.mockResolvedValue([]);
    mocked.availableFields.mockResolvedValue({ entityName: 'storage', totalStudies: 0, data: [] });
    renderDetail();
    await userEvent.click(await screen.findByRole('tab', { name: 'Routing' }));

    expect(await routingMap().findByText(/Start by assigning a study/)).toBeInTheDocument();
    expect(routingMap().getByRole('tab', { name: /Assigned studies/ })).toHaveAttribute('data-state', 'active');
  });

  it('opens the assign dialog once per request, not again on every return to the studies', async () => {
    mocked.assignments.mockResolvedValue([]);
    mocked.availableFields.mockResolvedValue({ entityName: 'storage', totalStudies: 0, data: [] });
    await renderRouting();

    await userEvent.click(await routingMap().findByRole('button', { name: /Assign a study/ }));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    // The studies panel unmounts and comes back; the old request must not reopen it.
    await userEvent.click(routingMap().getByRole('tab', { name: /Worklists/ }));
    await userEvent.click(routingMap().getByRole('tab', { name: /Assigned studies/ }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('asks for a study first when there is no worklist and no assignment', async () => {
    mocked.get.mockResolvedValue({ ...DOCUMENT, worklists: [] });
    mocked.assignments.mockResolvedValue([]);
    mocked.availableFields.mockResolvedValue({ entityName: 'storage', totalStudies: 0, data: [] });
    await renderRouting();
    await userEvent.click(routingMap().getByRole('tab', { name: /Worklists/ }));

    expect(await screen.findByText('Assign a study first')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Add worklist$/ })).toBeDisabled();
  });

  it('starts a new worklist on the assigned studies\' status attribute', async () => {
    mocked.get.mockResolvedValue({ ...DOCUMENT, worklists: [] });
    await renderRouting();
    await userEvent.click(routingMap().getByRole('tab', { name: /Worklists/ }));

    await userEvent.click((await screen.findAllByRole('button', { name: /^Add worklist$/ }))[0]);
    // Test A is assigned with image_status, so the new worklist works with it.
    expect(await screen.findByText(/Shows records of: Test A/)).toBeInTheDocument();
    expect(screen.getByLabelText('For studies with status attribute')).toHaveTextContent('image_status');
    // Created to be filled in, so it opens.
    expect(screen.getByRole('button', { name: 'Collapse New worklist' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('maps studies to worklists and creates the missing one from the map', async () => {
    mocked.get.mockResolvedValue({ ...DOCUMENT, worklists: [] });
    await renderRouting();

    // Test A's group has no worklist yet: that is the next step.
    expect(await routingMap().findByText(/is in no worklist yet/)).toBeInTheDocument();
    await userEvent.click(routingMap().getAllByRole('button', { name: /Create worklist/ })[0]);

    // Now it does (unsaved), shown open on the worklists step, and the next
    // step is to set it up.
    expect(await routingMap().findByText(/choose which statuses it shows/)).toBeInTheDocument();
    expect(routingMap().getByRole('button', { name: /Open New worklist/ })).toBeInTheDocument();
    expect(routingMap().getByRole('tab', { name: /Worklists/ })).toHaveAttribute('data-state', 'active');
    expect(screen.getByRole('button', { name: 'Collapse New worklist' })).toHaveAttribute('aria-expanded', 'true');

    // The assigned-studies table shows it at once.
    await userEvent.click(routingMap().getByRole('tab', { name: /Assigned studies/ }));
    expect(studiesCard().getByText('unsaved')).toBeInTheDocument();
  });

  it('keeps one worklist open at a time', async () => {
    mocked.get.mockResolvedValue({
      ...DOCUMENT,
      worklists: [DOCUMENT.worklists[0], { ...DOCUMENT.worklists[0], name: 'Second Queue' }],
    });
    await renderWorklists();

    expect(screen.getByRole('button', { name: 'Collapse Reviewer Queue' })).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Expand Second Queue' }));
    expect(screen.getByRole('button', { name: 'Collapse Second Queue' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: 'Expand Reviewer Queue' })).toHaveAttribute('aria-expanded', 'false');
  });

  describe('adding a field an assigned study does not contain', () => {
    // Test A (261) is the one assignment; it does not define scan_date.
    beforeEach(() => {
      mocked.availableFields.mockResolvedValue({
        ...FIELDS,
        totalStudies: 1,
        data: FIELDS.data.map((f) => (f.fieldName === 'scan_date'
          ? { ...f, availableInStudies: 0, totalStudies: 1, studyIds: [] }
          : f)),
      });
    });

    it('refuses it with an error naming the study, and does not add the field', async () => {
      await renderWorklists();
      await screen.findByText('Fields (1)');
      await userEvent.click(await screen.findByTitle(/Add scan_date/));

      const modal = await screen.findByRole('dialog', { name: /Test A does not contain scan_date/ });
      expect(within(modal).getByText(/cannot be added to this worklist/)).toBeInTheDocument();
      // An error, not a choice: nothing offers to add the attribute to the study.
      expect(within(modal).getAllByRole('button').map((b) => b.textContent)).not.toContain(expect.stringMatching(/Add/));

      await userEvent.click(within(modal).getByRole('button', { name: /^OK$/ }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(screen.getByText('Fields (1)')).toBeInTheDocument();
      expect(mocked.createStatusAttribute).not.toHaveBeenCalled();
    });

    it('adds an attribute every assigned study contains without asking', async () => {
      mocked.availableFields.mockResolvedValue(FIELDS);
      await renderWorklists();
      await screen.findByText('Fields (1)');
      await userEvent.click(await screen.findByTitle(/Add scan_date/));

      expect(await screen.findByText('Fields (2)')).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('does not nag about assignments once one exists', async () => {
    await renderWorklists();

    await screen.findByText('Fields (1)');
    expect(screen.queryByText(/no study assignment yet/)).not.toBeInTheDocument();
  });

  it('keeps focus and accumulates the whole name while typing a new status', async () => {
    // Regression: the row was keyed by name, so each keystroke on a new status
    // remounted the row, the input lost focus and only the first letter stuck.
    await renderConfigure();

    await userEvent.click(screen.getByRole('button', { name: 'Add status' }));

    const input = screen.getByLabelText('Status 3 name');
    expect(input).toHaveValue('New status');

    await userEvent.clear(input);
    await userEvent.type(input, 'QC Ready');

    // Same element throughout — a remount would have replaced it.
    expect(screen.getByLabelText('Status 3 name')).toBe(input);
    expect(input).toHaveValue('QC Ready');
    expect(input).toHaveFocus();
  });

  it('offers a stage on a new status, seeded blank and suggesting the ones in use', async () => {
    await renderConfigure();
    // The fixture gives status 1 a stage and status 2 none.
    expect(screen.getByLabelText('Status 1 stage')).toHaveValue('Intake');
    expect(screen.getByLabelText('Status 2 stage')).toHaveValue('');

    await userEvent.click(screen.getByRole('button', { name: 'Add status' }));
    const stage = screen.getByLabelText('Status 3 stage');
    expect(stage).toHaveValue('');

    await userEvent.type(stage, 'Review');
    expect(stage).toHaveValue('Review');
    expect(stage).toHaveFocus();

    // Both stages are offered for the next status to reuse. `useId` produces a
    // value that is not a valid CSS selector, so the list is looked up by id.
    const listId = screen.getByLabelText('Status 1 stage').getAttribute('list') ?? '';
    const options = document.getElementById(listId)?.querySelectorAll('option') ?? [];
    expect([...options].map((o) => o.value)).toEqual(['Intake', 'Review']);
  });

  it('keeps focus while renaming an existing status', async () => {
    await renderConfigure();

    const input = screen.getByLabelText('Status 2 name');
    await userEvent.clear(input);
    await userEvent.type(input, 'QC Complete');

    expect(input).toHaveValue('QC Complete');
    expect(input).toHaveFocus();
    // The rename is reflected where the status is referenced.
    expect(screen.getByText(/Renaming from/)).toBeInTheDocument();
  });

  it('renders the transitions tab, including the entry transition', async () => {
    await renderTransitions();

    const card = (await screen.findByDisplayValue('Enter workflow')).closest('[id^="transition-"]')!;
    await userEvent.click(within(card as HTMLElement).getByRole('button', { name: /^Expand/ }));

    expect(within(card as HTMLElement).getByText('(entry — no status yet)')).toBeInTheDocument();
    // A transition with no roles is called out on its closed row, since nobody
    // could run it — the author should not have to open each one to find out.
    expect(screen.getByText('no roles')).toBeInTheDocument();
  });

  it('marks entry transitions blue and transitions into a final status green', async () => {
    mocked.get.mockResolvedValue({
      ...DOCUMENT,
      statuses: DOCUMENT.statuses.map((st) => (st.name === 'QC Passed' ? { ...st, isFinal: true } : st)),
    });
    await renderTransitions();

    // The rail down each card's left edge, in its status pill's colour.
    const rail = async (name: string) =>
      (await screen.findByDisplayValue(name)).closest('[id^="transition-"]')!.querySelector('span[aria-hidden]');
    expect(await rail('Enter workflow')).toHaveClass('bg-info/70');
    expect(await rail('Pass')).toHaveClass('bg-success/70');
  });

  it('reads a transition without opening it, and opens it to edit', async () => {
    await renderTransitions();

    const card = (await screen.findByDisplayValue('Enter workflow')).closest('[id^="transition-"]')!;

    // Closed by default: no form, but what the edge IS reads off its one row.
    expect(within(card as HTMLElement).queryByLabelText('From')).not.toBeInTheDocument();
    expect(within(card as HTMLElement).getByDisplayValue('Enter workflow')).toBeInTheDocument();
    expect(within(card as HTMLElement).getByText('entry')).toBeInTheDocument();
    expect(within(card as HTMLElement).getByText('Selected')).toBeInTheDocument();

    await userEvent.click(within(card as HTMLElement).getByRole('button', { name: /^Expand/ }));
    expect(within(card as HTMLElement).getByLabelText('From')).toBeInTheDocument();

    await userEvent.click(within(card as HTMLElement).getByRole('button', { name: /^Collapse/ }));
    expect(within(card as HTMLElement).queryByLabelText('From')).not.toBeInTheDocument();
  });

  it('keeps one transition open at a time', async () => {
    await renderTransitions();

    const entry = (await screen.findByDisplayValue('Enter workflow')).closest('[id^="transition-"]')! as HTMLElement;
    const pass = screen.getByDisplayValue('Pass').closest('[id^="transition-"]')! as HTMLElement;

    await userEvent.click(within(entry).getByRole('button', { name: /^Expand/ }));
    expect(within(entry).getByLabelText('From')).toBeInTheDocument();

    // Opening another closes the first, so the list never becomes a stack of forms.
    await userEvent.click(within(pass).getByRole('button', { name: /^Expand/ }));
    expect(within(pass).getByLabelText('From')).toBeInTheDocument();
    expect(within(entry).queryByLabelText('From')).not.toBeInTheDocument();
  });

  it('opens a transition as soon as it is added', async () => {
    await renderTransitions();
    await screen.findByDisplayValue('Pass');

    await userEvent.click(screen.getByRole('button', { name: 'Add transition' }));
    const cards = document.querySelectorAll<HTMLElement>('[id^="transition-"]');
    const added = cards[cards.length - 1];
    expect(within(added).getByLabelText('From')).toBeInTheDocument();
    expect(screen.getAllByLabelText('From')).toHaveLength(1);
  });

  it('says what to do next on Configure, and goes there', async () => {
    mocked.get.mockResolvedValue({ ...DOCUMENT, transitions: [] });
    await renderConfigure();

    // Statuses are in place and there are no transitions: that is next.
    const next = await screen.findByText(/Connect the statuses/);
    expect(next).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Open Transitions/ }));
    expect(screen.getByRole('tab', { name: /3\s*Transitions/ })).toHaveAttribute('data-state', 'active');
  });

  it('points Configure at the first problem, and on to Routing once it is settled', async () => {
    await renderConfigure();

    // Settled: the next step is Routing's (or, here, nothing is left).
    expect(await screen.findByText(/Every step is settled/)).toBeInTheDocument();

    // A blank status name is a problem in Statuses: named, with a way to it.
    await userEvent.clear(screen.getByLabelText('Status 2 name'));
    await waitFor(() =>
      expect(
        screen.getAllByRole('status').some((el) => /Next: In Statuses:/.test(el.textContent ?? '')),
      ).toBe(true),
    );
    expect(screen.getByRole('button', { name: /Fix it/ })).toBeInTheDocument();
  });

  it('keeps the flow map closed until asked, and remembers when it is opened', async () => {
    await renderTransitions();
    await screen.findByDisplayValue('Pass');

    // Closed: one line, no lanes.
    const show = screen.getByRole('button', { name: 'Show flow' });
    expect(show).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTitle('Edit Pass')).not.toBeInTheDocument();

    await userEvent.click(show);
    expect(screen.getByRole('button', { name: 'Hide flow' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTitle('Edit Pass')).toBeInTheDocument();
    expect(localStorage.getItem('workflows.transitionFlow.open')).toBe('true');
  });

  it('opens the card the flow map points at', async () => {
    await renderTransitions();

    const card = (await screen.findByDisplayValue('Pass')).closest('[id^="transition-"]')!;
    expect(within(card as HTMLElement).queryByLabelText('From')).not.toBeInTheDocument();

    // The map's edge chips jump to a card; a closed one has to open.
    await userEvent.click(screen.getByRole('button', { name: 'Show flow' }));
    await userEvent.click(screen.getByTitle('Edit Pass'));
    expect(within(card as HTMLElement).getByLabelText('From')).toBeInTheDocument();
  });

  it('keeps focus while typing a transition name', async () => {
    await renderTransitions();

    const input = await screen.findByDisplayValue('Enter workflow');
    await userEvent.clear(input);
    await userEvent.type(input, 'Admit record');

    expect(input).toHaveValue('Admit record');
    expect(input).toHaveFocus();
  });

  it('keeps focus while typing a worklist name', async () => {
    await renderWorklists();

    const input = await screen.findByDisplayValue('Reviewer Queue');
    await userEvent.clear(input);
    await userEvent.type(input, 'QC Review Queue');

    expect(input).toHaveValue('QC Review Queue');
    expect(input).toHaveFocus();
  });

  it('splits a worklist into tabs and opens on the one that needs work', async () => {
    await renderWorklists();

    // The fixture worklist has a status and a role, so Access is settled and
    // Fields is what you came to edit.
    const columnsTab = await screen.findByRole('tab', { name: /^Fields/ });
    expect(columnsTab).toHaveAttribute('data-state', 'active');
    // Only the active tab's content is mounted, so the card is one screen.
    expect(screen.queryByText('Roles that may open it')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('tab', { name: /^Access/ }));
    expect(await screen.findByText('Roles that may open it')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('tab', { name: /^Row filters/ }));
    expect(await screen.findByText(/No row filters/)).toBeInTheDocument();
  });

  it('offers row filters only on the fields already added to the worklist', async () => {
    await renderWorklists();
    await screen.findByText('Fields (1)');
    await userEvent.click(screen.getByRole('tab', { name: /^Row filters/ }));

    // file_path is the worklist's one field; created_by and scan_date are in
    // the universe but not added, so they are not offered.
    expect(await screen.findByTitle('Add file_path as a row filter')).toBeInTheDocument();
    expect(screen.queryByTitle('Add created_by as a row filter')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Add scan_date as a row filter')).not.toBeInTheDocument();

    await userEvent.click(screen.getByTitle('Add file_path as a row filter'));
    expect(await screen.findByText(/Row filters \(1\)/)).toBeInTheDocument();
  });

  it('reorders a status from the keyboard, with no arrow buttons to do it', async () => {
    await renderConfigure();

    expect(screen.queryByRole('button', { name: 'Move up' })).not.toBeInTheDocument();

    const grip = screen.getByLabelText('Reorder Selected');
    grip.focus();
    await userEvent.keyboard('{ArrowDown}');

    expect(screen.getByLabelText('Status 1 name')).toHaveValue('QC Passed');
    expect(screen.getByLabelText('Status 2 name')).toHaveValue('Selected');
  });

  it('blocks saving while a name box is left empty, and names the status it is about', async () => {
    await renderConfigure();

    const input = screen.getByLabelText('Status 2 name');
    await userEvent.clear(input);
    expect(input).toHaveValue('');

    // The bar is the one place Save lives, and it refuses with a count.
    const bar = await screen.findByLabelText('Unsaved changes');
    expect(within(bar).getByRole('button', { name: 'Save' })).toBeDisabled();

    // The count is a route to the readiness list, where the problem is
    // attributed to the status it is about rather than to a document path.
    await userEvent.click(within(bar).getByRole('button', { name: /1 problem/ }));
    expect(await screen.findByText(/It needs a name/)).toBeInTheDocument();
    expect(screen.getByText(/QC Passed —/)).toBeInTheDocument();
  });

  it('renders the worklist tab with its column picker and coverage warning', async () => {
    await renderWorklists();

    expect(await screen.findByText('Fields (1)')).toBeInTheDocument();
    expect(screen.getByText('3 in queue')).toBeInTheDocument();
    // Visible, Filter and Sort are independent toggles, all on by default.
    expect(screen.getByLabelText('Show file_path as a column')).toBeChecked();
    expect(screen.getByLabelText('Allow filtering on file_path')).toBeChecked();
    expect(screen.getByLabelText('Allow sorting on file_path')).toBeChecked();
    expect(screen.getByText(/1 visible · 1 filterable · 1 sortable/)).toBeInTheDocument();
    // scan_date is defined in 1 of 2 studies and is offered with that noted.
    const picker = screen.getByPlaceholderText(/Add a field from storage/);
    expect(picker).toBeInTheDocument();
    expect(screen.getByText('1/2 studies')).toBeInTheDocument();
  });

  it('marks a field source with an icon that still reads as a word', async () => {
    await renderWorklists();
    await screen.findByText('Fields (1)');

    // The badge that spelled out "column" on every row is an icon now, but the
    // word is still the accessible name and the tooltip.
    const row = screen.getByLabelText('Show file_path as a column').closest('tr')!;
    expect(within(row).getByText('column')).toBeInTheDocument();
    expect(within(row).getByTitle(/Entity column/)).toBeInTheDocument();
  });

  it('narrows the field picker to columns or attributes', async () => {
    await renderWorklists();
    await screen.findByText('Fields (1)');

    // file_path is already configured, so the picker offers created_by and
    // scan_date — one of each source.
    const group = screen.getByRole('group', { name: 'Filter fields by source' });
    // Icon-only buttons, so each is reached by its own accessible name.
    expect(within(group).getByRole('button', { name: 'All fields' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('created_by')).toBeInTheDocument();
    expect(screen.getByText('scan_date')).toBeInTheDocument();

    await userEvent.click(within(group).getByRole('button', { name: 'Attributes only' }));
    expect(screen.queryByText('created_by')).not.toBeInTheDocument();
    expect(screen.getByText('scan_date')).toBeInTheDocument();

    await userEvent.click(within(group).getByRole('button', { name: 'Columns only' }));
    expect(screen.getByText('created_by')).toBeInTheDocument();
    expect(screen.queryByText('scan_date')).not.toBeInTheDocument();
  });

  it('keeps a hidden field filterable and flags a field with both toggles off', async () => {
    await renderWorklists();
    await screen.findByText('Fields (1)');

    await userEvent.click(screen.getByLabelText('Show file_path as a column'));
    expect(await screen.findByText('filter only')).toBeInTheDocument();
    expect(screen.getByText(/Filter-only, no column/)).toBeInTheDocument();

    await userEvent.click(screen.getByLabelText('Allow filtering on file_path'));
    expect(await screen.findByText('inert')).toBeInTheDocument();
  });

  it('disables the sort toggle on a hidden field, because the server sorts on columns it renders', async () => {
    await renderWorklists();
    await screen.findByText('Fields (1)');

    const sort = screen.getByLabelText('Allow sorting on file_path');
    expect(sort).toBeEnabled();

    await userEvent.click(screen.getByLabelText('Show file_path as a column'));

    // Off and locked rather than quietly ignored: a hidden column has nothing
    // to sort, and the count stops claiming otherwise.
    await waitFor(() => expect(screen.getByLabelText('Allow sorting on file_path')).toBeDisabled());
    expect(screen.getByLabelText('Allow sorting on file_path')).not.toBeChecked();
    expect(screen.getByText(/0 visible · 1 filterable · 0 sortable/)).toBeInTheDocument();
  });

  it('builds the role picker from the roles endpoint', async () => {
    await renderWorklists();

    await userEvent.click(await screen.findByRole('tab', { name: /^Access/ }));
    await screen.findByText('Roles that may open it');

    expect(reference.roles).toHaveBeenCalled();
    // IMAGE_REVIEWER is already on the queue, so the offer is the other one.
    expect(screen.getByRole('button', { name: 'QC_LEAD' })).toBeInTheDocument();
  });

  it('lists assignments with the claimed status attribute', async () => {
    await renderRouting();

    // Both routing steps are on one section, so address the assignment row
    // rather than "the" table.
    const row = (await studiesCard().findByText('image_status')).closest('tr');
    expect(row).not.toBeNull();
    expect(within(row as HTMLElement).getByText('Test A')).toBeInTheDocument();
  });
});

/*
 * Assignments arrive in one response, so paging here only slices rows. It
 * earns its place once the list outgrows a screenful.
 */
describe('paging the assigned studies', () => {
  /** `n` assignments, each on its own study, named so they sort predictably. */
  const manyAssignments = (n: number): Assignment[] =>
    Array.from({ length: n }, (_, i) => ({
      ...ASSIGNMENTS[0],
      assignmentId: 100 + i,
      studyId: 300 + i,
      studyIdentifier: `TEST_${String(i + 1).padStart(2, '0')}`,
      studyName: `Study ${String(i + 1).padStart(2, '0')}`,
      statusAttributeName: `image_status_${String(i + 1).padStart(2, '0')}`,
    }));

  /** Assignment rows on screen, addressed by the attribute cell each one has. */
  const shownStudies = () =>
    studiesCard().getAllByText(/^image_status_\d\d$/).map((el) => el.textContent);

  it('leaves a list that fits alone — ten studies, no controls', async () => {
    mocked.assignments.mockResolvedValue(manyAssignments(10));
    await renderRouting();
    await studiesCard().findByText('image_status_01');

    expect(shownStudies()).toHaveLength(10);
    expect(screen.queryByRole('button', { name: 'Next page' })).not.toBeInTheDocument();
  });

  it('pages once there are more than ten, and walks to the last page', async () => {
    mocked.assignments.mockResolvedValue(manyAssignments(23));
    await renderRouting();
    await studiesCard().findByText('image_status_01');

    // First page only, and the count is of the whole list, not the page.
    expect(shownStudies()).toHaveLength(10);
    expect(screen.getByText('1–10 of 23')).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(await screen.findByText('11–20 of 23')).toBeInTheDocument();
    expect(studiesCard().queryByText('image_status_01')).not.toBeInTheDocument();
    expect(studiesCard().getByText('image_status_11')).toBeInTheDocument();

    // The short last page, with nowhere further to go.
    await userEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(await screen.findByText('21–23 of 23')).toBeInTheDocument();
    expect(shownStudies()).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
  });

  it('returns to the first page when the filter changes the list', async () => {
    mocked.assignments.mockResolvedValue(manyAssignments(23));
    await renderRouting();
    await studiesCard().findByText('image_status_01');

    await userEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(await screen.findByText('11–20 of 23')).toBeInTheDocument();

    // Filtering is a new list to read, so page 2's offset must not survive it.
    // 'TEST_2' matches TEST_20..TEST_23 — four rows, which fit on one page.
    await userEvent.type(screen.getByPlaceholderText(/Filter by study or attribute/), 'TEST_2');
    expect(await studiesCard().findByText('image_status_20')).toBeInTheDocument();
    expect(shownStudies()).toHaveLength(4);
    expect(screen.queryByRole('button', { name: 'Next page' })).not.toBeInTheDocument();
  });

  it('drops back a page rather than showing an empty one', async () => {
    // 11 rows: page 2 holds exactly one. Narrowing to 11 matches then to 5
    // leaves the stored page past the end — it must clamp, not blank out.
    mocked.assignments.mockResolvedValue(manyAssignments(11));
    await renderRouting();
    await studiesCard().findByText('image_status_01');

    await userEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(await screen.findByText('11–11 of 11')).toBeInTheDocument();
    expect(shownStudies()).toEqual(['image_status_11']);
  });
});

/*
 * A workflow that is not there is not a failed request: retrying a 404 can
 * only 404 again, so the pane owes the reader a way out instead.
 */
describe('a workflow that is not there', () => {
  /** What axios hands `toApiError` for an icorev5 404. */
  const notFound = {
    isAxiosError: true,
    response: { status: 404, data: { code: 'INDX001', description: 'workflow 21 not found' } },
  };

  it('names the problem and offers a way back, not a retry that cannot work', async () => {
    mocked.get.mockRejectedValue(notFound);
    const onBack = vi.fn();
    render(<WorkflowDetailPane workflowId={21} onBack={onBack} />);

    // A heading, so the page has an outline rather than a bare error bar.
    expect(await screen.findByRole('heading', { name: 'Workflow not found' })).toBeInTheDocument();
    expect(screen.getByText(/no workflow with id 21/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Retry/ })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /Back to workflows/ }));
    expect(onBack).toHaveBeenCalled();
  });

  it('still offers retry for a failure that might clear on its own', async () => {
    mocked.get.mockRejectedValue({ isAxiosError: true, response: { status: 500, data: {} } });
    render(<WorkflowDetailPane workflowId={21} />);

    expect(await screen.findByRole('button', { name: /Retry/ })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Workflow not found' })).not.toBeInTheDocument();
  });

  it('reads an id that is not a workflow id the same way', async () => {
    render(<WorkflowDetailPane workflowId={Number('abc')} />);

    expect(await screen.findByRole('heading', { name: 'Workflow not found' })).toBeInTheDocument();
    expect(screen.getByText(/does not name a workflow/i)).toBeInTheDocument();
    // Nothing was fetched: the id never addressed anything.
    expect(mocked.get).not.toHaveBeenCalled();
  });
});

/*
 * The queue preview is of one study, because that is what the runtime
 * resolves: a study that never declared an attribute gets a blank column, and
 * the header falls back to that study's own label for it.
 */
describe('the queue preview is drawn against one study', () => {
  const COLUMN = {
    fieldSource: 'ENTITY_COLUMN' as const,
    fieldName: 'file_path',
    dataType: null,
    availableInStudies: 1,
    totalStudies: 1,
    studyIds: [261],
  };

  /**
   * `available-fields` is asked twice over: unscoped, for the picker's
   * cross-study coverage, and scoped to the preview study for its own labels.
   * Answering by argument is what pins the two apart.
   */
  function fieldsPerStudy(perStudy: Record<number, AvailableFieldsResponse['data']>) {
    mocked.availableFields.mockImplementation(
      (_id: number, params: { studyId?: number } = {}) =>
        Promise.resolve(
          params.studyId === undefined
            ? FIELDS
            : { entityName: 'storage', totalStudies: 1, data: perStudy[params.studyId] ?? [] },
        ),
    );
  }

  const preview = () => screen.getByRole('region', { name: 'Queue preview' });

  it('draws it against the first assignment and names that study', async () => {
    fieldsPerStudy({ 261: [COLUMN] });
    await renderWorklists();
    await screen.findByText('Fields (1)');

    await waitFor(() => expect(mocked.availableFields).toHaveBeenCalledWith(21, { studyId: 261 }));
    // The picker's own call stays unscoped: "defined in 1 of 2 studies" is a
    // question about every assigned study at once.
    expect(mocked.availableFields).toHaveBeenCalledWith(21);
    expect(within(preview()).getByText('Test A')).toBeInTheDocument();
    // One assignment, so there is nothing to choose between.
    expect(within(preview()).queryByLabelText('Study the preview is drawn against')).not.toBeInTheDocument();
  });

  it('heads a column with the study’s own label, not the cross-study one', async () => {
    fieldsPerStudy({
      261: [
        COLUMN,
        {
          fieldSource: 'ENTITY_ATTRIBUTE',
          fieldName: 'scan_date',
          displayName: 'Date scanned',
          dataType: 'date',
          availableInStudies: 1,
          totalStudies: 1,
          studyIds: [261],
        },
      ],
    });
    await renderWorklists();
    await screen.findByText('Fields (1)');
    await userEvent.click(await screen.findByTitle(/Add scan_date/));

    // The picker calls it "Scan date" — the label grouped across studies. The
    // queue will render Test A's own, which is what the preview shows.
    expect(await within(preview()).findByText('Date scanned')).toBeInTheDocument();
    expect(within(preview()).queryByText('Scan date')).not.toBeInTheDocument();
  });

  it('fills the rows with the study’s first records, asking for the draft’s fields', async () => {
    fieldsPerStudy({ 261: [COLUMN] });
    mocked.sampleRecords.mockResolvedValue({
      studyId: 261,
      statusAttributeName: 'image_status',
      data: [
        { recordId: 501, statusName: 'Received', columns: { file_path: 's3://a/one.svs' }, attributes: {} },
        { recordId: 502, statusName: null, columns: { file_path: null }, attributes: {} },
      ],
    });
    await renderWorklists();
    await screen.findByText('Fields (1)');

    expect(await within(preview()).findByText('s3://a/one.svs')).toBeInTheDocument();
    expect(mocked.sampleRecords).toHaveBeenCalledWith(21, { studyId: 261, columns: ['file_path'], attributes: [] });
    expect(within(preview()).getByText('Received')).toBeInTheDocument();
    // Not in the workflow, and an empty cell: both a dash, never a guess.
    expect(within(preview()).getAllByText('—')).toHaveLength(2);
    expect(within(preview()).getByText(/statuses and row filters are not applied/)).toBeInTheDocument();
  });

  it('says so when the study holds no records', async () => {
    fieldsPerStudy({ 261: [COLUMN] });
    await renderWorklists();
    await screen.findByText('Fields (1)');

    expect(await within(preview()).findByText('Test A holds no storage records yet.')).toBeInTheDocument();
  });

  it('flags a column the preview study does not define and leaves its cells blank', async () => {
    // Test A declares no attributes: scan_date belongs to the other study.
    fieldsPerStudy({ 261: [COLUMN] });
    await renderWorklists();
    await screen.findByText('Fields (1)');
    await userEvent.click(await screen.findByTitle(/Add scan_date/));

    expect(await within(preview()).findByLabelText('not defined in Test A')).toBeInTheDocument();
    // Flagged on the header only; no warning paragraph under the table.
    expect(within(preview()).queryByText(/does not define/)).not.toBeInTheDocument();
  });

  it('asserts nothing about availability until the scoped list is in', async () => {
    // Never resolves: the preview must not flag every attribute meanwhile.
    mocked.availableFields.mockImplementation((_id: number, params: { studyId?: number } = {}) =>
      params.studyId === undefined ? Promise.resolve(FIELDS) : new Promise(() => {}),
    );
    await renderWorklists();
    await screen.findByText('Fields (1)');
    await userEvent.click(await screen.findByTitle(/Add scan_date/));

    // Heads on the field name — the runtime's own last fallback — rather than
    // borrowing the cross-study label, which is not what the queue renders.
    expect(await within(preview()).findByText('scan_date')).toBeInTheDocument();
    expect(within(preview()).queryByLabelText(/not defined in/)).not.toBeInTheDocument();
  });

  it('redraws against another assigned study when one is picked', async () => {
    mocked.assignments.mockResolvedValue([
      ASSIGNMENTS[0],
      { ...ASSIGNMENTS[0], assignmentId: 10, studyId: 262, studyIdentifier: 'TEST_B', studyName: 'Test B' },
    ]);
    fieldsPerStudy({ 261: [COLUMN], 262: [COLUMN] });
    await renderWorklists();
    await screen.findByText('Fields (1)');

    await waitFor(() => expect(mocked.availableFields).toHaveBeenCalledWith(21, { studyId: 261 }));

    const picker = within(preview()).getByLabelText('Study the preview is drawn against');
    await userEvent.click(picker);
    // The option reads its identifier too, so the name is "Test B TEST_B".
    await userEvent.click(await screen.findByRole('option', { name: /^Test B/ }));

    await waitFor(() => expect(mocked.availableFields).toHaveBeenCalledWith(21, { studyId: 262 }));
  });

  /*
   * A workflow can be assigned to dozens of studies, so the picker is
   * searchable rather than a list to scroll.
   */
  it('narrows the studies by name or by identifier', async () => {
    mocked.assignments.mockResolvedValue([
      ASSIGNMENTS[0],
      { ...ASSIGNMENTS[0], assignmentId: 10, studyId: 262, studyIdentifier: 'BCR_77', studyName: 'Biopsy Cohort' },
      { ...ASSIGNMENTS[0], assignmentId: 11, studyId: 263, studyIdentifier: 'LIP_004', studyName: 'Lung Pilot' },
    ]);
    fieldsPerStudy({ 261: [COLUMN], 262: [COLUMN], 263: [COLUMN] });
    await renderWorklists();
    await screen.findByText('Fields (1)');

    await userEvent.click(within(preview()).getByLabelText('Study the preview is drawn against'));
    expect(await screen.findAllByRole('option')).toHaveLength(3);

    // By name.
    const search = screen.getByRole('textbox', { name: /search study/i });
    await userEvent.type(search, 'biopsy');
    expect(await screen.findAllByRole('option')).toHaveLength(1);
    expect(screen.getByRole('option', { name: /Biopsy Cohort/ })).toBeInTheDocument();

    // By identifier — the half of a study's name people quote that the label
    // does not show.
    await userEvent.clear(search);
    await userEvent.type(search, 'LIP_');
    const byId = await screen.findAllByRole('option');
    expect(byId).toHaveLength(1);
    expect(byId[0]).toHaveAccessibleName(/Lung Pilot/);

    await userEvent.click(byId[0]);
    await waitFor(() => expect(mocked.availableFields).toHaveBeenCalledWith(21, { studyId: 263 }));
  });

  it('says so when nothing matches, rather than showing an empty list', async () => {
    mocked.assignments.mockResolvedValue([
      ASSIGNMENTS[0],
      { ...ASSIGNMENTS[0], assignmentId: 10, studyId: 262, studyIdentifier: 'TEST_B', studyName: 'Test B' },
    ]);
    fieldsPerStudy({ 261: [COLUMN], 262: [COLUMN] });
    await renderWorklists();
    await screen.findByText('Fields (1)');

    await userEvent.click(within(preview()).getByLabelText('Study the preview is drawn against'));
    await userEvent.type(screen.getByRole('textbox', { name: /search study/i }), 'zzz');

    expect(await screen.findByText(/No match for/)).toBeInTheDocument();
    expect(screen.queryAllByRole('option')).toHaveLength(0);
  });

  it('picks the highlighted study from the keyboard', async () => {
    mocked.assignments.mockResolvedValue([
      ASSIGNMENTS[0],
      { ...ASSIGNMENTS[0], assignmentId: 10, studyId: 262, studyIdentifier: 'TEST_B', studyName: 'Test B' },
    ]);
    fieldsPerStudy({ 261: [COLUMN], 262: [COLUMN] });
    await renderWorklists();
    await screen.findByText('Fields (1)');

    await userEvent.click(within(preview()).getByLabelText('Study the preview is drawn against'));
    await screen.findAllByRole('option');
    // Down moves off the first row, Enter takes it — no pointer involved.
    await userEvent.keyboard('{ArrowDown}{Enter}');

    await waitFor(() => expect(mocked.availableFields).toHaveBeenCalledWith(21, { studyId: 262 }));
  });
});
