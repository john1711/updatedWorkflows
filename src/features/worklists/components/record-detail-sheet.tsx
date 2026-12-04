import * as React from 'react';
import { ArrowRight, History, PlayCircle, ShieldCheck } from 'lucide-react';

import { cn } from '@/lib/utils';

import { ApiErrorInline } from '@/components/shared/ApiErrorAlert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle,
} from '@/components/ui/sheet';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAsync } from '@/hooks/use-async';
import { getISTDateTimeSystemFormat } from '@/lib/utils.helpers';

import { worklistApi } from '../api';
import { TransitionDialog } from './transition-dialog';

/**
 * One record: its current status, the transitions this role can run *from that
 * status*, and the status trail.
 *
 * `availableTransitions` is narrower than the queue-level list — the queue
 * offers everything the role may ever run, this offers only what is legal now —
 * so acting from here cannot produce a "wrong current status" refusal.
 *
 * History comes from `aud_<entity>_attribute_value`, so it is the real audit
 * trail rather than an application log.
 */
export function RecordDetailSheet({
  worklistId,
  recordId,
  studyId,
  onClose,
  onTransitioned,
}: {
  worklistId: number;
  recordId: number | null;
  studyId: number | undefined;
  onClose: () => void;
  onTransitioned: () => void;
}) {
  const [transitionOpen, setTransitionOpen] = React.useState(false);
  const [preselectedId, setPreselectedId] = React.useState<number | undefined>();

  const open = recordId !== null;

  const record = useAsync(
    () => worklistApi.record(worklistId, recordId!, studyId),
    [worklistId, recordId, studyId],
    { enabled: open },
  );

  const history = useAsync(
    () => worklistApi.history(worklistId, recordId!, studyId),
    [worklistId, recordId, studyId],
    { enabled: open },
  );

  return (
    <>
      <Sheet open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
          <SheetHeader>
            <SheetTitle>Record {recordId}</SheetTitle>
            <SheetDescription>
              {record.data
                ? `${record.data.entityName} · study ${record.data.studyId}`
                : 'Loading…'}
            </SheetDescription>
          </SheetHeader>

          <div className="space-y-5 px-4 pb-6">
            {record.error ? <ApiErrorInline error={record.error} /> : null}

            {record.data ? (
              <>
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-muted/30 p-3">
                  <span className="type-overline text-muted-foreground">Current status</span>
                  <Badge variant="secondary">{record.data.status.name ?? '—'}</Badge>
                </div>

                <div className="space-y-2">
                  <p className="type-overline text-muted-foreground">
                    Available to you ({record.data.availableTransitions.length})
                  </p>
                  {record.data.availableTransitions.length === 0 ? (
                    <p className="type-caption text-muted-foreground">
                      No transition out of this status is granted to your role.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {record.data.availableTransitions.map((transition) => (
                        <div
                          key={transition.transitionId}
                          className={cn(
                            'group/transition flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2',
                            'transition-colors hover:border-primary/40 hover:bg-accent/40',
                          )}
                        >
                          <span className="min-w-0">
                            <span className="type-label block truncate">{transition.transitionName}</span>
                            <span className="type-caption flex items-center gap-1 text-muted-foreground">
                              {record.data!.status.name ?? '—'}
                              <ArrowRight className="h-3 w-3 transition-transform duration-200 group-hover/transition:translate-x-0.5" />
                              {transition.toStatus}
                            </span>
                          </span>
                          <span className="flex shrink-0 items-center gap-2">
                            {transition.requiresApproval ? (
                              <Badge variant="warning">
                                <ShieldCheck className="mr-1 h-3 w-3" />
                                confirm
                              </Badge>
                            ) : null}
                            <Button
                              size="sm"
                              onClick={() => {
                                setPreselectedId(transition.transitionId);
                                setTransitionOpen(true);
                              }}
                            >
                              <PlayCircle className="mr-1 h-3.5 w-3.5" />
                              Run
                            </Button>
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <Tabs defaultValue="fields">
                  <TabsList>
                    <TabsTrigger value="fields">Fields</TabsTrigger>
                    <TabsTrigger value="history">History</TabsTrigger>
                  </TabsList>

                  <TabsContent value="fields" className="mt-3">
                    {record.data.columns.length === 0 ? (
                      <p className="type-caption text-muted-foreground">
                        This worklist is CUSTOM, so its columns come from the handler and are not
                        resolved for a single record.
                      </p>
                    ) : (
                      <dl className="divide-y divide-border overflow-hidden rounded-lg border border-border">
                        {record.data.columns.filter((column) => column.isVisible).map((column) => {
                          const value = record.data!.values[column.fieldName];
                          return (
                            <div key={column.fieldName} className="flex gap-4 px-3 py-2 transition-colors hover:bg-muted/40">
                              <dt className="type-caption w-2/5 shrink-0 text-muted-foreground">
                                {column.displayName}
                                {!column.isAvailable ? (
                                  <span className="block text-[11px]">not defined for this study</span>
                                ) : null}
                              </dt>
                              <dd className="type-table min-w-0 flex-1 break-words">
                                {value === null || value === undefined || value === ''
                                  ? '—'
                                  : typeof value === 'boolean'
                                    ? value ? 'Yes' : 'No'
                                    : String(value)}
                              </dd>
                            </div>
                          );
                        })}
                      </dl>
                    )}
                  </TabsContent>

                  <TabsContent value="history" className="mt-3">
                    {history.error ? (
                      <ApiErrorInline error={history.error} />
                    ) : history.loading ? (
                      <p className="type-caption text-muted-foreground">Loading history…</p>
                    ) : (history.data?.data.length ?? 0) === 0 ? (
                      <p className="type-caption text-muted-foreground">
                        No status changes recorded for this record yet.
                      </p>
                    ) : (
                      <ol className="space-y-3">
                        {history.data!.data
                          .slice()
                          .reverse()
                          .map((entry, i) => (
                            <li key={i} className="flex gap-3">
                              <div className="mt-0.5 flex flex-col items-center">
                                <span
                                  className={cn(
                                    'flex size-6 shrink-0 items-center justify-center rounded-full border',
                                    i === 0
                                      ? 'border-primary/40 bg-accent text-accent-foreground'
                                      : 'border-border bg-muted text-muted-foreground',
                                  )}
                                >
                                  <History className="h-3 w-3" />
                                </span>
                                {i < history.data!.data.length - 1 ? (
                                  <span className="mt-1 w-px flex-1 bg-border" />
                                ) : null}
                              </div>
                              <div className="min-w-0 flex-1 pb-1">
                                <p className="type-label flex flex-wrap items-center gap-1.5">
                                  {entry.fromStatus ? (
                                    <>
                                      <span className="text-muted-foreground">{entry.fromStatus}</span>
                                      <ArrowRight className="h-3 w-3 text-muted-foreground" />
                                    </>
                                  ) : null}
                                  <span>{entry.toStatus ?? '—'}</span>
                                  <Badge variant="outline" className="text-[10px]">{entry.action}</Badge>
                                </p>
                                <p className="type-caption text-muted-foreground">
                                  {getISTDateTimeSystemFormat(entry.dateChanged)}
                                  {entry.changedBy ? ` · ${entry.changedBy}` : ''}
                                </p>
                                {entry.changeReasonDetail ? (
                                  <p className="type-body-sm mt-0.5 break-words">{entry.changeReasonDetail}</p>
                                ) : null}
                              </div>
                            </li>
                          ))}
                      </ol>
                    )}
                  </TabsContent>
                </Tabs>
              </>
            ) : record.loading ? (
              <div className="space-y-3">
                <div className="h-6 w-40 animate-pulse rounded bg-muted" />
                <div className="h-24 animate-pulse rounded bg-muted" />
                <div className="h-40 animate-pulse rounded bg-muted" />
              </div>
            ) : null}
          </div>
        </SheetContent>
      </Sheet>

      {recordId !== null && record.data ? (
        <TransitionDialog
          open={transitionOpen}
          worklistId={worklistId}
          recordIds={[recordId]}
          transitions={record.data.availableTransitions}
          initialTransitionId={preselectedId}
          onClose={() => setTransitionOpen(false)}
          onDone={() => {
            setTransitionOpen(false);
            void record.reload();
            void history.reload();
            onTransitioned();
          }}
        />
      ) : null}
    </>
  );
}
