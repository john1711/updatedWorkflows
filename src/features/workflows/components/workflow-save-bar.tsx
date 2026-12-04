import { AlertTriangle, RotateCcw, Save } from 'lucide-react';

import { Button } from '@/components/ui/button';

import type { DocumentPart } from '../document';
import { step, type StepId } from '../steps';

/**
 * The unsaved draft, said out loud.
 *
 * Three of the five authoring steps edit a document that is not written until
 * Save, and the other two take effect the moment they are confirmed. Nothing
 * on screen used to mark the difference — Save was a header button that went
 * grey, and an author who had rearranged half the state machine had no signal
 * that none of it existed yet. The bar follows the page, names which parts are
 * unsaved, and holds the only Save and Discard.
 *
 * It is absent when there is nothing to say. A permanently docked bar reading
 * "no changes" is just chrome.
 */

/** Every part is also a step, so the bar can name it the way the cards do. */
const PART_STEP: Record<DocumentPart, StepId> = {
  details: 'details',
  statuses: 'statuses',
  transitions: 'transitions',
  worklists: 'worklists',
};

/** "Statuses", "Statuses and Worklists", "Details, Statuses and Worklists". */
function nameParts(parts: DocumentPart[]): string {
  const titles = parts.map((p) => step(PART_STEP[p]).title);
  if (titles.length <= 1) return titles[0] ?? '';
  return `${titles.slice(0, -1).join(', ')} and ${titles[titles.length - 1]}`;
}

export function SaveBar({
  parts,
  problemCount,
  busy,
  onDiscard,
  onSave,
  onShowProblems,
}: {
  /** Which parts of the document differ from what is stored. */
  parts: DocumentPart[];
  /** What `validateDraft` refuses to save over. Zero means Save is live. */
  problemCount: number;
  busy: boolean;
  onDiscard: () => void;
  onSave: () => void;
  /** Takes the author back up to the list, which is where the fixes are. */
  onShowProblems: () => void;
}) {
  const dirty = parts.length > 0;
  if (!dirty && problemCount === 0) return null;

  return (
    <div
      aria-label="Unsaved changes"
      className="sticky bottom-0 z-30 -mx-6 mt-6 border-t border-border bg-card/95 px-6 py-3 backdrop-blur supports-[backdrop-filter]:bg-card/80 lg:-mx-9 lg:px-9"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          {dirty ? <span aria-hidden className="size-2 shrink-0 rounded-full bg-chart-4" /> : null}
          <p className="type-body-sm min-w-0 text-foreground">
            {dirty ? (
              <>
                <span className="font-semibold">Unsaved changes</span>
                <span className="text-muted-foreground">
                  {' '}
                  in {nameParts(parts)}. Nothing is written until you save.
                </span>
              </>
            ) : (
              <span className="text-muted-foreground">
                The draft matches what is stored, but it would not validate.
              </span>
            )}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {problemCount > 0 ? (
            <Button variant="outline" size="sm" onClick={onShowProblems}>
              <AlertTriangle className="size-3.5 mr-1 text-warning" />
              {problemCount} problem{problemCount === 1 ? '' : 's'}
            </Button>
          ) : null}

          <Button variant="ghost" onClick={onDiscard} disabled={busy || !dirty}>
            <RotateCcw className="size-4 mr-1" /> Discard
          </Button>
          <Button
            onClick={onSave}
            disabled={busy || !dirty || problemCount > 0}
            title={problemCount ? 'Fix the listed problems first' : undefined}
          >
            <Save className="size-4 mr-1" /> Save
          </Button>
        </div>
      </div>
    </div>
  );
}
