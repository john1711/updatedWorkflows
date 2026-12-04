import { describe, expect, it } from 'vitest';

import {
  addEntryTransition,
  addStatus,
  addTransition,
  addWorklist,
  renameWorklist,
  roleGrantChanges,
  entryTransitionState,
  derivedFilterType,
  isInertField,
  setWorklistRoles,
  unfilteredRoles,
  autoTransitionName,
  duplicateTransition,
  finalName,
  nameTransitionFromStatuses,
  removeStatus,
  renameStatus,
  renameTransition,
  setInitialStatus,
  setStatusStage,
  setTransitionEdge,
  stagesInUse,
  toDraft,
  toPayload,
  validateDraft,
  validateForDeploy,
  changedParts,
} from '../document';
import { plainMessage } from '../problem-copy';
import type { WorkflowDocument } from '../types';

/** What the pane counts as unsaved: any part of the draft differs from the loaded document. */
const isDirty = (draft: ReturnType<typeof toDraft>, loaded: WorkflowDocument): boolean =>
  changedParts(draft, loaded).length > 0;

/** A small but complete document, shaped like a real GET /workflows/:id. */
function makeDocument(overrides: Partial<WorkflowDocument> = {}): WorkflowDocument {
  return {
    workflowId: 1,
    workflowName: 'Single Image',
    entityName: 'storage',
    description: null,
    workflowState: 'Draft',
    version: 3,
    statuses: [
      { name: 'Selected', stage: 'Intake', sequenceOrder: 1, isInitial: true, isFinal: false },
      { name: 'QC Passed', stage: 'QC', sequenceOrder: 2, isInitial: false, isFinal: false },
      { name: 'Completed', stage: null, sequenceOrder: 3, isInitial: false, isFinal: true },
    ],
    transitions: [
      { name: 'Enter', fromStatus: null, toStatus: 'Selected', requiresApproval: false, roles: ['REVIEWER'] },
      { name: 'Pass', fromStatus: 'Selected', toStatus: 'QC Passed', requiresApproval: false, roles: ['REVIEWER'] },
      { name: 'Finish', fromStatus: 'QC Passed', toStatus: 'Completed', requiresApproval: true, roles: ['ANALYST'] },
    ],
    worklists: [
      {
        name: 'Reviewer Queue',
        worklistType: 'SYSTEM',
        handlerName: null,
        isActive: true,
        statuses: ['Selected', 'QC Passed'],
        roles: ['REVIEWER'],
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
        filters: [
          {
            role: null,
            fieldSource: 'ENTITY_ATTRIBUTE',
            fieldName: 'qc_performed_by',
            operator: 'NOT_EQ',
            valueSource: 'CURRENT_USER_NAME',
            valueLiteral: null,
          },
        ],
      },
    ],
    inUseCounts: { statuses: {}, autoEntered: {}, transitions: {}, worklists: {}, byAssignment: [] },
    ...overrides,
  };
}

