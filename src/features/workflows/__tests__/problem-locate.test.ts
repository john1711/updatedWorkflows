import { describe, expect, it } from 'vitest';

import { toDraft, validateDraft, validateForDeploy } from '../document';
import { countBySection, locate, locateAll } from '../problem-locate';
import { STEPS, TOTAL_STEPS, stepAnchor, stepBadge } from '../steps';
import type { WorkflowDocument } from '../types';

/**
 * The validator reports in the document's own language. These pin the other
 * half of that contract: every path it can emit has somewhere on screen to
 * send the author. A new rule reporting under a root nobody owns would leave
 * its message with no route, which is the failure this file is here to catch.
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
  inUseCounts: {
    statuses: {},
    autoEntered: {},
    transitions: {},
    worklists: {},
    byAssignment: [],
  },
};

/** One document breaking a rule under every root the validator reports on. */
const BROKEN: WorkflowDocument = {
  ...BASE,
  workflowName: '',
  entityName: '',
  statuses: [
    { name: 'A', stage: null, sequenceOrder: 1, isInitial: false, isFinal: false },
    { name: 'A', stage: null, sequenceOrder: 2, isInitial: false, isFinal: false },
  ],
  transitions: [
    { name: 'T', fromStatus: 'Nope', toStatus: 'A', requiresApproval: false, roles: [''] },
  ],
  worklists: [
    {
      name: 'W',
      worklistType: 'SYSTEM',
      handlerName: null,
      isActive: true,
      statuses: ['Ghost'],
      roles: [''],
      fields: [
        {
          fieldSource: 'ENTITY_COLUMN',
          fieldName: '',
          displayName: null,
          displayOrder: 1,
          isVisible: true,
          isFilter: false,
          isSortable: false,
          filterType: null,
        },
      ],
      filters: [],
    },
  ],
};

describe('locating a validation problem', () => {
  it('sends every path the validator reports somewhere', () => {
    const errors = validateDraft(toDraft(BROKEN));
    // The fixture breaks something under each root, so this is not vacuous.
    expect(errors.length).toBeGreaterThan(5);

    const unplaced = locateAll(errors).filter((p) => !p.location);
    expect(unplaced.map((p) => p.error.path)).toEqual([]);
  });

  it('places the deploy-only checks too, assignments included', () => {
    const errors = validateForDeploy(toDraft(BROKEN), 0);
    expect(locateAll(errors).filter((p) => !p.location)).toEqual([]);

    // `assignments` is not part of the document, so it is the path most likely
    // to be forgotten: it belongs to the step that owns the resource.
    expect(errors.some((e) => e.path === 'assignments')).toBe(true);
    expect(locate('assignments')?.step.id).toBe('studies');
  });

  it('points at the row when the path names one, and the card when it does not', () => {
    const row = locate('worklists[2].filters[1].role');
    expect(row).toMatchObject({ index: 2, anchor: 'wf-worklists-2', fallbackAnchor: stepAnchor('worklists') });
    expect(row?.step.id).toBe('worklists');

    const whole = locate('statuses');
    expect(whole).toMatchObject({ index: null, anchor: stepAnchor('statuses') });
  });

  it('reads the workflow-level fields as the details step', () => {
    expect(locate('workflowName')?.step.id).toBe('details');
    expect(locate('entityName')?.step.id).toBe('details');
  });

  it('answers null rather than guessing at a root no step owns', () => {
    expect(locate('somethingElse[0].x')).toBeNull();
    expect(locate('')).toBeNull();
  });

  it('counts problems per tab, for the dot on each trigger', () => {
    const counts = countBySection(
      locateAll([
        { path: 'statuses[0].name', message: 'x' },
        { path: 'transitions[1]', message: 'x' },
        { path: 'worklists[0].roles[0]', message: 'x' },
        { path: 'nowhere', message: 'x' },
      ]),
    );
    // The unplaced one is left out rather than parked on a tab that cannot fix it.
    expect(counts).toEqual({ overview: 0, configure: 2, routing: 1 });
  });
});

describe('the step registry', () => {
  it('numbers the steps across the whole screen, in order, without gaps', () => {
    expect(STEPS.map((s) => s.n)).toEqual([1, 2, 3, 4, 5]);
    expect(TOTAL_STEPS).toBe(STEPS.length);
    // Studies before worklists: a worklist is made for the assigned studies.
    expect(stepBadge('studies')).toBe('Step 4 of 5');
    expect(stepBadge('worklists')).toBe('Step 5 of 5');
  });

  it('marks the one step whose edits do not wait for a save', () => {
    // Assignments are their own resource: Discard cannot take one back, which
    // is why the commit mode is recorded rather than left to the reader.
    expect(STEPS.filter((s) => s.commit === 'immediate').map((s) => s.id)).toEqual(['studies']);
  });
});
