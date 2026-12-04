import { AlertTriangle, Ban, CircleCheck, PauseCircle, PlayCircle } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

import type { DescribedProblem } from '../problem-copy';
import type { NavTarget } from '../use-section-nav';
import type { WorkflowState } from '../types';
import { ProblemList } from './problem-list';

/**
 * Where the workflow is in its life, and the actions that move it on.
 *
 * Activate and Retire used to be menu items behind a gear icon, sitting next
 * to Delete, and Activate was silently disabled whenever the draft was dirty
 * or incomplete — with no title, so the reader got a dead item and no reason.
 * The action is a button now, and when it cannot run it still opens: what it
 * opens is the list of what is in the way, each line a route to the control.
 */

/**
 * The rail is the three stages a workflow passes through, not the four states
 * it can hold. Inactive is deliberately absent: pausing is a reversible switch
 * within the live stage, and listing it as a fourth step would read as a stage
 * on the way to Retired — something every workflow is yet to reach — when it
 * is neither required nor forward-only.
 */
const ORDER: Array<'Draft' | 'Active' | 'Retired'> = ['Draft', 'Active', 'Retired'];

/** Which stage of the rail a state sits at. Paused still sits at Active. */
const STAGE: Record<WorkflowState, 'Draft' | 'Active' | 'Retired'> = {
  Draft: 'Draft',
  Active: 'Active',
  Inactive: 'Active',
  Retired: 'Retired',
};

const DOT: Record<WorkflowState, string> = {
  Draft: 'bg-chart-4',
  Active: 'bg-chart-3',
  Inactive: 'bg-warning',
  Retired: 'bg-muted-foreground/60',
};

export function LifecycleBar({
  state,
  dirty,
  blockers,
  busy,
  readOnly,
  onDeploy,
  onDeactivate,
  onActivate,
  onRetire,
  onFix,
}: {
  state: WorkflowState;
  /**
   * An unsaved draft cannot be activated or resumed: the server reads the
   * stored copy, so it would act on something other than what is on screen.
   */
  dirty: boolean;
  /** Everything `validateDraft` and `validateForDeploy` found, already located. */
  blockers: DescribedProblem[];
  busy: boolean;
  readOnly: boolean;
  onDeploy: () => void;
  onDeactivate: () => void;
  onActivate: () => void;
  onRetire: () => void;
  onFix: (target: NavTarget) => void;
}) {
  const stage = STAGE[state];
  const reached = ORDER.indexOf(stage);
  const paused = state === 'Inactive';

  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-2.5">
      <ol className="flex items-center gap-2" aria-label="Lifecycle">
        {ORDER.map((s, i) => {
          const current = s === stage;
          const past = i < reached;
          // The live stage says "Paused" while it is: the rail is where the
          // workflow stands, and "Active" would be a plain untruth there.
          const label = current && paused && s === 'Active' ? 'Paused' : s;
          return (
            <li key={s} className="flex items-center gap-2">
              {i > 0 ? (
                <span
                  aria-hidden
                  className={cn('h-px w-6', past || current ? 'bg-border' : 'bg-border/50')}
                />
              ) : null}
              <span
                aria-current={current ? 'step' : undefined}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold',
                  current && 'bg-muted text-foreground',
                  !current && (past ? 'text-muted-foreground' : 'text-muted-foreground/50'),
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    'size-1.5 rounded-full',
                    current ? DOT[state] : past ? 'bg-muted-foreground/50' : 'bg-muted-foreground/25',
                  )}
                />
                {label}
              </span>
            </li>
          );
        })}
      </ol>

      <LifecycleAction
        state={state}
        dirty={dirty}
        blockers={blockers}
        busy={busy}
        readOnly={readOnly}
        onDeploy={onDeploy}
        onDeactivate={onDeactivate}
        onActivate={onActivate}
        onRetire={onRetire}
        onFix={onFix}
      />
    </div>
  );
}