describe('renames', () => {
  it('renames a stored status via newName and keeps name as the server key', () => {
    const draft = renameStatus(toDraft(makeDocument()), 1, 'QC Complete');
    const status = draft.statuses[1];

    expect(status.name).toBe('QC Passed');
    expect(status.newName).toBe('QC Complete');
    expect(finalName(status)).toBe('QC Complete');
  });

  it('rewrites every reference to the renamed status to its final name', () => {
    const draft = renameStatus(toDraft(makeDocument()), 1, 'QC Complete');

    expect(draft.transitions[1].toStatus).toBe('QC Complete');
    expect(draft.transitions[2].fromStatus).toBe('QC Complete');
    expect(draft.worklists[0].statuses).toEqual(['Selected', 'QC Complete']);
    // Untouched references stay put.
    expect(draft.transitions[0].toStatus).toBe('Selected');
  });

  it('renames a status added in this session in place, with no newName', () => {
    const withNew = addStatus(toDraft(makeDocument()));
    const index = withNew.statuses.length - 1;
    const draft = renameStatus(withNew, index, 'Archived');

    expect(draft.statuses[index].name).toBe('Archived');
    expect(draft.statuses[index].newName).toBeUndefined();
  });

  it('gives every draft row a stable uid that survives a rename', () => {
    // The row key has to be independent of the name: for an item added in this
    // session a rename rewrites `name`, so a name-derived key would change on
    // every keystroke and remount the input being typed into.
    const withNew = addStatus(toDraft(makeDocument()));
    const index = withNew.statuses.length - 1;
    const before = withNew.statuses[index].uid;

    const draft = renameStatus(withNew, index, 'Archived');

    expect(before).toBeTruthy();
    expect(draft.statuses[index].uid).toBe(before);
    // And uids are unique across rows, so React can tell them apart.
    expect(new Set(draft.statuses.map((s) => s.uid)).size).toBe(draft.statuses.length);
  });

  it('keeps a space typed mid-name instead of trimming it away', () => {
    // Trimming on each keystroke made multi-word names impossible to type: the
    // space was swallowed the moment it was entered.
    const withNew = addStatus(toDraft(makeDocument()));
    const index = withNew.statuses.length - 1;

    let draft = withNew;
    for (const value of ['Q', 'QC', 'QC ', 'QC R']) {
      draft = renameStatus(draft, index, value);
    }

    expect(draft.statuses[index].name).toBe('QC R');
  });

  it('trims a stored name only on the way to the payload', () => {
    const withNew = addStatus(toDraft(makeDocument()));
    const index = withNew.statuses.length - 1;
    const draft = renameStatus(withNew, index, '  Archived  ');

    expect(draft.statuses[index].name).toBe('  Archived  ');
    expect(finalName(draft.statuses[index])).toBe('Archived');
    expect(toPayload(draft, 'x').statuses[index].name).toBe('Archived');
  });

  it('keeps a space typed into an existing status name', () => {
    let draft = toDraft(makeDocument());
    for (const value of ['QC', 'QC ', 'QC C']) {
      draft = renameStatus(draft, 1, value);
    }

    expect(finalName(draft.statuses[1])).toBe('QC C');
    expect(toPayload(draft, 'x').statuses[1]).toMatchObject({ name: 'QC Passed', newName: 'QC C' });
  });

  it('drops newName when the name is edited back to the stored value', () => {
    let draft = renameStatus(toDraft(makeDocument()), 1, 'QC Complete');
    draft = renameStatus(draft, 1, 'QC Passed');

    expect(draft.statuses[1].newName).toBeUndefined();
    expect(draft.transitions[1].toStatus).toBe('QC Passed');
  });

  it('supports swapping two status names in one save', () => {
    let draft = toDraft(makeDocument());
    // Straight to the final names; the server resolves the collision via
    // temporary names, so the document may describe the swap directly.
    draft = renameStatus(draft, 0, 'QC Passed');
    draft = renameStatus(draft, 1, 'Selected');

    const payload = toPayload(draft, 'swap');
    expect(payload.statuses[0]).toMatchObject({ name: 'Selected', newName: 'QC Passed' });
    expect(payload.statuses[1]).toMatchObject({ name: 'QC Passed', newName: 'Selected' });
  });
});

