import * as React from 'react';
import { CircleDot, Flag, Layers, Plus, Trash2 } from 'lucide-react';

import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { DragHandle } from '@/components/shared/DragHandle';
import { EmptyState } from '@/components/shared/EmptyState';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { useDragList } from '@/hooks/use-drag-list';
import { cn } from '@/lib/utils';

import {
  addStatus, draftName, finalName, isRenamed, move, removeStatus, renameStatus, setInitialStatus,
  setStatusStage, stagesInUse,
  type DraftDocument,
} from '../document';

/**
 * Statuses tab. Order in this list *is* `sequenceOrder`, which is renumbered
 * on save, so reordering is a drag-free up/down affair rather than a number
 * field nobody keeps consistent.
 *
 * A status that still holds records cannot be removed (the server answers
 * `STATUS_IN_USE`), so the count is shown next to it and the delete button is
 * disabled rather than letting the save fail.
 *
 * Two counts, and only one of them is that guard. `inUseCounts` is records with
 * a stored status row — what removal would strand. `autoEntered` is records the
 * workflow shows at the initial status without having written a row; they are
 * in the queues, so they belong in the number labelled Records, but removing
 * the status loses them nothing and the delete button ignores them.
 *
 * Stage is the author's own grouping and is optional: it names the swimlane the
 * visual builder draws the status in, and nothing else reads it. There is no
 * list of stages to pick from because there is no such list to keep — a stage
 * exists because a status names it — so the field is free text with the stages
 * already in this workflow offered as suggestions.
 */
