import * as React from 'react';
import { ArrowRight, Plus } from 'lucide-react';

import { Button } from '@/components/ui/button';

import type { DraftDocument, ScopeStudy } from '../document';
import { routingFlow, type NextStep } from '../routing-flow';
import { step } from '../steps';
import { NextBar } from './next-step-bar';
import { StepSwitch } from './step-switch';

/**
 * The top of the Routing tab: the two steps (assign studies, then the
 * worklists made for them), how far along each is, and the one thing to do
 * next. The step cards are also the switch between the two — Routing shows one
 * at a time — so the progress costs no extra height.
 *
 * It used to open with a title and a paragraph defining a status attribute,
 * which the Assigned studies heading says again; that is said there now.
 * Rendered inside the routing `Tabs`, whose value is the step id.
 */
export function RoutingMap({
  worklists,
  assignedStudies,
  loading,
  readOnly,
  dirty,
  problems,
  onAssign,
  onCreateWorklist,
  onOpenWorklist,
}: {
  worklists: DraftDocument['worklists'];
  assignedStudies: ScopeStudy[];
  /** Assignments still loading: say nothing rather than "assign a study". */
  loading: boolean;
  readOnly: boolean;
  /** Unsaved changes, so "done" can say to save. */
  dirty: boolean;
  /** Which step has something stopping the save, for the dot on its card. */
  problems: { studies: boolean; worklists: boolean };
  onAssign: () => void;
  onCreateWorklist: (statusAttributeName: string) => void;
  onOpenWorklist: (index: number) => void;
}) {
  const flow = routingFlow(worklists, assignedStudies);
  // The worklists card carries two of the flow's stages: one worklist per
  // group, then each one set up. It is where the author is if either is.
  const worklistsCurrent = flow.stages.worklists === 'current' || flow.stages.setup === 'current';

  return (
    <section aria-label="How work is routed" className="mb-4 space-y-3">
      <StepSwitch
        label="Routing step"
        items={[
          {
            id: 'studies',
            n: step('studies').n,
            title: step('studies').title,
            count: assignedStudies.length,
            current: flow.stages.studies === 'current',
            problem: problems.studies,
            detail:
              assignedStudies.length === 0
                ? 'Pick the studies and their status attribute.'
                : 'The studies this workflow runs on, and where each keeps its status.',
          },
          {
            id: 'worklists',
            n: step('worklists').n,
            title: step('worklists').title,
            count: worklists.length,
            current: worklistsCurrent,
            problem: problems.worklists,
            detail:
              flow.groups.length === 0
                ? 'One for each group of studies, then its statuses, roles and columns.'
                : `${flow.coveredGroups} of ${flow.groups.length} group${flow.groups.length === 1 ? ' has' : 's have'} one` +
                  (worklists.length > 0 ? ` · ${flow.readyWorklists} of ${worklists.length} set up` : ''),
          },
        ]}
      />

      {!loading && !readOnly ? (
        <NextStepBar
          next={flow.next}
          dirty={dirty}
          onAssign={onAssign}
          onCreateWorklist={onCreateWorklist}
          onOpenWorklist={onOpenWorklist}
        />
      ) : null}
    </section>
  );
}

const MISSING: Record<'statuses' | 'roles' | 'handler', string> = {
  statuses: 'which statuses it shows',
  roles: 'which roles may open it',
  handler: 'its handler',
};

function NextStepBar({
  next,
  dirty,
  onAssign,
  onCreateWorklist,
  onOpenWorklist,
}: {
  next: NextStep;
  dirty: boolean;
  onAssign: () => void;
  onCreateWorklist: (statusAttributeName: string) => void;
  onOpenWorklist: (index: number) => void;
}) {
  let text: React.ReactNode;
  let action: React.ReactNode = null;
  switch (next.kind) {
    case 'assign':
      text = <>Start by assigning a study. You will pick the status attribute its records use.</>;
      action = (
        <Button size="sm" onClick={onAssign}>
          <Plus className="mr-1.5 h-3.5 w-3.5" />
          Assign a study
        </Button>
      );
      break;
    case 'create':
      text = (
        <>
          {next.studies.map((s) => s.label).join(', ')} {next.studies.length === 1 ? 'is' : 'are'} in no worklist yet.
          Create one for <code className="rounded bg-muted px-1 font-mono text-xs">{next.statusAttributeName}</code>.
        </>
      );
      action = (
        <Button size="sm" onClick={() => onCreateWorklist(next.statusAttributeName)}>
          <Plus className="mr-1.5 h-3.5 w-3.5" />
          Create worklist
        </Button>
      );
      break;
    case 'setup':
      text = (
        <>
          Set up <b className="font-semibold text-foreground">{next.name}</b>: choose{' '}
          {next.missing.map((m) => MISSING[m]).join(' and ')}.
        </>
      );
      action = (
        <Button size="sm" onClick={() => onOpenWorklist(next.index)}>
          Open {next.name}
          <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
        </Button>
      );
      break;
    case 'done':
      text = dirty
        ? <>Every study is in a worklist and every worklist is set up. Save your changes, then activate from Overview.</>
        : <>Every study is in a worklist and every worklist is set up. Add columns and row filters as you need.</>;
      break;
  }
  return (
    <NextBar done={next.kind === 'done'} action={action}>
      {text}
    </NextBar>
  );
}