describe('transition names generated from the statuses', () => {
  it('names a new transition after the two statuses it connects', () => {
    const draft = addTransition(toDraft(makeDocument()));
    const added = draft.transitions[draft.transitions.length - 1];

    expect(finalName(added)).toBe('Selected -> QC Passed');
  });

  it('spells an entry transition as "Enter <target>"', () => {
    expect(autoTransitionName(null, 'Selected')).toBe('Enter Selected');
    expect(autoTransitionName('Selected', 'QC Passed')).toBe('Selected -> QC Passed');
  });

  it('generates no name while the transition has no target', () => {
    expect(autoTransitionName('Selected', '')).toBe('');
  });

  it('follows the target when the generated name is still in place', () => {
    let draft = addTransition(toDraft(makeDocument()));
    const index = draft.transitions.length - 1;

    draft = setTransitionEdge(draft, index, { toStatus: 'Completed' });

    expect(finalName(draft.transitions[index])).toBe('Selected -> Completed');
  });

  it('follows the from-status too, including into an entry transition', () => {
    let draft = addTransition(toDraft(makeDocument()));
    const index = draft.transitions.length - 1;

    draft = setTransitionEdge(draft, index, { fromStatus: null });

    expect(finalName(draft.transitions[index])).toBe('Enter QC Passed');
  });

  it('leaves a hand-written name alone when an endpoint moves', () => {
    let draft = addTransition(toDraft(makeDocument()));
    const index = draft.transitions.length - 1;

    draft = renameTransition(draft, index, 'Send for second read');
    draft = setTransitionEdge(draft, index, { toStatus: 'Completed' });

    expect(finalName(draft.transitions[index])).toBe('Send for second read');
    expect(draft.transitions[index].toStatus).toBe('Completed');
  });

  it('leaves a stored name alone unless it already matched its statuses', () => {
    // The fixture's transitions are hand-named ("Pass"), so repointing one
    // must not rename it behind the author's back.
    const draft = setTransitionEdge(toDraft(makeDocument()), 1, { toStatus: 'Completed' });

    expect(finalName(draft.transitions[1])).toBe('Pass');
    expect(draft.transitions[1].newName).toBeUndefined();
  });

  it('renames a stored transition whose name still matched, via newName', () => {
    const document = makeDocument();
    document.transitions[1].name = 'Selected -> QC Passed';

    const draft = setTransitionEdge(toDraft(document), 1, { toStatus: 'Completed' });

    expect(draft.transitions[1].name).toBe('Selected -> QC Passed');
    expect(draft.transitions[1].newName).toBe('Selected -> Completed');
  });

  it('hands naming back when the field is emptied', () => {
    let draft = addTransition(toDraft(makeDocument()));
    const index = draft.transitions.length - 1;

    draft = renameTransition(draft, index, 'Mine');
    draft = renameTransition(draft, index, '');
    draft = setTransitionEdge(draft, index, { toStatus: 'Completed' });

    expect(finalName(draft.transitions[index])).toBe('Selected -> Completed');
  });

  it('suffixes a generated name that another transition already holds', () => {
    const document = makeDocument();
    document.transitions[1].name = 'Selected -> Completed';

    let draft = addTransition(toDraft(document));
    const index = draft.transitions.length - 1;
    draft = setTransitionEdge(draft, index, { toStatus: 'Completed' });

    expect(finalName(draft.transitions[index])).toBe('Selected -> Completed 2');
  });

  it('renames on demand, and resumes following from there', () => {
    let draft = addTransition(toDraft(makeDocument()));
    const index = draft.transitions.length - 1;
    draft = renameTransition(draft, index, 'Mine');

    draft = nameTransitionFromStatuses(draft, index);
    expect(finalName(draft.transitions[index])).toBe('Selected -> QC Passed');

    draft = setTransitionEdge(draft, index, { toStatus: 'Completed' });
    expect(finalName(draft.transitions[index])).toBe('Selected -> Completed');
  });

  it('lets a duplicate take the generated name once it is repointed', () => {
    let draft = duplicateTransition(toDraft(makeDocument()), 1);
    draft = setTransitionEdge(draft, 2, { toStatus: 'Completed' });

    expect(finalName(draft.transitions[2])).toBe('Selected -> Completed');
  });

  it('never sends the autoName marker to the server', () => {
    const draft = addTransition(toDraft(makeDocument()));
    const payload = toPayload(draft, 'why');

    for (const transition of payload.transitions) {
      expect(transition).not.toHaveProperty('autoName');
    }
  });
});

describe('removals', () => {
  it('drops transitions touching a removed status and unlists it from worklists', () => {
    const draft = removeStatus(toDraft(makeDocument()), 1); // QC Passed

    expect(draft.statuses.map((s) => s.name)).toEqual(['Selected', 'Completed']);
    expect(draft.transitions.map((t) => t.name)).toEqual(['Enter']);
    expect(draft.worklists[0].statuses).toEqual(['Selected']);
  });
});

describe('status stages', () => {
  it('carries a stage from the document to the payload untouched', () => {
    const payload = toPayload(toDraft(makeDocument()), 'none');
    expect(payload.statuses.map((s) => s.stage)).toEqual(['Intake', 'QC', null]);
  });

  it('starts a new status with no stage', () => {
    const draft = addStatus(toDraft(makeDocument()));
    expect(draft.statuses[draft.statuses.length - 1].stage).toBeNull();
  });

  it('keeps a space typed mid-stage and trims it only on the way out', () => {
    const draft = setStatusStage(toDraft(makeDocument()), 2, 'Final ');
    expect(draft.statuses[2].stage).toBe('Final ');
    expect(toPayload(draft, 'stage').statuses[2].stage).toBe('Final');
  });

  it('reads a blank stage as cleared rather than as a stage named ""', () => {
    const draft = setStatusStage(toDraft(makeDocument()), 0, '   ');
    expect(toPayload(draft, 'stage').statuses[0].stage).toBeNull();
    expect(stagesInUse(draft)).toEqual(['QC']);
  });

  it('offers each stage once, in the order the statuses run', () => {
    const draft = setStatusStage(toDraft(makeDocument()), 2, 'Intake');
    expect(stagesInUse(draft)).toEqual(['Intake', 'QC']);
  });

  it('counts a stage edit as a change worth saving', () => {
    const doc = makeDocument();
    expect(isDirty(setStatusStage(toDraft(doc), 2, 'Closed'), doc)).toBe(true);
    expect(isDirty(setStatusStage(toDraft(doc), 1, 'QC'), doc)).toBe(false);
  });

  it('defaults a document saved before stages existed to no stage', () => {
    const doc = makeDocument();
    // What an older GET returns: statuses with the key absent altogether.
    doc.statuses = doc.statuses.map(({ stage, ...rest }) => rest) as typeof doc.statuses;
    expect(toDraft(doc).statuses.map((s) => s.stage)).toEqual([null, null, null]);
  });
});

