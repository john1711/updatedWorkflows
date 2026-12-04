import { AlertTriangle } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

import type { DescribedProblem } from '../problem-copy';
import { stepBadge } from '../steps';
import type { NavTarget } from '../use-section-nav';

/**
 * A validation problem as directions rather than as a document path.
 *
 * The old list printed `worklists[0].filters[2].role` in a code span and left
 * the author to work out which card that was. Here the subject is the thing
 * they named, the message is a sentence, and the locator is a button: pressing
 * it opens the tab, scrolls the card into view and puts the cursor in it.
 */
export function ProblemList({
  problems,
  onFix,
  /** Off inside the readiness panel, where the surrounding row is the locator. */
  showLocation = true,
  className,
}: {
  problems: DescribedProblem[];
  /** Omitted where navigation makes no sense — the locator then reads as text. */
  onFix?: (target: NavTarget) => void;
  showLocation?: boolean;
  className?: string;
}) {
  if (problems.length === 0) return null;

  return (
    <ul className={cn('space-y-1.5', className)}>
      {problems.map((p, i) => {
        const { location } = p;
        const where = location ? `${stepBadge(location.step.id)} · ${location.step.title}` : null;
        return (
          <li key={`${p.error.path}-${i}`} className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="type-body-sm text-foreground">
                {p.subject ? <span className="font-medium">{p.subject} — </span> : null}
                {p.message}
              </p>
              {!showLocation ? null : where ? (
                onFix && location ? (
                  <Button
                    variant="link"
                    size="sm"
                    className="h-auto p-0 text-xs font-medium"
                    onClick={() =>
                      onFix({
                        section: location.step.section,
                        anchor: location.anchor,
                        fallbackAnchor: location.fallbackAnchor,
                      })
                    }
                  >
                    Fix in {where}
                  </Button>
                ) : (
                  <p className="type-caption text-muted-foreground">{where}</p>
                )
              ) : (
                // Nothing on screen claims the path; the message is all there
                // is, and inventing a destination for it would be worse.
                <p className="type-caption font-mono text-muted-foreground">{p.error.path}</p>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