function LifecycleAction({
  state,
  dirty,
  blockers,
  busy,
  readOnly,
  onDeploy,
  onDeactivate,
  onActivate,
  onRetire,
  onFix,
}: {
  state: WorkflowState;
  dirty: boolean;
  blockers: DescribedProblem[];
  busy: boolean;
  readOnly: boolean;
  onDeploy: () => void;
  onDeactivate: () => void;
  onActivate: () => void;
  onRetire: () => void;
  onFix: (target: NavTarget) => void;
}) {
  if (state === 'Retired' || readOnly) {
    return (
      <span className="type-caption text-muted-foreground">
        Retired workflows take no further lifecycle action.
      </span>
    );
  }

  if (state === 'Active') {
    return (
      <div className="flex items-center gap-2">
        <Button variant="outline" disabled={busy} onClick={onDeactivate}>
          <PauseCircle className="size-4 mr-1 text-warning" /> Pause
        </Button>
        <Button variant="outline" disabled={busy} onClick={onRetire}>
          <Ban className="size-4 mr-1 text-chart-4" /> Retire
        </Button>
      </div>
    );
  }

  // Paused. Resume is the move to lead with; retiring from here is allowed and
  // stays available, so a workflow stopped for good need not be restarted
  // first. Resume is gated like an activation because the server re-validates
  // it — the document stayed editable while it was paused.
  if (state === 'Inactive') {
    return (
      <div className="flex items-center gap-2">
        <GatedAction
          verb="Resume"
          icon={<PlayCircle className="size-4 mr-1" />}
          gerund="resuming"
          dirty={dirty}
          blockers={blockers}
          busy={busy}
          onRun={onActivate}
          onFix={onFix}
        />
        <Button variant="outline" disabled={busy} onClick={onRetire}>
          <Ban className="size-4 mr-1 text-chart-4" /> Retire
        </Button>
      </div>
    );
  }

  return (
    <GatedAction
      verb="Activate"
      icon={<CircleCheck className="size-4 mr-1" />}
      gerund="activating"
      dirty={dirty}
      blockers={blockers}
      busy={busy}
      onRun={onDeploy}
      onFix={onFix}
    />
  );
}

/**
 * A lifecycle move the server validates before it runs: a plain button when
 * nothing is in the way, and otherwise the same button opening the list of
 * what is — each line a route to the control that fixes it. An unsaved edit
 * counts as a blocker in its own right, because the server reads the stored
 * document and would act on something other than what is on screen.
 */
function GatedAction({
  verb,
  icon,
  gerund,
  dirty,
  blockers,
  busy,
  onRun,
  onFix,
}: {
  verb: string;
  icon: React.ReactNode;
  gerund: string;
  dirty: boolean;
  blockers: DescribedProblem[];
  busy: boolean;
  onRun: () => void;
  onFix: (target: NavTarget) => void;
}) {
  const count = blockers.length + (dirty ? 1 : 0);

  if (count === 0) {
    return (
      <Button disabled={busy} onClick={onRun}>
        {icon} {verb}
      </Button>
    );
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" disabled={busy}>
          <AlertTriangle className="size-4 mr-1 text-warning" />
          {verb}
          <span className="ml-1.5 rounded-full bg-warning/15 px-1.5 text-[11px] font-semibold tabular-nums text-warning-700 dark:text-warning">
            {count}
          </span>
          <span className="sr-only">blockers</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-96">
        <p className="type-label mb-2 text-foreground">
          {count} thing{count === 1 ? '' : 's'} in the way of {gerund}
        </p>
        {dirty ? (
          <p className="type-body-sm mb-2 rounded-md border border-border bg-muted/40 p-2 text-muted-foreground">
            The draft has unsaved edits, and the server reads the stored document — so save first.
            The bar at the foot of the page does it.
          </p>
        ) : null}
        <ProblemList problems={blockers} onFix={onFix} className="max-h-64 overflow-y-auto" />
      </PopoverContent>
    </Popover>
  );
}
