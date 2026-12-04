import * as React from 'react';

import { TabsList, TabsTrigger } from '@/components/ui/tabs';

import type { StepId } from '../steps';

export interface StepSwitchItem {
  id: StepId;
  /** The step's number across the whole screen. */
  n: number;
  title: string;
  /** One line under the title: what the step is for, or how far along it is. */
  detail: React.ReactNode;
  /** A count beside the title, when the step is a list of something. */
  count?: number;
  /** Where the author is in the job, for `aria-current` — not the same as selected. */
  current?: boolean;
  /** Something in this step stops the save, shown the way the section tabs show it. */
  problem?: boolean;
}

/**
 * The step cards at the top of a section that shows one step at a time. They
 * are the switch between the steps and the whole of the guide: each says what
 * its step is for (or how far along it is), and the numbering says which comes
 * first. Rendered inside the section's own `Tabs`, whose value is the step id.
 */
export function StepSwitch({ label, items }: { label: string; items: StepSwitchItem[] }) {
  return (
    <TabsList
      aria-label={label}
      className="grid h-auto w-full grid-cols-1 gap-2 bg-transparent p-0 sm:grid-cols-2"
    >
      {items.map((s) => (
        <TabsTrigger
          key={s.id}
          value={s.id}
          aria-current={s.current ? 'step' : undefined}
          className={
            'group/step h-auto items-start justify-start gap-2.5 whitespace-normal rounded-lg border border-border bg-card p-3 text-left ' +
            'hover:border-primary/40 data-[state=active]:border-primary data-[state=active]:bg-card data-[state=active]:shadow-sm data-[state=active]:ring-1 data-[state=active]:ring-primary/30'
          }
        >
          {/* The number always shows, in the same colours on every section:
              grey, or the primary colour on the step being shown. It is how
              the order of the job reads. How far along a step is reads from
              its detail line; the section tab carries the settled tick. */}
          <span className="flex size-[22px] shrink-0 items-center justify-center rounded-full bg-muted text-xs font-bold text-muted-foreground group-data-[state=active]/step:bg-primary group-data-[state=active]/step:text-primary-foreground">
            {s.n}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5 text-sm font-bold text-foreground">
              {s.title}
              {s.count !== undefined ? (
                <span className="rounded-full bg-muted px-1.5 text-[11px] font-semibold tabular-nums text-muted-foreground">
                  {s.count}
                </span>
              ) : null}
              {s.problem ? <span aria-hidden className="size-1.5 rounded-full bg-warning" /> : null}
            </span>
            <span className="mt-0.5 block text-xs font-normal text-muted-foreground">{s.detail}</span>
          </span>
        </TabsTrigger>
      ))}
    </TabsList>
  );
}
