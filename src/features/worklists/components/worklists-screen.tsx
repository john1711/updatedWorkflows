import { Link } from 'react-router-dom';
import { ArrowRight, Inbox, Layers } from 'lucide-react';

import { ApiErrorAlert } from '@/components/shared/ApiErrorAlert';
import { EmptyState } from '@/components/shared/EmptyState';
import { PageHeader } from '@/components/shared/PageHeader';
import { Badge } from '@/components/ui/badge';
import { useAsync } from '@/hooks/use-async';
import { cn } from '@/lib/utils';
import { useIdentityStore } from '@/store/identityStore';

import { worklistApi } from '../api';

/**
 * "My queues". The API returns only the worklists the caller's role may open,
 * so there is nothing to filter client-side — an empty list means the role has
 * no worklist grants, not that something failed.
 *
 * Counts are live per (worklist, study). The backend runs one count query per
 * pair, so this screen is the one to watch if the home page gets slow.
 */
export function WorklistsScreen() {
  const identity = useIdentityStore((s) => s.identity);
  const queues = useAsync(() => worklistApi.mine(), [identity.roleId]);

  const waiting = queues.data?.reduce((sum, q) => sum + q.totalCount, 0) ?? 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="My worklists"
        description={`Queues your role (${identity.roleName}) can open, with the number of records waiting.`}
        actions={
          queues.data && queues.data.length > 0 ? (
            <Badge variant="secondary" className="px-2.5 py-1">
              {waiting} record{waiting === 1 ? '' : 's'} waiting in {queues.data.length} queue
              {queues.data.length === 1 ? '' : 's'}
            </Badge>
          ) : undefined
        }
      />

      {queues.error ? <ApiErrorAlert error={queues.error} onRetry={queues.reload} /> : null}

      {queues.loading && !queues.data ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-40 animate-pulse rounded-xl bg-muted" />
          ))}
        </div>
      ) : (queues.data?.length ?? 0) === 0 && !queues.error ? (
        <div className="rounded-xl border border-border bg-card">
          <EmptyState
            icon={Inbox}
            title="No worklists for your role"
            description="A worklist appears here once an active workflow grants your role access to it. A paused workflow's queues are closed, so they leave this list until it resumes. Check the role selector in the header if you expected one."
          />
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {queues.data?.map((queue) => {
            const empty = queue.totalCount === 0;
            // Each study's share of the queue, so a queue that is really one
            // busy study does not read as evenly spread work.
            const busiest = Math.max(1, ...queue.studies.map((s) => s.count));
            return (
              <Link
                key={queue.worklistId}
                to={`/worklists/${queue.worklistId}`}
                className={cn(
                  'group relative flex flex-col gap-3 overflow-hidden rounded-xl border border-border bg-card p-4',
                  'transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-3',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    'absolute inset-x-0 top-0 h-0.5 origin-left scale-x-0 transition-transform duration-300 group-hover:scale-x-100',
                    empty ? 'bg-border' : 'bg-primary',
                  )}
                />

                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="type-h6 truncate group-hover:text-primary">{queue.worklistName}</p>
                    <p className="type-caption flex items-center gap-1 text-muted-foreground">
                      <Layers className="h-3 w-3 shrink-0" />
                      <span className="truncate">{queue.workflowName}</span>
                    </p>
                  </div>
                  <span
                    className={cn(
                      'type-h4 shrink-0 tabular-nums',
                      empty && 'text-muted-foreground',
                    )}
                    title={`${queue.totalCount} record(s) waiting`}
                  >
                    {queue.totalCount}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="outline" className="font-mono text-[11px]">{queue.entityName}</Badge>
                  {queue.worklistType === 'CUSTOM' ? <Badge variant="gold">CUSTOM</Badge> : null}
                  {queue.workflowState === 'Retired' ? (
                    <Badge variant="outline" className="text-muted-foreground">workflow retired</Badge>
                  ) : null}
                </div>

                <div className="space-y-1">
                  <p className="type-overline text-muted-foreground">Statuses</p>
                  <p className="type-caption">
                    {queue.statuses.length ? queue.statuses.join(' · ') : 'None — this queue is always empty'}
                  </p>
                </div>

                {queue.studies.length > 0 ? (
                  <div className="space-y-1.5 border-t border-border pt-2">
                    <p className="type-overline text-muted-foreground">
                      {queue.studies.length === 1 ? 'Study' : `${queue.studies.length} studies`}
                    </p>
                    <ul className="space-y-1">
                      {queue.studies.slice(0, 4).map((study) => (
                        <li key={study.studyId} className="space-y-0.5">
                          <span className="type-caption flex items-center justify-between gap-2">
                            <span className="truncate">{study.studyName || `Study ${study.studyId}`}</span>
                            <span className="shrink-0 tabular-nums text-muted-foreground">{study.count}</span>
                          </span>
                          <span aria-hidden className="block h-1 overflow-hidden rounded-full bg-muted">
                            <span
                              className="block h-full rounded-full bg-primary/50 transition-all duration-300 group-hover:bg-primary"
                              style={{ width: `${Math.round((study.count / busiest) * 100)}%` }}
                            />
                          </span>
                        </li>
                      ))}
                      {queue.studies.length > 4 ? (
                        <li className="type-caption text-muted-foreground">+{queue.studies.length - 4} more</li>
                      ) : null}
                    </ul>
                  </div>
                ) : null}

                <span className="type-caption mt-auto flex items-center gap-1 pt-1 text-muted-foreground transition-colors group-hover:text-primary">
                  Open queue
                  <ArrowRight className="h-3 w-3 transition-transform duration-200 group-hover:translate-x-0.5" />
                </span>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