describe('the entry transition into the initial status', () => {
  it('recognises the one the document already has', () => {
    const state = entryTransitionState(toDraft(makeDocument()));
    expect(state.initial && finalName(state.initial)).toBe('Selected');
    expect(state.entries.map((t) => t.name)).toEqual(['Enter']);
    expect(state.hasEntryToInitial).toBe(true);
  });

  it('reports one missing when no transition starts from nowhere', () => {
    const doc = makeDocument();
    doc.transitions = doc.transitions.filter((t) => t.fromStatus !== null);
    const state = entryTransitionState(toDraft(doc));
    expect(state.entries).toEqual([]);
    expect(state.hasEntryToInitial).toBe(false);
  });

  it('counts an entry aimed elsewhere as missing — the document would claim two starts', () => {
    const doc = makeDocument();
    doc.transitions[0].toStatus = 'QC Passed';
    const state = entryTransitionState(toDraft(doc));
    expect(state.entries).toHaveLength(1);
    expect(state.hasEntryToInitial).toBe(false);
  });

  it('follows a renamed initial status rather than its stored name', () => {
    const renamed = renameStatus(toDraft(makeDocument()), 0, 'Shortlisted');
    // The entry transition was repointed with the rename, so it still lands.
    expect(entryTransitionState(renamed).hasEntryToInitial).toBe(true);
  });

  it('adds it named after the status, with no roles assumed', () => {
    const doc = makeDocument();
    doc.transitions = doc.transitions.filter((t) => t.fromStatus !== null);
    const added = addEntryTransition(toDraft(doc));

    const entry = added.transitions[added.transitions.length - 1];
    expect(entry).toMatchObject({
      fromStatus: null, toStatus: 'Selected', roles: [], requiresApproval: false, isNew: true,
    });
    expect(entry.name).toBe('Enter Selected');
    expect(entryTransitionState(added).hasEntryToInitial).toBe(true);
    expect(toPayload(added, 'x').transitions.some((t) => t.fromStatus === null)).toBe(true);
  });

  it('adds nothing when there is no initial status to aim at', () => {
    const doc = makeDocument();
    doc.statuses = doc.statuses.map((st) => ({ ...st, isInitial: false }));
    doc.transitions = [];
    const draft = toDraft(doc);
    expect(addEntryTransition(draft).transitions).toEqual([]);
    // And nothing is asked for: there is no target to offer.
    expect(entryTransitionState(draft).initial).toBeNull();
  });
});

