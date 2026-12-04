import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { worklistApi } from '../api';
import { WorklistQueueScreen } from '../components/worklist-queue-screen';
import { WorklistsScreen } from '../components/worklists-screen';
import type {
  HistoryResponse, MyWorklist, RecordDetail, RecordsResponse,
  WorklistDetail,
} from '../types';

/**
 * The queue side is where the per-study column resolution shows up, so these
 * cover the two shapes that matter: a study whose attributes are all present,
 * and one where a column comes back `isAvailable: false` and must render as a
 * blank, unsortable, unfilterable column rather than disappearing.
 */

vi.mock('../api', () => ({
  worklistApi: {
    mine: vi.fn(),
    get: vi.fn(),
    records: vi.fn(),
    entryCandidates: vi.fn(),
    record: vi.fn(),
    history: vi.fn(),
    transition: vi.fn(),
  },
}));

const mocked = worklistApi as unknown as Record<string, ReturnType<typeof vi.fn>>;

const MINE: MyWorklist[] = [
  {
    worklistId: 21,
    worklistName: 'Image Reviewer Queue',
    entityName: 'storage',
    worklistType: 'SYSTEM',
    workflowId: 21,
    workflowName: 'Single Image',
    workflowState: 'Active',
    statuses: ['Selected', 'QC Failed'],
    studies: [
      { studyId: 261, studyName: 'Test A', count: 2 },
      { studyId: 262, studyName: 'Test B', count: 1 },
    ],
    totalCount: 3,
  },
];

const DETAIL: WorklistDetail = {
  worklistId: 21,
  worklistName: 'Image Reviewer Queue',
  entityName: 'storage',
  worklistType: 'SYSTEM',
  handlerName: null,
  isActive: true,
  workflowId: 21,
  workflowName: 'Single Image',
  workflowState: 'Active',
  statuses: [
    { id: 67, name: 'Selected' },
    { id: 69, name: 'QC Failed' },
  ],
  studies: [
    { studyId: 261, studyName: 'Test A', studyIdentifier: 'TEST_A' },
    { studyId: 262, studyName: 'Test B', studyIdentifier: 'TEST_B' },
  ],
  narrowedBy: [],
  transitions: [
    { transitionId: 88, transitionName: 'Selected -> QC Pass', fromStatus: 'Selected', toStatus: 'QC Passed', requiresApproval: false },
    { transitionId: 89, transitionName: 'Selected -> QC Fail', fromStatus: 'Selected', toStatus: 'QC Failed', requiresApproval: false },
  ],
  studyId: 261,
  requiresStudySelection: false,
  statusAttributeName: 'image_status',
  columns: [
    {
      fieldName: 'file_path', fieldSource: 'ENTITY_COLUMN', displayName: 'File',
      displayOrder: 1, isVisible: true, isFilter: true,
      isSortable: true, filterType: 'text', isAvailable: true,
    },
    {
      fieldName: 'scan_date', fieldSource: 'ENTITY_ATTRIBUTE', displayName: 'Scan date',
      displayOrder: 2, isVisible: true, isFilter: true,
      isSortable: true, filterType: 'date', isAvailable: true,
    },
  ],
};

// The queue's status column is the assignment's attribute, labelled by the
// study — not one of the authored fields.
const STATUS_COLUMN = { attributeName: 'image_status', displayName: 'Image state' };

const RECORDS: RecordsResponse = {
  studyId: 261,
  statusColumn: STATUS_COLUMN,
  columns: DETAIL.columns!,
  data: [
    {
      recordId: 669271,
      status: { id: 67, name: 'Selected' },
      values: { file_path: '/wfv2_test/a1.svs', scan_date: '2026-01-02' },
    },
    {
      recordId: 669272,
      status: { id: 69, name: 'QC Failed' },
      values: { file_path: '/wfv2_test/a2.svs', scan_date: null },
    },
  ],
  totalCount: 2,
  page: 1,
  count: 50,
};

const RECORD: RecordDetail = {
  recordId: 669271,
  studyId: 261,
  entityName: 'storage',
  statusColumn: STATUS_COLUMN,
  status: { id: 67, name: 'Selected' },
  columns: DETAIL.columns!,
  values: { file_path: '/wfv2_test/a1.svs', scan_date: '2026-01-02' },
  availableTransitions: [
    { transitionId: 88, transitionName: 'Selected -> QC Pass', toStatusId: 68, toStatus: 'QC Passed', requiresApproval: false },
  ],
};

