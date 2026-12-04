/**
 * Where an author stands in routing, and the one thing to do next.
 *
 * Routing is three moves, in order: assign the studies (each with the status
 * attribute its records keep their status in), make a worklist for each
 * status attribute, then set each worklist up (statuses, roles). Authors lost
 * track of that because the link between the two halves — the status
 * attribute — lived in a tab inside each worklist. This works it out from the
 * draft and the assignments so the screen can draw it as a map and name the
 * next step. Pure, so it is tested as a table of facts.
 */

import {
  assignedStatusAttributes, finalName, worklistCovers, type DraftDocument, type ScopeStudy,
} from './document';

export type StageState = 'done' | 'current' | 'todo';

export interface RoutingWorklistRef {
  index: number;
  name: string;
  /** Added in this draft and not saved yet. */
  isNew: boolean;
  /** Has statuses and roles (and a handler when CUSTOM). */
  ready: boolean;
  /** Works with no status attribute, so it covers every study. */
  coversAll: boolean;
}

/** The studies keeping their status in one attribute, and the worklists that show them. */
export interface RoutingGroup {
  statusAttributeName: string;
  studies: ScopeStudy[];
  worklists: RoutingWorklistRef[];
}

export type NextStep =
  | { kind: 'assign' }
  | { kind: 'create'; statusAttributeName: string; studies: ScopeStudy[] }
  | { kind: 'setup'; index: number; name: string; missing: Array<'statuses' | 'roles' | 'handler'> }
  | { kind: 'done' };

export interface RoutingFlow {
  groups: RoutingGroup[];
  /** Worklists working with a status attribute no assigned study uses: they show nothing. */
  idle: RoutingWorklistRef[];
  stages: { studies: StageState; worklists: StageState; setup: StageState };
  /** Status attributes with at least one worklist, of all in use. */
  coveredGroups: number;
  /** Worklists that are set up, of all of them. */
  readyWorklists: number;
  next: NextStep;
}

function missingSetup(w: DraftDocument['worklists'][number]): Array<'statuses' | 'roles' | 'handler'> {
  const missing: Array<'statuses' | 'roles' | 'handler'> = [];
  if (w.statuses.length === 0) missing.push('statuses');
  if (w.roles.length === 0) missing.push('roles');
  if (w.worklistType === 'CUSTOM' && !w.handlerName?.trim()) missing.push('handler');
  return missing;
}

export function routingFlow(worklists: DraftDocument['worklists'], assigned: ScopeStudy[]): RoutingFlow {
  const refs: RoutingWorklistRef[] = worklists.map((w, index) => ({
    index,
    name: finalName(w),
    isNew: !!w.isNew,
    ready: missingSetup(w).length === 0,
    coversAll: !w.statusAttributeName,
  }));

  const groups: RoutingGroup[] = assignedStatusAttributes(assigned).map((name) => ({
    statusAttributeName: name,
    studies: assigned.filter((s) => s.statusAttributeName === name),
    worklists: refs.filter((r) => worklistCovers(worklists[r.index], name)),
  }));

  const inUse = new Set(groups.map((g) => g.statusAttributeName));
  const idle = refs.filter((r) => !r.coversAll && !inUse.has(worklists[r.index].statusAttributeName as string));

  const coveredGroups = groups.filter((g) => g.worklists.length > 0).length;
  const readyWorklists = refs.filter((r) => r.ready).length;

  const studiesDone = assigned.length > 0;
  const worklistsDone = studiesDone && coveredGroups === groups.length;
  const setupDone = worklists.length > 0 && readyWorklists === worklists.length;

  let next: NextStep;
  if (!studiesDone) {
    next = { kind: 'assign' };
  } else if (!worklistsDone) {
    const g = groups.find((x) => x.worklists.length === 0)!;
    next = { kind: 'create', statusAttributeName: g.statusAttributeName, studies: g.studies };
  } else if (!setupDone) {
    const w = worklists.findIndex((x) => missingSetup(x).length > 0);
    next = { kind: 'setup', index: w, name: finalName(worklists[w]), missing: missingSetup(worklists[w]) };
  } else {
    next = { kind: 'done' };
  }

  const state = (done: boolean, isCurrent: boolean): StageState => (done ? 'done' : isCurrent ? 'current' : 'todo');
  return {
    groups,
    idle,
    coveredGroups,
    readyWorklists,
    stages: {
      studies: state(studiesDone, next.kind === 'assign'),
      worklists: state(worklistsDone, next.kind === 'create'),
      setup: state(setupDone && worklistsDone, next.kind === 'setup'),
    },
    next,
  };
}