describe('toPayload', () => {
  it('renumbers sequenceOrder and displayOrder from list position', () => {
    const draft = toDraft(makeDocument());
    const reordered = { ...draft, statuses: [draft.statuses[2], draft.statuses[0], draft.statuses[1]] };

    const payload = toPayload(reordered, 'reorder');
    expect(payload.statuses.map((s) => [s.name, s.sequenceOrder])).toEqual([
      ['Completed', 1],
      ['Selected', 2],
      ['QC Passed', 3],
    ]);
  });

  it('strips the client-only isNew marker', () => {
    const payload = toPayload(addStatus(toDraft(makeDocument())), 'add');
    expect(payload.statuses.every((s) => !('isNew' in s) && !('uid' in s))).toBe(true);
  });

  it('sends no fields and keeps the handler for a CUSTOM worklist', () => {
    const draft = toDraft(makeDocument());
    draft.worklists[0] = { ...draft.worklists[0], worklistType: 'CUSTOM', handlerName: 'my_handler' };

    const payload = toPayload(draft, 'custom');
    expect(payload.worklists[0].fields).toEqual([]);
    expect(payload.worklists[0].handlerName).toBe('my_handler');
  });

  it('drops row filters from a CUSTOM worklist, whose handler owns its predicates', () => {
    const draft = toDraft(makeDocument());
    draft.worklists[0] = { ...draft.worklists[0], worklistType: 'CUSTOM', handlerName: 'my_handler' };

    expect(toPayload(draft, 'custom').worklists[0].filters).toEqual([]);
  });

  it('sends a SYSTEM worklist its row filters unchanged', () => {
    expect(toPayload(toDraft(makeDocument()), 'x').worklists[0].filters).toEqual([
      {
        role: null,
        fieldSource: 'ENTITY_ATTRIBUTE',
        fieldName: 'qc_performed_by',
        operator: 'NOT_EQ',
        valueSource: 'CURRENT_USER_NAME',
        valueLiteral: null,
      },
    ]);
  });

  it('trims a literal on the way out and nulls it for a caller-bound source', () => {
    const draft = toDraft(makeDocument());
    draft.worklists[0].filters[0] = {
      ...draft.worklists[0].filters[0],
      operator: 'EQ',
      valueSource: 'LITERAL',
      valueLiteral: '  SITE-01  ',
    };
    expect(toPayload(draft, 'x').worklists[0].filters[0].valueLiteral).toBe('SITE-01');

    draft.worklists[0].filters[0] = { ...draft.worklists[0].filters[0], valueSource: 'CURRENT_USER_ID' };
    expect(toPayload(draft, 'x').worklists[0].filters[0].valueLiteral).toBeNull();
  });

  it('clears the handler when a worklist is SYSTEM', () => {
    const draft = toDraft(makeDocument());
    draft.worklists[0] = { ...draft.worklists[0], handlerName: 'leftover' };

    expect(toPayload(draft, 'system').worklists[0].handlerName).toBeNull();
  });

  it('carries the loaded version, which is the optimistic lock', () => {
    expect(toPayload(toDraft(makeDocument()), 'x').version).toBe(3);
  });
});

describe('changedParts', () => {
  it('is false for an untouched draft', () => {
    const document = makeDocument();
    expect(isDirty(toDraft(document), document)).toBe(false);
  });

  it('is true once a status is renamed', () => {
    const document = makeDocument();
    expect(isDirty(renameStatus(toDraft(document), 1, 'Other'), document)).toBe(true);
  });

  it('is true when statuses are reordered even though the set is unchanged', () => {
    const document = makeDocument();
    const draft = toDraft(document);
    const reordered = { ...draft, statuses: [draft.statuses[1], draft.statuses[0], draft.statuses[2]] };
    expect(isDirty(reordered, document)).toBe(true);
  });
});

describe('roleGrantChanges', () => {
  it('reports nothing when no worklist’s roles moved', () => {
    const document = makeDocument();
    expect(roleGrantChanges(toDraft(document), document)).toEqual([]);
  });

  it('names the worklist and the roles it ends up assigned to', () => {
    const document = makeDocument();
    const draft = setWorklistRoles(toDraft(document), 0, ['REVIEWER', 'ANALYST']);

    expect(roleGrantChanges(draft, document)).toEqual([
      { worklist: 'Reviewer Queue', roles: ['REVIEWER', 'ANALYST'], added: ['ANALYST'], removed: [] },
    ]);
  });

  it('reports a revoked role as removed, leaving the roles that remain', () => {
    const document = makeDocument({
      worklists: [{ ...makeDocument().worklists[0], roles: ['REVIEWER', 'ANALYST'] }],
    });
    const draft = setWorklistRoles(toDraft(document), 0, ['REVIEWER']);

    expect(roleGrantChanges(draft, document)).toEqual([
      { worklist: 'Reviewer Queue', roles: ['REVIEWER'], added: [], removed: ['ANALYST'] },
    ]);
  });

  it('reports a worklist emptied of roles, which nobody can open', () => {
    const document = makeDocument();
    const draft = setWorklistRoles(toDraft(document), 0, []);

    expect(roleGrantChanges(draft, document)).toEqual([
      { worklist: 'Reviewer Queue', roles: [], added: [], removed: ['REVIEWER'] },
    ]);
  });

  it('reads the whole grant of a worklist added in this session as added', () => {
    const document = makeDocument();
    const added = addWorklist(toDraft(document));
    const draft = setWorklistRoles(added, added.worklists.length - 1, ['ANALYST']);
    const change = roleGrantChanges(draft, document);

    expect(change).toHaveLength(1);
    expect(change[0]).toMatchObject({ roles: ['ANALYST'], added: ['ANALYST'], removed: [] });
  });

  it('reports the renamed worklist under the name it will have after the save', () => {
    const document = makeDocument();
    const renamed = renameWorklist(toDraft(document), 0, 'QC Queue');
    const draft = setWorklistRoles(renamed, 0, ['ANALYST']);

    expect(roleGrantChanges(draft, document)[0].worklist).toBe('QC Queue');
  });
});