const HISTORY: HistoryResponse = {
  recordId: 669271,
  studyId: 261,
  statusAttributeName: 'image_status',
  data: [
    {
      dateChanged: '2026-09-29T05:33:32.000Z',
      changedBy: 'admin@indx.ai',
      action: 'ENTERED',
      fromStatus: null,
      toStatus: 'Selected',
      changeReasonDetail: 'Seeded for testing',
    },
  ],
};

/** The queue's own detail has no entry transition; this one does. */
const DETAIL_WITH_ENTRY: WorklistDetail = {
  ...DETAIL,
  transitions: [
    { transitionId: 87, transitionName: 'Select image', fromStatus: null, toStatus: 'Selected', requiresApproval: false },
    ...DETAIL.transitions,
  ],
};

/**
 * The e-signature step a transition now ends with. The reason moved out of the
 * transition form and into the signature, so "run" is two clicks with the
 * reason typed between them.
 */
async function sign(reason: string) {
  await userEvent.type(await screen.findByLabelText(/Reason for this operation/), reason);
  await userEvent.click(screen.getByRole('button', { name: /Sign & (run|confirm)/ }));
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mocked.mine.mockResolvedValue(MINE);
  mocked.get.mockResolvedValue(DETAIL);
  mocked.records.mockResolvedValue(RECORDS);
  mocked.record.mockResolvedValue(RECORD);
  mocked.history.mockResolvedValue(HISTORY);
});

