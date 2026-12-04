import { describe, expect, it } from 'vitest';

import { toDraft, validateDraft, validateForDeploy, type DraftDocument } from '../document';
import { describeProblems, plainMessage } from '../problem-copy';
import { locateAll } from '../problem-locate';
import { readinessHeadline, readinessRows } from '../readiness';
import type { WorkflowDocument } from '../types';

/**
 * Readiness is the Overview tab's whole answer to "what is left?", so these
 * read it as a table: one row per step, what it holds, and what is wrong with
 * it. The copy is checked alongside, because an unnamed subject or an
 * unrewritten message is the difference between a route and a riddle.
 */

const BASE = {
  workflowId: 7,
  workflowState: 'Draft' as const,
  version: 1,
  description: null,
  dateCreated: '2026-09-29T05:33:32.000Z',
  createdBy: 'admin@indx.ai',
  dateModified: null,
  modifiedBy: null,
  inUseCounts: { statuses: {}, autoEntered: {}, transitions: {}, worklists: {}, byAssignment: [] },
};

const SOUND: WorkflowDocument = {
  ...BASE,
  workflowName: 'Single Image',
  entityName: 'storage',
  statuses: [
    { name: 'Selected', stage: null, sequenceOrder: 1, isInitial: true, isFinal: false },
    { name: 'QC Passed', stage: null, sequenceOrder: 2, isInitial: false, isFinal: false },
  ],
  transitions: [
    { name: 'Enter', fromStatus: null, toStatus: 'Selected', requiresApproval: false, roles: [] },
    { name: 'Pass', fromStatus: 'Selected', toStatus: 'QC Passed', requiresApproval: false, roles: [] },
  ],
  worklists: [
    {
      name: 'Reviewer Queue',
      worklistType: 'SYSTEM',
      handlerName: null,
      isActive: true,
      statuses: ['Selected'],
      roles: ['IMAGE_REVIEWER'],
      fields: [],
      filters: [],
    },
  ],
};

const BARE: WorkflowDocument = {
  ...BASE,
  workflowName: 'Scratch',
  entityName: 'storage',
  statuses: [],
  transitions: [],
  worklists: [],
};

/** Everything the studio knows is in the way, located and put into words. */
const allProblems = (draft: DraftDocument, assignmentCount: number) =>
  describeProblems(
    locateAll([...validateDraft(draft), ...validateForDeploy(draft, assignmentCount)]),
    draft,
  );

const rowFor = (rows: ReturnType<typeof readinessRows>, id: string) =>
  rows.find((r) => r.step.id === id)!;