describe('validateDraft', () => {
  it('accepts the sample document', () => {
    expect(validateDraft(toDraft(makeDocument()))).toEqual([]);
  });

  it('requires exactly one initial status', () => {
    const draft = toDraft(makeDocument());
    draft.statuses = draft.statuses.map((s) => ({ ...s, isInitial: false }));

    expect(validateDraft(draft)).toContainEqual({
      path: 'statuses',
      message: 'exactly one status must be initial (found 0)',
    });
  });

  it('keeps exactly one initial status when another is promoted', () => {
    const draft = setInitialStatus(toDraft(makeDocument()), 2);

    expect(draft.statuses.filter((s) => s.isInitial).map((s) => s.name)).toEqual(['Completed']);
    expect(validateDraft(draft)).toEqual([]);
  });

  it('rejects a duplicate edge, entry transitions included', () => {
    const draft = toDraft(makeDocument());
    draft.transitions.push({
      uid: 'test-dup',
      name: 'Enter again',
      fromStatus: null,
      toStatus: 'Selected',
      requiresApproval: false,
      roles: [],
    });

    expect(validateDraft(draft)).toContainEqual({
      path: 'transitions[3]',
      message: "duplicate transition (entry) -> 'Selected'",
    });
  });

  /*
   * A server that predates row filters omits the key entirely. validateDraft
   * runs on every render of the detail screen and the app has no error
   * boundary, so dereferencing it unguarded blanked the whole studio.
   */
  it('survives a document from a server that sends no filters at all', () => {
    const document = makeDocument();
    delete (document.worklists[0] as Partial<WorkflowDocument['worklists'][number]>).filters;

    const draft = toDraft(document);
    expect(draft.worklists[0].filters).toEqual([]);
    expect(() => validateDraft(draft)).not.toThrow();
    expect(validateDraft(draft)).toEqual([]);
    expect(toPayload(draft, 'x').worklists[0].filters).toEqual([]);
    // and the absence must not read as an unsaved edit
    expect(isDirty(draft, document)).toBe(false);
  });

  it('refuses a row filter with no value source to bind to', () => {
    const draft = toDraft(makeDocument());
    draft.worklists[0].filters[0] = { ...draft.worklists[0].filters[0], valueSource: null };

    expect(validateDraft(draft)).toContainEqual({
      path: 'worklists[0].filters[0].valueSource',
      message: 'valueSource must be one of CURRENT_USER_NAME, CURRENT_USER_ID, CURRENT_USER_FULLNAME, LITERAL',
    });
  });

  it('refuses a literal predicate with nothing to compare against', () => {
    const draft = toDraft(makeDocument());
    draft.worklists[0].filters[0] = {
      ...draft.worklists[0].filters[0],
      valueSource: 'LITERAL',
      valueLiteral: '   ',
    };

    expect(validateDraft(draft)).toContainEqual({
      path: 'worklists[0].filters[0].valueLiteral',
      message: 'a literal predicate needs a value to compare against',
    });
  });

  it('refuses a literal value on a predicate bound to the caller', () => {
    const draft = toDraft(makeDocument());
    draft.worklists[0].filters[0] = { ...draft.worklists[0].filters[0], valueLiteral: 'SITE-01' };

    expect(validateDraft(draft)).toContainEqual({
      path: 'worklists[0].filters[0].valueLiteral',
      message: 'valueLiteral belongs to LITERAL only',
    });
  });

  it('accepts a literal predicate that carries its value', () => {
    const draft = toDraft(makeDocument());
    draft.worklists[0].filters[0] = {
      ...draft.worklists[0].filters[0],
      valueSource: 'LITERAL',
      valueLiteral: 'SITE-01',
    };

    expect(validateDraft(draft)).toEqual([]);
  });

  it('refuses a value source on a presence test, which binds to nothing', () => {
    const draft = toDraft(makeDocument());
    draft.worklists[0].filters[0] = { ...draft.worklists[0].filters[0], operator: 'IS_NOT_EMPTY' };

    expect(validateDraft(draft)).toContainEqual({
      path: 'worklists[0].filters[0].valueSource',
      message: 'IS_NOT_EMPTY tests presence and takes no value source',
    });
  });

  it('allows two predicates on one field when the operators differ, but not when they match', () => {
    const draft = toDraft(makeDocument());
    const first = draft.worklists[0].filters[0];
    draft.worklists[0].filters.push({ ...first, operator: 'IS_NOT_EMPTY', valueSource: null });
    expect(validateDraft(draft)).toEqual([]);

    draft.worklists[0].filters.push({ ...first });
    expect(validateDraft(draft)).toContainEqual({
      path: 'worklists[0].filters[2]',
      message: "duplicate filter 'qc_performed_by' NOT_EQ",
    });
  });

  it('flags a transition pointing at an unknown status', () => {
    const draft = toDraft(makeDocument());
    draft.transitions[1] = { ...draft.transitions[1], toStatus: 'Nowhere' };

    expect(validateDraft(draft)).toContainEqual({
      path: 'transitions[1].toStatus',
      message: "unknown status 'Nowhere'",
    });
  });

  it('flags an unknown role only when a role list is supplied', () => {
    const draft = toDraft(makeDocument());

    expect(validateDraft(draft, {})).toEqual([]);
    expect(validateDraft(draft, { knownRoles: new Set(['REVIEWER']) })).toContainEqual({
      path: 'transitions[2].roles[0]',
      message: "unknown role 'ANALYST'",
    });
  });

  it('refuses field rows on a CUSTOM worklist', () => {
    const draft = toDraft(makeDocument());
    draft.worklists[0] = { ...draft.worklists[0], worklistType: 'CUSTOM', handlerName: 'h' };

    expect(validateDraft(draft)).toContainEqual({
      path: 'worklists[0].fields',
      message: 'CUSTOM worklists declare their columns in the handler and must not have fields',
    });
  });

  describe('attributes every assigned study must define (ATTRIBUTES_MISSING)', () => {
    // Study 1 defines everything; study 2 lacks qc_performed_by and scan_date.
    const assignedStudies = {
      studies: [{ studyId: 1, label: 'Study One' }, { studyId: 2, label: 'Study Two' }],
      defines: (studyId: number, name: string) => studyId === 1 || !['qc_performed_by', 'scan_date'].includes(name),
    };
    const withScanDate = () => {
      const draft = toDraft(makeDocument());
      draft.worklists[0].fields.push({
        fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'scan_date', displayName: null, displayOrder: 2,
        isVisible: true, isFilter: false, isSortable: true, filterType: null,
      });
      return draft;
    };

    it('flags a field and a row-filter attribute an assigned study lacks, naming the study', () => {
      const errors = validateDraft(withScanDate(), { assignedStudies });
      expect(errors).toContainEqual({
        path: 'worklists[0].fields[1].fieldName',
        message: "attribute 'scan_date' is not defined in assigned study Study Two",
      });
      expect(errors).toContainEqual({
        path: 'worklists[0].filters[0].fieldName',
        message: "attribute 'qc_performed_by' is not defined in assigned study Study Two",
      });
      expect(plainMessage("attribute 'scan_date' is not defined in assigned study Study Two"))
        .toBe('"scan_date" is not defined in Study Two, so the worklists could not apply there. Define it for the study, or remove it.');
    });

    it('passes once every assigned study defines them, and checks nothing before the studies are known', () => {
      expect(validateDraft(withScanDate(), { assignedStudies: { ...assignedStudies, defines: () => true } })).toEqual([]);
      expect(validateDraft(withScanDate())).toEqual([]);
    });

    it('leaves a CUSTOM worklist’s filters to its handler', () => {
      const draft = toDraft(makeDocument());
      draft.worklists[0] = { ...draft.worklists[0], worklistType: 'CUSTOM', handlerName: 'h', fields: [] };
      const paths = validateDraft(draft, { assignedStudies }).map((e) => e.path);
      expect(paths).not.toContain('worklists[0].filters[0].fieldName');
    });
  });
});

