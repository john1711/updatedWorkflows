import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { workflowApi } from '../api';
import { StudyPicker } from '../components/study-picker';
import type { CandidateStudiesResponse } from '../types';

/**
 * The picker offers the studies the workflow's entity reaches, which is a
 * question only the server can answer. These cover the searching path, the
 * entity-scoped framing, the "show all studies" escape hatch for a study
 * configured ahead of its records, and — just as important — the path where
 * the list cannot be loaded, which is what left an author with no way to
 * assign a study at all.
 */

vi.mock('../api', () => ({
  workflowApi: { allCandidateStudies: vi.fn() },
}));

const candidateStudies = workflowApi.allCandidateStudies as unknown as ReturnType<typeof vi.fn>;

const PAGE: CandidateStudiesResponse = {
  entityName: 'storage',
  includeAll: false,
  totalCount: 2,
  data: [
    {
      studyId: 261,
      studyIdentifier: 'WFV2_TEST_A',
      studyName: 'WFV2 Test A',
      recordCount: 12,
      attributeCount: 4,
      reachesEntity: true,
      assignedStatusAttributeName: null,
    },
    // short_name is blank for most real studies, so the identifier is the label.
    {
      studyId: 80,
      studyIdentifier: 'Abbvie_demo_464',
      studyName: null,
      recordCount: 17,
      attributeCount: 9,
      reachesEntity: true,
      assignedStatusAttributeName: null,
    },
  ],
};

/** What `includeAll` adds: a study the entity does not reach at all. */
const UNREACHED = {
  studyId: 7,
  studyIdentifier: 'LEGACY_IMAGING_7',
  studyName: 'Legacy Imaging',
  recordCount: 0,
  attributeCount: 0,
  reachesEntity: false,
  assignedStatusAttributeName: null,
};

const renderPicker = (props: Partial<React.ComponentProps<typeof StudyPicker>> = {}) =>
  render(
    <StudyPicker
      workflowId={21}
      entityName="storage"
      value={[]}
      onChange={vi.fn()}
      {...props}
    />,
  );

beforeEach(() => {
  vi.clearAllMocks();
  candidateStudies.mockResolvedValue(PAGE);
});