export function StatusEditor({
  draft,
  onChange,
  inUseCounts,
  autoEntered,
  readOnly,
}: {
  draft: DraftDocument;
  onChange: (draft: DraftDocument) => void;
  /** Records holding a stored status: the removal guard. */
  inUseCounts: Record<string, number>;
  /** Records shown here without a row written — only the initial status has any. */
  autoEntered?: Record<string, number>;
  readOnly: boolean;
}) {
  const [pendingRemove, setPendingRemove] = React.useState<number | null>(null);

  // One suggestion list for the whole table: the stages this workflow already
  // names. It is a suggestion, not a constraint — typing a new one is how a
  // stage comes into being.
  const stageListId = React.useId();
  const stages = stagesInUse(draft);

  const drag = useDragList({
    disabled: readOnly,
    count: draft.statuses.length,
    onReorder: (from, to) => onChange({ ...draft, statuses: move(draft.statuses, from, to) }),
  });

  /** Records are counted against the stored name, not a pending rename. */
  const heldBy = (index: number) => inUseCounts[draft.statuses[index].name] ?? 0;
  const autoAt = (index: number) => autoEntered?.[draft.statuses[index].name] ?? 0;

  const dependents = (index: number) => {
    const name = finalName(draft.statuses[index]);
    return {
      transitions: draft.transitions.filter((t) => t.fromStatus === name || t.toStatus === name).map(finalName),
      worklists: draft.worklists.filter((w) => w.statuses.includes(name)).map(finalName),
    };
  };

  const pending = pendingRemove === null ? null : dependents(pendingRemove);

  return (
    <div className="space-y-4">
      {/* What a status is, and the initial / order / stage rules, are in the
          card heading above; this row is only the action. */}
      {!readOnly ? (
        <div className="flex justify-end">
          <Button size="sm" onClick={() => onChange(addStatus(draft))}>
            <Plus className="mr-1.5 h-3.5 w-3.5" />
            Add status
          </Button>
        </div>
      ) : null}

      <div className="rounded-xl border border-border bg-card">
        {draft.statuses.length === 0 ? (
          <EmptyState
            icon={CircleDot}
            title="No statuses"
            description="A workflow needs at least one status, and exactly one of them must be initial."
            action={
              !readOnly ? (
                <Button size="sm" onClick={() => onChange(addStatus(draft))}>
                  <Plus className="mr-1.5 h-3.5 w-3.5" />
                  Add status
                </Button>
              ) : undefined
            }
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[64px]">Order</TableHead>
                <TableHead>Name</TableHead>
                <TableHead className="w-[200px]">Stage</TableHead>
                <TableHead className="w-[90px] text-center">Initial</TableHead>
                <TableHead className="w-[90px] text-center">Final</TableHead>
                <TableHead className="w-[110px] text-right">Records</TableHead>
                <TableHead className="w-[52px]" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {draft.statuses.map((status, index) => {
                const held = heldBy(index);
                const auto = autoAt(index);
                // What the queues hold. The delete guard below stays on `held`:
                // an auto-entered record has no stored state to strand.
                const total = held + auto;
                const renamed = isRenamed(status);
                return (
                  <TableRow
                    key={status.uid}
                    {...drag.itemProps(index)}
                    className={cn('group/row', drag.itemClassName(index))}
                  >
                    <TableCell>
                      {/* The grip takes Arrow Up/Down, so it is the whole
                          reorder control — no arrow buttons beside it. */}
                      <div className="flex items-center gap-1">
                        <DragHandle {...drag.handleProps(index)} label={`Reorder ${finalName(status)}`} />
                        <span className="type-caption w-4 tabular-nums text-muted-foreground">{index + 1}</span>
                      </div>
                    </TableCell>

                    <TableCell>
                      <Input
                        value={draftName(status)}
                        onChange={(e) => onChange(renameStatus(draft, index, e.target.value))}
                        disabled={readOnly}
                        className="h-8"
                        aria-label={`Status ${index + 1} name`}
                      />
                      {renamed ? (
                        <p className="type-caption mt-1 text-info">
                          Renaming from <code className="font-mono">{status.name}</code> on save.
                        </p>
                      ) : null}
                    </TableCell>

                    <TableCell>
                      <Input
                        value={status.stage ?? ''}
                        onChange={(e) => onChange(setStatusStage(draft, index, e.target.value))}
                        disabled={readOnly}
                        list={stageListId}
                        placeholder="None"
                        className="h-8"
                        aria-label={`Status ${index + 1} stage`}
                      />
                    </TableCell>

                    <TableCell className="text-center">
                      <Switch
                        checked={status.isInitial}
                        onCheckedChange={(checked) => {
                          // Exactly one initial: turning one on turns the rest
                          // off; turning the only one off is refused server-side,
                          // so it is simply ignored here.
                          if (checked) onChange(setInitialStatus(draft, index));
                        }}
                        disabled={readOnly || status.isInitial}
                        aria-label={`${finalName(status)} is the initial status`}
                      />
                    </TableCell>

                    <TableCell className="text-center">
                      <Switch
                        checked={status.isFinal}
                        onCheckedChange={(checked) =>
                          onChange({
                            ...draft,
                            statuses: draft.statuses.map((s, i) =>
                              i === index ? { ...s, isFinal: checked, isInitial: checked ? false : s.isInitial } : s,
                            ),
                          })
                        }
                        disabled={readOnly || status.isInitial}
                        aria-label={`${finalName(status)} is a final status`}
                      />
                    </TableCell>

                    <TableCell className="text-right">
                      <span
                        className={cn('type-caption tabular-nums', total > 0 && 'font-semibold text-foreground')}
                        title={
                          auto > 0
                            ? `${held} with a stored status, ${auto} shown here with none written yet`
                            : undefined
                        }
                      >
                        {total}
                      </span>
                    </TableCell>

                    <TableCell>
                      {!readOnly ? (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => setPendingRemove(index)}
                          disabled={held > 0}
                          title={held > 0 ? `${held} record(s) still hold this status` : 'Remove'}
                          aria-label={`Remove ${finalName(status)}`}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </div>

      <datalist id={stageListId}>
        {stages.map((stage) => (
          <option key={stage} value={stage} />
        ))}
      </datalist>

      {draft.statuses.some((s) => s.isFinal) ? (
        <p className="type-caption flex items-center gap-1.5 text-muted-foreground">
          <Flag className="h-3 w-3" />
          Final statuses mark the end of the flow. They are not enforced — a transition out of one is
          still legal if you define it.
        </p>
      ) : null}

      {stages.length > 0 ? (
        <p className="type-caption flex items-center gap-1.5 text-muted-foreground">
          <Layers className="h-3 w-3" />
          {stages.length === 1 ? 'One stage' : `${stages.length} stages`} on the canvas:{' '}
          {stages.join(', ')}. A status with no stage falls back to the Entry / Active / Final lane
          its flags imply.
        </p>
      ) : null}

      <ConfirmDialog
        open={pendingRemove !== null}
        title="Remove status?"
        description={
          pendingRemove === null
            ? ''
            : `"${finalName(draft.statuses[pendingRemove])}" will be removed when you save.`
        }
        confirmLabel="Remove"
        confirmVariant="destructive"
        onConfirm={() => {
          if (pendingRemove !== null) onChange(removeStatus(draft, pendingRemove));
          setPendingRemove(null);
        }}
        onCancel={() => setPendingRemove(null)}
      >
        {pending && (pending.transitions.length > 0 || pending.worklists.length > 0) ? (
          <div className="space-y-1.5 rounded-md border border-warning/40 bg-warning-50 p-3 dark:bg-warning/10">
            <p className="type-caption font-semibold text-warning-700 dark:text-warning">
              This also drops references to it:
            </p>
            {pending.transitions.length > 0 ? (
              <p className="type-caption text-warning-700 dark:text-warning">
                Transitions removed: {pending.transitions.join(', ')}
              </p>
            ) : null}
            {pending.worklists.length > 0 ? (
              <p className="type-caption text-warning-700 dark:text-warning">
                Dropped from worklist queues: {pending.worklists.join(', ')}
              </p>
            ) : null}
          </div>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}