describe('validateForDeploy', () => {
  it('requires an assignment', () => {
    expect(validateForDeploy(toDraft(makeDocument()), 0)).toContainEqual({
      path: 'assignments',
      message: 'at least one study assignment is required',
    });
  });

  it('passes once a study is assigned', () => {
    expect(validateForDeploy(toDraft(makeDocument()), 1)).toEqual([]);
  });

  it('requires roles and statuses on every worklist', () => {
    const draft = toDraft(makeDocument());
    draft.worklists[0] = { ...draft.worklists[0], roles: [], statuses: [] };

    const problems = validateForDeploy(draft, 1);
    expect(problems.map((p) => p.path)).toEqual(['worklists[0].statuses', 'worklists[0].roles']);
  });
});

describe('v2 schema rules', () => {
  it('requires the workflow entity', () => {
    const draft = { ...toDraft(makeDocument()), entityName: '' };
    expect(validateDraft(draft)).toContainEqual({
      path: 'entityName',
      message: 'entityName (anchor entity) is required',
    });
  });

  it('carries entityName into the payload, and no per-worklist entity', () => {
    const payload = toPayload(toDraft(makeDocument()), 'x');
    expect(payload.entityName).toBe('storage');
    expect(payload.worklists[0]).not.toHaveProperty('entityName');
  });

  it('refuses an exclusion scoped to one role (ck_worklist_filter_not_eq_all_roles)', () => {
    const draft = toDraft(makeDocument());
    draft.worklists[0].filters = [{ ...draft.worklists[0].filters[0], role: 'REVIEWER' }];
    expect(validateDraft(draft).map((e) => e.path)).toContain('worklists[0].filters[0].role');
  });

  it('refuses a filter for a role that cannot open the worklist', () => {
    const draft = toDraft(makeDocument());
    draft.worklists[0].filters = [{
      role: 'ANALYST', fieldSource: 'ENTITY_ATTRIBUTE', fieldName: 'assigned_to', operator: 'EQ', valueSource: 'CURRENT_USER_NAME', valueLiteral: null,
    }];
    expect(validateDraft(draft)).toContainEqual({
      path: 'worklists[0].filters[0].role',
      message: "role 'ANALYST' cannot open this worklist, so a filter for it is dead config",
    });
  });

  it('allows the same predicate once per role', () => {
    const draft = toDraft(makeDocument());
    draft.worklists[0].roles = ['REVIEWER', 'LEAD'];
    const base = { fieldSource: 'ENTITY_ATTRIBUTE' as const, fieldName: 'assigned_to', operator: 'EQ' as const, valueSource: 'CURRENT_USER_NAME' as const, valueLiteral: null };
    draft.worklists[0].filters = [{ ...base, role: 'REVIEWER' }, { ...base, role: 'LEAD' }];
    expect(validateDraft(draft)).toEqual([]);
    draft.worklists[0].filters.push({ ...base, role: 'LEAD' });
    expect(validateDraft(draft).map((e) => e.path)).toContain('worklists[0].filters[2]');
  });

  it('drops role-scoped filters when the role loses access', () => {
    const draft = toDraft(makeDocument());
    draft.worklists[0].roles = ['REVIEWER', 'LEAD'];
    draft.worklists[0].filters.push({
      role: 'LEAD', fieldSource: 'ENTITY_COLUMN', fieldName: 'created_by', operator: 'EQ', valueSource: 'CURRENT_USER_NAME', valueLiteral: null,
    });
    const next = setWorklistRoles(draft, 0, ['REVIEWER']);
    expect(next.worklists[0].filters.map((f) => f.role)).toEqual([null]);
  });

  it('flags roles left unfiltered while others are narrowed', () => {
    expect(unfilteredRoles({
      roles: ['A', 'B'],
      filters: [{ role: 'A', fieldSource: 'ENTITY_COLUMN', fieldName: 'x', operator: 'EQ', valueSource: 'CURRENT_USER_NAME', valueLiteral: null }],
    })).toEqual(['B']);
    expect(unfilteredRoles({ roles: ['A', 'B'], filters: [] })).toEqual([]);
  });

  it('derives the filter type from the data type and treats both-off fields as inert', () => {
    expect(derivedFilterType('int4')).toBe('number');
    expect(derivedFilterType('timestamp with date')).toBe('date');
    expect(derivedFilterType(null)).toBe('text');
    expect(isInertField({ isVisible: false, isFilter: false })).toBe(true);
    expect(isInertField({ isVisible: false, isFilter: true })).toBe(false);
  });
});