describe('readiness, step by step', () => {
  it('reports a settled workflow as settled, and says what each step holds', () => {
    const draft = toDraft(SOUND);
    const rows = readinessRows(draft, 1, allProblems(draft, 1));

    expect(rows.map((r) => r.state)).toEqual(['ok', 'ok', 'ok', 'ok', 'ok']);
    expect(rowFor(rows, 'details').summary).toBe('Anchored to storage');
    expect(rowFor(rows, 'statuses').summary).toBe('2 statuses, starting at Selected');
    expect(rowFor(rows, 'transitions').summary).toBe('2 moves, 1 of them entry');
    expect(rowFor(rows, 'worklists').summary).toBe('1 queue for 1 role');
    expect(readinessHeadline('Draft', rows, false)).toEqual({ tone: 'ok', text: 'Ready to activate.' });
  });

  it('separates "nothing here yet" from "something is wrong here"', () => {
    const draft = toDraft(BARE);
    const rows = readinessRows(draft, 0, allProblems(draft, 0));

    // Nothing has been authored, which is not an error — but it is why the
    // workflow cannot run, and the old banners said none of it.
    expect(rowFor(rows, 'statuses').state).toBe('empty');
    expect(rowFor(rows, 'transitions').state).toBe('empty');
    expect(rowFor(rows, 'worklists').state).toBe('empty');
    expect(rowFor(rows, 'worklists').summary).toMatch(/no queue would show this work/);

    // Unstarted reads as unstarted rather than as broken — but the blocker
    // the empty step causes is still filed under it.
    expect(rowFor(rows, 'statuses').problems.map((p) => p.message)).toEqual([
      'The workflow has no statuses, so there is nothing to activate.',
    ]);

    // Assignments are the one step whose edits do not wait for a save, and the
    // row says so whether or not any exist.
    expect(rowFor(rows, 'studies').summary).toBe('None yet · changes here apply immediately');

    expect(readinessHeadline('Draft', rows, false)).toMatchObject({
      tone: 'warn',
      text: '4 steps still to settle before this can be activated.',
    });
  });

  it('files each problem under the step that owns it', () => {
    const broken = toDraft({
      ...SOUND,
      statuses: SOUND.statuses.map((s) => ({ ...s, isInitial: false })),
    });
    const rows = readinessRows(broken, 1, allProblems(broken, 1));

    expect(rowFor(rows, 'statuses').state).toBe('problem');
    expect(rowFor(rows, 'statuses').problems.map((p) => p.message)).toContain(
      'No status is marked as the one records start in.',
    );
    // Only that step: the others are untouched by it.
    expect(rowFor(rows, 'transitions').problems).toEqual([]);
  });

  it('tells a settled-but-unsaved draft to save before deploying', () => {
    const draft = toDraft(SOUND);
    const rows = readinessRows(draft, 1, allProblems(draft, 1));
    expect(readinessHeadline('Draft', rows, true)).toMatchObject({ tone: 'warn' });
    expect(readinessHeadline('Draft', rows, true).text).toMatch(/Save the draft/);
  });

  it('reads an Active and a Retired workflow as states, not as unfinished drafts', () => {
    const draft = toDraft(SOUND);
    const rows = readinessRows(draft, 1, allProblems(draft, 1));
    expect(readinessHeadline('Active', rows, false)).toMatchObject({ tone: 'ok' });
    expect(readinessHeadline('Retired', rows, false)).toMatchObject({ tone: 'muted' });
  });

  it('reads a paused workflow as stopped work, not as a draft with steps left', () => {
    const draft = toDraft(SOUND);
    const rows = readinessRows(draft, 1, allProblems(draft, 1));
    const paused = readinessHeadline('Inactive', rows, false);
    // Sound document, so nothing to fix — but paused is still something to
    // act on, and it must say what it means for the work.
    expect(paused).toMatchObject({ tone: 'warn' });
    expect(paused.text).toMatch(/Paused/);
    expect(paused.text).not.toMatch(/activate/i);
  });
});

describe('putting a problem into words', () => {
  it('names the thing the author named, not the path it sits at', () => {
    const draft = toDraft({
      ...SOUND,
      worklists: [{ ...SOUND.worklists[0], roles: ['IMAGE_REVIEWER', 'IMAGE_REVIEWER'] }],
    });
    const [problem] = describeProblems(locateAll(validateDraft(draft)), draft);

    expect(problem.subject).toBe('Reviewer Queue · roles');
    expect(problem.message).toBe('"IMAGE_REVIEWER" is listed twice.');
  });

  it('falls back to a position when the item has no name yet', () => {
    const draft = toDraft({
      ...SOUND,
      statuses: [{ name: '', stage: null, sequenceOrder: 1, isInitial: true, isFinal: false }],
    });
    const described = describeProblems(locateAll(validateDraft(draft)), draft);
    expect(described[0].subject).toBe('Status 1');
  });

  it('passes an unrecognised message through rather than dropping it', () => {
    // A rule added to the validator later still reads — just without polish.
    expect(plainMessage('some brand new refusal')).toBe('some brand new refusal');
    expect(plainMessage('name is required')).toBe('It needs a name.');
    expect(plainMessage("unknown role 'QC_LEED'")).toBe('No role called "QC_LEED" exists.');
    expect(plainMessage('exactly one status must be initial (found 3)')).toBe(
      '3 statuses are marked as the start. Exactly one can be.',
    );
  });
});
