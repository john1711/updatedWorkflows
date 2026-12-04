import * as React from 'react';
import { TriangleAlert } from 'lucide-react';

import { Button } from '@/components/ui/button';

/**
 * Catches a render-time throw and shows it, instead of letting React unmount
 * the tree and leave a white page.
 *
 * This exists because of a specific, repeated failure: a screen reads a list
 * off an API response (`detail.narrowedBy.length`, `worklist.filters.length`),
 * a server deployed a few minutes behind the client omits that key, and the
 * whole app goes blank — with nothing on screen to say what happened or where.
 * The API layers now default those lists, which is the real fix; this is the
 * net under it, so the next one of these is a legible message rather than a
 * support ticket that says "it's blank".
 *
 * Deliberately not a retry of the failed render: the state that threw is still
 * there, so re-rendering the same tree would just throw again. Reset clears the
 * error and sends the user somewhere known to work.
 */
interface State {
  error: Error | null;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    // The component stack is what names the screen that threw; the browser's
    // own report does not include it.
    console.error('Unhandled render error:', error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="flex min-h-[60vh] items-center justify-center p-6">
        <div className="max-w-xl space-y-4 rounded-xl border border-destructive/40 bg-destructive/5 p-6">
          <p className="type-label flex items-center gap-2 text-destructive">
            <TriangleAlert className="h-4 w-4 shrink-0" />
            This screen failed to render
          </p>
          <p className="type-body-sm text-muted-foreground">
            Something the page expected was missing or the wrong shape. This is a bug in the app,
            not something you did. If the API was deployed separately from this page, they may be
            out of step — a reload once both are up usually clears it.
          </p>
          <pre className="table-scroll max-h-40 overflow-auto rounded-lg border border-border bg-muted/40 p-3 font-mono text-xs">
            {error.message || String(error)}
          </pre>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => window.location.reload()}>Reload the page</Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                this.setState({ error: null });
                window.location.assign('/');
              }}
            >
              Go to the start
            </Button>
          </div>
          <p className="type-caption text-muted-foreground">
            The full stack, including which component threw, is in the browser console.
          </p>
        </div>
      </div>
    );
  }
}