describe('StudyPicker', () => {
  it('lists the studies the entity reaches, with their attribute counts', async () => {
    renderPicker();

    expect(await screen.findByText('WFV2 Test A')).toBeInTheDocument();
    expect(screen.getByText('Abbvie_demo_464')).toBeInTheDocument();
    // Study ids are not shown: the name and identifier are what a person
    // recognises, and the id is only ever the wire value.
    expect(screen.queryByText(/^id \d+$/)).not.toBeInTheDocument();
  });

  it('lays the rows out as a grid under a header naming the count column', async () => {
    renderPicker();
    await screen.findByText('WFV2 Test A');

    // The column is headed "Attributes", so the bare number beneath it reads
    // as a count without repeating the word on every row; the entity it is
    // counted over is on the header's title rather than in the 5rem column.
    expect(screen.getByText('Study')).toBeInTheDocument();
    expect(screen.getByText('Attributes').title).toBe('Attributes declared on storage');
    // How configured the study is for the entity, so one with nothing
    // declared on it is visibly unconfigured.
    const row = screen.getByText('WFV2 Test A').closest('button')!;
    expect(within(row).getByText('4')).toBeInTheDocument();
    expect(within(screen.getByText('Abbvie_demo_464').closest('button')!).getByText('9')).toBeInTheDocument();
  });

  it('asks for every study rather than one page of them', async () => {
    renderPicker();
    await screen.findByText('WFV2 Test A');

    // Paging is the endpoint's business, not something the picker makes the
    // user do: it takes the whole set and scrolls it.
    expect(candidateStudies).toHaveBeenCalledWith(21, expect.not.objectContaining({ page: expect.anything() }));
    expect(candidateStudies).toHaveBeenCalledWith(21, expect.not.objectContaining({ count: expect.anything() }));
  });

  it('reports the chosen study id to the caller', async () => {
    const onChange = vi.fn();
    renderPicker({ onChange });

    await userEvent.click(await screen.findByText('WFV2 Test A'));

    expect(onChange).toHaveBeenCalledWith([261], [PAGE.data[0]]);
  });

  it('shows an already assigned study as taken rather than offering it again', async () => {
    candidateStudies.mockResolvedValue({
      ...PAGE,
      data: [{ ...PAGE.data[0], assignedStatusAttributeName: 'image_status' }, PAGE.data[1]],
    });
    const onChange = vi.fn();
    renderPicker({ onChange });

    const row = (await screen.findByText('WFV2 Test A')).closest('button')!;
    expect(row).toBeDisabled();
    // Which attribute took it, not just that something did — that is the
    // detail that explains the refusal if you try anyway.
    expect(within(row).getByText(/assigned, status in image_status/)).toBeInTheDocument();
    await userEvent.click(row);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('searches on the server rather than filtering the page', async () => {
    renderPicker();
    await screen.findByText('WFV2 Test A');

    await userEvent.type(screen.getByLabelText('Search studies'), 'abbvie');

    await waitFor(() =>
      expect(candidateStudies).toHaveBeenCalledWith(21, expect.objectContaining({ searchTerm: 'abbvie' })),
    );
  });

  it('names the selection rather than numbering it', async () => {
    renderPicker({ value: [261] });

    const line = (await screen.findByText(/1 selected/)).closest('p')!;
    expect(within(line).getByText(/WFV2 Test A/)).toBeInTheDocument();
    // The id is the wire value; nothing in the picker shows it.
    expect(screen.queryByText(/\bid 261\b/)).not.toBeInTheDocument();
    expect(screen.queryByText(/\(id/)).not.toBeInTheDocument();
  });

  it('falls back to "Study <id>" only when there is no row behind the selection', async () => {
    // The whole list is loaded, so this is the typed-id path: a label has to
    // come from somewhere, and the id is all there is.
    candidateStudies.mockResolvedValue({ ...PAGE, totalCount: 1, data: [PAGE.data[1]] });
    renderPicker({ value: [261] });

    expect(await screen.findByText(/Study 261/)).toBeInTheDocument();
  });

  it('counts what it is showing, with no truncation to warn about', async () => {
    renderPicker();

    expect(await screen.findByText('2 storage studies.')).toBeInTheDocument();
  });

  it('asks the server for every study once "show all studies" is on', async () => {
    renderPicker();
    await screen.findByText('WFV2 Test A');
    // Off is the default: the entity filter is the right answer most of the time.
    expect(candidateStudies).toHaveBeenCalledWith(21, expect.objectContaining({ includeAll: undefined }));

    candidateStudies.mockResolvedValue({ ...PAGE, includeAll: true, totalCount: 3, data: [...PAGE.data, UNREACHED] });
    await userEvent.click(screen.getByLabelText('Show all studies'));

    // A round-trip, not a client-side filter: the hidden studies were never
    // in the page to begin with.
    await waitFor(() =>
      expect(candidateStudies).toHaveBeenCalledWith(21, expect.objectContaining({ includeAll: true })),
    );
    expect(await screen.findByText('Legacy Imaging')).toBeInTheDocument();
  });

  it('marks the studies the entity does not reach instead of blending them in', async () => {
    candidateStudies.mockResolvedValue({ ...PAGE, includeAll: true, totalCount: 3, data: [...PAGE.data, UNREACHED] });
    renderPicker();

    // Still assignable — the server allows it — but visibly not configured
    // for the entity, which is the whole point of showing the flag.
    const row = (await screen.findByText('Legacy Imaging')).closest('button')!;
    expect(row).not.toBeDisabled();
    expect(row.title).toMatch(/holds no storage records and declares no storage attributes/);
    // A zero that is tinted rather than captioned: the number is the fact,
    // the colour is the verdict.
    const count = within(row).getByText('0');
    expect(count.className).toMatch(/text-warning-700/);
    // A study the entity does reach keeps the ordinary tone, whatever it declares.
    const reached = within(screen.getByText('WFV2 Test A').closest('button')!).getByText('4');
    expect(reached.className).toMatch(/text-muted-foreground/);
  });

  it('keeps warning about an out-of-reach choice after the toggle goes back off', async () => {
    // The dialog owns the selected id, so the picker is driven the way it is
    // in the app rather than with a fixed value prop.
    function Harness() {
      const [ids, setIds] = React.useState<number[]>([]);
      return <StudyPicker workflowId={21} entityName="storage" value={ids} onChange={setIds} />;
    }
    render(<Harness />);
    await screen.findByText('WFV2 Test A');

    candidateStudies.mockResolvedValue({ ...PAGE, includeAll: true, totalCount: 3, data: [...PAGE.data, UNREACHED] });
    await userEvent.click(screen.getByLabelText('Show all studies'));
    await userEvent.click(await screen.findByText('Legacy Imaging'));

    // Narrowing the list back down must not quietly drop the caveat on a
    // selection that is still standing.
    candidateStudies.mockResolvedValue(PAGE);
    await userEvent.click(screen.getByLabelText('Show all studies'));
    // The row is gone from the list ("Legacy Imaging" survives only as the
    // selection's own label), but the caveat it carried is not.
    // The row leaves the grid; "Legacy Imaging" survives only as the
    // selection's own label, which is why this looks for the button.
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /Legacy Imaging/ })).not.toBeInTheDocument(),
    );
    expect(screen.getByText(/holds no storage records and declares no storage attributes/)).toBeInTheDocument();
  });

  it('falls back to manual id entry when the list cannot be loaded', async () => {
    // Regression: with no list and no fallback, assigning a study was
    // impossible — there was nothing to pick and nothing to type.
    candidateStudies.mockRejectedValue(new Error('Network Error'));
    const onChange = vi.fn();
    renderPicker({ onChange });

    expect(await screen.findByRole('alert')).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Study id'), '261');
    expect(onChange).toHaveBeenLastCalledWith([261], []);
  });

  it('says plainly when no study holds the entity, rather than looking broken', async () => {
    candidateStudies.mockResolvedValue({ entityName: 'case_sample', totalCount: 0, data: [] });
    renderPicker({ entityName: 'case_sample' });

    expect(
      await screen.findByText(/No study holds case_sample records, or declares attributes on it/),
    ).toBeInTheDocument();
  });
});
