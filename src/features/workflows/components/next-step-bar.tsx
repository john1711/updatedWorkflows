import * as React from 'react';
import { Check, Sparkles } from 'lucide-react';

import { cn } from '@/lib/utils';

/**
 * "Next: …" under a section's step cards: the one thing to do next, with a
 * button that does it or goes there. Configure and Routing each work out what
 * that is; this is only how it reads, so the two sections speak the same way.
 */
export function NextBar({
  done,
  children,
  action,
}: {
  /** Nothing left in this section: reads as "All set." in the success colour. */
  done: boolean;
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div
      role="status"
      className={cn(
        'flex flex-col gap-2 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between',
        done ? 'border-success/40 bg-success-50 dark:bg-success/10' : 'border-primary/30 bg-card',
      )}
    >
      <p className="type-body-sm flex items-start gap-2 text-foreground">
        {done ? (
          <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" />
        ) : (
          <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
        )}
        <span>
          <b className="font-semibold">{done ? 'All set. ' : 'Next: '}</b>
          {children}
        </span>
      </p>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}
