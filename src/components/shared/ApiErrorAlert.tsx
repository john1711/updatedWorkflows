import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { ApiError } from '@/lib/apiError';

/**
 * Renders a normalised `ApiError`. INVALID_DOCUMENT (and the dev server's
 * request-validation rejections) carry every problem found rather than the
 * first, so the list is shown in full — that report is the main way the studio
 * tells an author what is wrong.
 */
export function ApiErrorAlert({
  error,
  onRetry,
  className,
}: {
  error: ApiError;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn('rounded-lg border border-destructive/30 bg-error-50 p-4 dark:bg-destructive/10', className)}
    >
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
        <div className="min-w-0 flex-1 space-y-2">
          <p className="type-label text-destructive">{error.message}</p>

          {error.errors.length > 0 ? (
            <ul className="space-y-1">
              {error.errors.map((e, i) => (
                <li key={`${e.path}-${i}`} className="type-caption text-muted-foreground">
                  {e.path ? <code className="font-mono text-[11px] text-foreground">{e.path}</code> : null}
                  {e.path ? ' — ' : null}
                  {e.message}
                </li>
              ))}
            </ul>
          ) : null}

          {error.indxCode ? (
            <p className="type-caption text-muted-foreground">
              {error.indxCode}
              {error.code ? ` · ${error.code}` : ''}
              {error.status ? ` · HTTP ${error.status}` : ''}
            </p>
          ) : null}
        </div>

        {onRetry ? (
          <Button variant="outline" size="sm" onClick={onRetry}>
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
            Retry
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** Compact inline variant for use inside a dialog. */
export function ApiErrorInline({ error }: { error: ApiError }) {
  return (
    <div role="alert" className="rounded-md border border-destructive/30 bg-error-50 px-3 py-2 dark:bg-destructive/10">
      <p className="type-caption text-destructive">{error.message}</p>
      {error.errors.length > 0 ? (
        <ul className="mt-1 max-h-40 space-y-0.5 overflow-y-auto">
          {error.errors.map((e, i) => (
            <li key={`${e.path}-${i}`} className="type-caption text-muted-foreground">
              {e.path ? <code className="font-mono text-[11px]">{e.path}</code> : null}
              {e.path ? ' — ' : null}
              {e.message}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