describe('WorklistsScreen', () => {
  it('lists the queues with per-study counts', async () => {
    render(
      <MemoryRouter>
        <WorklistsScreen />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Image Reviewer Queue')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument(); // totalCount
    expect(screen.getByText('Test A')).toBeInTheDocument();
    expect(screen.getByText('Selected · QC Failed')).toBeInTheDocument();
  });

  it('explains an empty list as a role grant, not a failure', async () => {
    mocked.mine.mockResolvedValue([]);

    render(
      <MemoryRouter>
        <WorklistsScreen />
      </MemoryRouter>,
    );

    expect(await screen.findByText('No worklists for your role')).toBeInTheDocument();
  });
});

function renderQueue(url = '/worklists/21?studyId=261') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/worklists/:worklistId" element={<WorklistQueueScreen />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('WorklistQueueScreen', () => {
  it('renders the resolved columns and rows', async () => {
    renderQueue();

    expect(await screen.findByText('/wfv2_test/a1.svs')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /File/ })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /Scan date/ })).toBeInTheDocument();
    // A null value renders as a dash, not as "null".
    const row = screen.getByText('/wfv2_test/a2.svs').closest('tr')!;
    expect(within(row).getByText('—')).toBeInTheDocument();
  });

  it('heads the status column with the attribute the assigned study keeps status in', async () => {
    renderQueue();

    // Not a fixed "Status": the assignment names the attribute, and the study
    // names the column.
    await screen.findByText('/wfv2_test/a1.svs');
    expect(screen.getByRole('columnheader', { name: /Image state/ })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: /^Status/ })).not.toBeInTheDocument();
  });

  it('follows the study when its status attribute is labelled differently', async () => {
    mocked.records.mockResolvedValue({
      ...RECORDS,
      statusColumn: { attributeName: 'abbvie_demo_464_image_status', displayName: 'QC state' },
    });

    renderQueue();

    await screen.findByText('/wfv2_test/a1.svs');
    expect(screen.getByRole('columnheader', { name: /QC state/ })).toBeInTheDocument();
  });

  it('says the queue is narrowed rather than letting it read as a short one', async () => {
    mocked.get.mockResolvedValue({ ...DETAIL, narrowedBy: ['qc_performed_by is not you'] });

    renderQueue();

    expect(await screen.findByText('This queue is narrowed for you')).toBeInTheDocument();
    expect(screen.getByText(/qc_performed_by is not you/)).toBeInTheDocument();
    // There is nothing to operate: the predicate is applied server-side and is
    // not one of the filter boxes.
    expect(screen.queryByLabelText(/Filter by qc_performed_by/)).not.toBeInTheDocument();
  });

  it('says nothing about narrowing when the queue has no row filters', async () => {
    renderQueue();

    expect(await screen.findByText('/wfv2_test/a1.svs')).toBeInTheDocument();
    expect(screen.queryByText('This queue is narrowed for you')).not.toBeInTheDocument();
  });

  it('asks for a study when the worklist spans several and none is chosen', async () => {
    mocked.get.mockResolvedValue({ ...DETAIL, studyId: null, requiresStudySelection: true, columns: null });

    renderQueue('/worklists/21');

    expect(await screen.findByText('Choose a study')).toBeInTheDocument();
    // No records request goes out until a study is resolved.
    expect(mocked.records).not.toHaveBeenCalled();
  });

  it('marks an unavailable column and does not offer it as a sort', async () => {
    const columns = [
      DETAIL.columns![0],
      { ...DETAIL.columns![1], isAvailable: false },
    ];
    mocked.get.mockResolvedValue({ ...DETAIL, studyId: 262, columns });
    mocked.records.mockResolvedValue({
      ...RECORDS,
      studyId: 262,
      columns,
      data: [{ recordId: 1, status: { id: 67, name: 'Selected' }, values: { file_path: '/b1.svs', scan_date: null } }],
    });

    renderQueue('/worklists/21?studyId=262');

    await screen.findByText('/b1.svs');
    const header = screen.getByRole('columnheader', { name: /Scan date/ });
    // Available columns get a sort button; unavailable ones must not.
    expect(within(header).queryByRole('button')).not.toBeInTheDocument();
    expect(within(screen.getByRole('columnheader', { name: /File/ })).getByRole('button')).toBeInTheDocument();
  });

  it('keeps an unavailable column out of the filter panel', async () => {
    const columns = [DETAIL.columns![0], { ...DETAIL.columns![1], isAvailable: false }];
    mocked.get.mockResolvedValue({ ...DETAIL, studyId: 262, columns });
    mocked.records.mockResolvedValue({ ...RECORDS, studyId: 262, columns, data: [] });

    renderQueue('/worklists/21?studyId=262');

    await userEvent.click(await screen.findByRole('button', { name: /Filters/ }));
    expect(screen.getByLabelText(/File/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Scan date/)).not.toBeInTheDocument();
  });

  it('puts a column filter under its own column and reports it as a chip', async () => {
    renderQueue();
    await screen.findByText('/wfv2_test/a1.svs');

    await userEvent.click(screen.getByRole('button', { name: /Filters/ }));
    // The input is in the table header, not a panel above the grid.
    const input = screen.getByLabelText('Filter by File');
    expect(input.closest('thead')).not.toBeNull();

    await userEvent.type(input, 'a1');
    const chip = await screen.findByRole('button', { name: 'Remove the File filter' });

    await userEvent.click(chip);
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Remove the File filter' })).not.toBeInTheDocument());
    expect(screen.getByLabelText('Filter by File')).toHaveValue('');
  });

  it('keeps the selection summary in view while the action stays in the header', async () => {
    renderQueue();
    await screen.findByText('/wfv2_test/a1.svs');

    // Exactly one Run transition button, and it is not inside the grid.
    const run = screen.getByRole('button', { name: /Run transition/ });
    expect(run.closest('table')).toBeNull();
    // No selection yet, so there is nothing to summarise.
    expect(screen.queryByText(/selected/)).not.toBeInTheDocument();

    await userEvent.click(screen.getByLabelText('Select record 669271'));

    expect(await screen.findByText(/1 selected/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear selection' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Run transition/ })).toHaveLength(1);
  });

  it('requires a selection before a transition can be run', async () => {
    renderQueue();

    await screen.findByText('/wfv2_test/a1.svs');
    const runButton = screen.getByRole('button', { name: /Run transition/ });
    expect(runButton).toBeDisabled();

    await userEvent.click(screen.getByLabelText('Select record 669271'));
    expect(screen.getByRole('button', { name: /Run transition \(1\)/ })).toBeEnabled();
  });

  it('offers only the legal transitions for a record, with its history', async () => {
    renderQueue();

    await userEvent.click(await screen.findByText('/wfv2_test/a1.svs'));

    // The record detail narrows to what is legal from the current status.
    expect(await screen.findByText('Available to you (1)')).toBeInTheDocument();
    expect(screen.getByText('Selected -> QC Pass')).toBeInTheDocument();
    expect(screen.queryByText('Selected -> QC Fail')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('tab', { name: 'History' }));
    expect(await screen.findByText('Seeded for testing')).toBeInTheDocument();
    expect(screen.getByText('ENTERED')).toBeInTheDocument();
  });

  it('reports a partial bulk transition rather than collapsing it', async () => {
    mocked.transition.mockResolvedValue({
      transitionId: 88,
      transitionName: 'Selected -> QC Pass',
      toStatus: 'QC Passed',
      succeeded: 1,
      failed: 1,
      results: [
        { recordId: 669271, ok: true, studyId: 261, fromStatus: 'Selected', toStatus: 'QC Passed' },
        { recordId: 669272, ok: false, code: 'STATUS_MISMATCH', httpStatus: 409, currentStatus: 'QC Failed' },
      ],
    });

    renderQueue();

    await screen.findByText('/wfv2_test/a1.svs');
    await userEvent.click(screen.getByLabelText('Select record 669271'));
    await userEvent.click(screen.getByLabelText('Select record 669272'));
    await userEvent.click(screen.getByRole('button', { name: /Run transition \(2\)/ }));

    await userEvent.click(await screen.findByText('Selected -> QC Pass'));
    await userEvent.click(screen.getByRole('button', { name: /^Run$/ }));
    await sign('QC reviewed');

    expect(await screen.findByText(/1 of 2 moved/)).toBeInTheDocument();
    expect(screen.getByText('Not moved')).toBeInTheDocument();
    expect(screen.getByText(/Currently QC Failed/)).toBeInTheDocument();
  });

  it('has no add-records affordance: an active workflow takes records on its own', async () => {
    // Auto-entry replaced the picker. A record of an assigned study is in the
    // queue because the workflow is Active, not because someone added it.
    renderQueue();

    await screen.findByText('/wfv2_test/a1.svs');
    expect(screen.queryByRole('button', { name: /Add records/ })).not.toBeInTheDocument();
    expect(mocked.entryCandidates).not.toHaveBeenCalled();
  });

  it('offers only the transitions the selection can run next', async () => {
    mocked.get.mockResolvedValue(DETAIL_WITH_ENTRY);

    renderQueue();

    await screen.findByText('/wfv2_test/a1.svs');

    // 669272 is QC Failed, and no transition in this workflow starts there.
    await userEvent.click(screen.getByLabelText('Select record 669272'));
    expect(screen.getByRole('button', { name: /Run transition \(1\)/ })).toBeDisabled();

    // 669271 is Selected, which has two.
    await userEvent.click(screen.getByLabelText('Select record 669272'));
    await userEvent.click(screen.getByLabelText('Select record 669271'));
    await userEvent.click(screen.getByRole('button', { name: /Run transition \(1\)/ }));

    expect(await screen.findByText('Selected -> QC Pass')).toBeInTheDocument();
    expect(screen.getByText('Selected -> QC Fail')).toBeInTheDocument();
    // Every record the queue shows is in the workflow — auto-entered ones
    // included — so an entry transition has nothing here to act on.
    expect(screen.queryByText('Select image')).not.toBeInTheDocument();
  });

  it('says a mixed selection will only move what a transition starts from', async () => {
    renderQueue();

    await screen.findByText('/wfv2_test/a1.svs');
    await userEvent.click(screen.getByLabelText('Select record 669271'));
    expect(screen.queryByText(/spanning/)).not.toBeInTheDocument();

    await userEvent.click(screen.getByLabelText('Select record 669272'));
    expect(screen.getByText(/spanning Selected, QC Failed/)).toBeInTheDocument();
  });

  it('keeps a moved record in view after it leaves the queue', async () => {
    mocked.transition.mockResolvedValue({
      transitionId: 88,
      transitionName: 'Selected -> QC Pass',
      toStatus: 'QC Passed',
      succeeded: 1,
      failed: 0,
      results: [{ recordId: 669271, ok: true, studyId: 261, fromStatus: 'Selected', toStatus: 'QC Passed' }],
    });

    // QC Passed is not one of this worklist's statuses, so the reload drops it.
    let afterMove = false;
    mocked.records.mockImplementation(async () =>
      afterMove
        ? { ...RECORDS, data: RECORDS.data.filter((r) => r.recordId !== 669271), totalCount: 1 }
        : RECORDS);

    renderQueue();

    await screen.findByText('/wfv2_test/a1.svs');
    await userEvent.click(screen.getByLabelText('Select record 669271'));
    await userEvent.click(screen.getByRole('button', { name: /Run transition \(1\)/ }));
    await userEvent.click(await screen.findByText('Selected -> QC Pass'));

    afterMove = true;
    await userEvent.click(screen.getByRole('button', { name: /^Run$/ }));
    await sign('QC done');
    await screen.findByText(/1 of 1 moved/);
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));

    // Still listed, carrying the status it moved to rather than disappearing.
    const row = (await screen.findByText('/wfv2_test/a1.svs')).closest('tr')!;
    expect(within(row).getByText('QC Passed')).toBeInTheDocument();
    expect(within(row).getByText('moved')).toBeInTheDocument();
    // It is out of the queue, so it cannot be acted on again from here.
    expect(within(row).getByLabelText('Select record 669271')).toBeDisabled();
    expect(screen.getByText(/1 record moved/)).toBeInTheDocument();
    expect(screen.getByText(/left this queue/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText('/wfv2_test/a1.svs')).not.toBeInTheDocument();
    expect(screen.getByText('/wfv2_test/a2.svs')).toBeInTheDocument();
  });

  it('flags a moved record that is still in the queue without duplicating it', async () => {
    mocked.transition.mockResolvedValue({
      transitionId: 89,
      transitionName: 'Selected -> QC Fail',
      toStatus: 'QC Failed',
      succeeded: 1,
      failed: 0,
      results: [{ recordId: 669271, ok: true, studyId: 261, fromStatus: 'Selected', toStatus: 'QC Failed' }],
    });

    // QC Failed IS one of this worklist's statuses, so the record stays.
    let afterMove = false;
    mocked.records.mockImplementation(async () =>
      afterMove
        ? {
            ...RECORDS,
            data: RECORDS.data.map((r) =>
              r.recordId === 669271 ? { ...r, status: { id: 69, name: 'QC Failed' } } : r),
          }
        : RECORDS);

    renderQueue();

    await screen.findByText('/wfv2_test/a1.svs');
    await userEvent.click(screen.getByLabelText('Select record 669271'));
    await userEvent.click(screen.getByRole('button', { name: /Run transition \(1\)/ }));
    await userEvent.click(await screen.findByText('Selected -> QC Fail'));

    afterMove = true;
    await userEvent.click(screen.getByRole('button', { name: /^Run$/ }));
    await sign('QC done');
    await screen.findByText(/1 of 1 moved/);
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));

    await waitFor(() => expect(screen.getAllByText('/wfv2_test/a1.svs')).toHaveLength(1));
    const row = screen.getByText('/wfv2_test/a1.svs').closest('tr')!;
    expect(within(row).getByText('moved')).toBeInTheDocument();
    // Still in the queue, so it remains selectable.
    expect(within(row).getByLabelText('Select record 669271')).toBeEnabled();
    expect(screen.queryByText(/left this queue/)).not.toBeInTheDocument();
  });

  it('will not run a transition without a signed reason', async () => {
    renderQueue();

    await screen.findByText('/wfv2_test/a1.svs');
    await userEvent.click(screen.getByLabelText('Select record 669271'));
    await userEvent.click(screen.getByRole('button', { name: /Run transition \(1\)/ }));
    await userEvent.click(await screen.findByText('Selected -> QC Pass'));
    await userEvent.click(screen.getByRole('button', { name: /^Run$/ }));

    // The signature holds it: nothing typed, and then a reason too short to
    // mean anything.
    const submit = await screen.findByRole('button', { name: /Sign & run/ });
    expect(submit).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/Reason for this operation/), 'QC');
    expect(submit).toBeDisabled();
    expect(screen.getByText(/at least 5 characters/i)).toBeInTheDocument();

    await waitFor(() => expect(mocked.transition).not.toHaveBeenCalled());
  });
});
