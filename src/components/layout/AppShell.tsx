import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { Database, Inbox, Layers, Moon, RotateCcw, Sun } from 'lucide-react';
import { useTheme } from 'next-themes';

import { ErrorBoundary } from '@/components/shared/ErrorBoundary';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { USE_MOCK } from '@/lib/axiosClient';
import { resetMockDb } from '@/mock/db';
import { Toaster } from '@/components/ui/toaster';
import { cn } from '@/lib/utils';

import { IdentitySwitcher } from './IdentitySwitcher';

const NAV = [
  { to: '/workflows', label: 'Workflows', icon: Layers, hint: 'Author and activate workflows' },
  { to: '/worklists', label: 'My worklists', icon: Inbox, hint: 'Work the queues your role can open' },
];

/**
 * The two families of this API are two different jobs — authoring a workflow
 * and working a queue — and the ACL grants them separately
 * (`WORKFLOW_MANAGEMENT` vs `WORKFLOW_QUERY`). They get one top-level nav item
 * each rather than being folded together.
 */
export function AppShell() {
  const { pathname } = useLocation();
  /*
    The studio brings its own layout — a fixed workflow rail and a scrolling
    detail pane — so it gets the viewport instead of the centred, padded column
    every other screen sits in.
  */
  const fullBleed = pathname === '/workflows' || pathname.startsWith('/workflows/');

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-40 border-b border-border bg-background/90 backdrop-blur supports-[backdrop-filter]:bg-background/70">
        <div className="mx-auto flex h-14 max-w-[1800px] items-center gap-6 px-4 sm:px-6">
          {/* <span className="type-h6 shrink-0">Workflow</span> */}

          <nav className="flex items-center gap-1">
            {NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                title={item.hint}
                className={({ isActive }) =>
                  cn(
                    'type-button inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 transition-colors',
                    isActive
                      ? 'bg-accent text-accent-foreground'
                      : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                  )
                }
              >
                <item.icon className="h-4 w-4" />
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-2">
            {USE_MOCK ? <MockBadge /> : null}
            <ThemeToggle />
            <IdentitySwitcher />
          </div>
        </div>
      </header>

      {/*
        Inside the shell, not around it: a screen that throws should leave the
        header and its navigation intact so the user can go somewhere else.
        Keyed by path so moving to another screen clears a caught error, rather
        than the boundary latching until a reload.
      */}
      <main
        className={cn(
          fullBleed
            ? 'h-[calc(100vh-3.5rem)] min-h-0'
            : 'mx-auto max-w-[1400px] px-4 py-6 sm:px-6 sm:py-8',
        )}
      >
        <ErrorBoundary key={pathname}>
          <Outlet />
        </ErrorBoundary>
      </main>

      <Toaster />
    </div>
  );
}

/**
 * Says the data is the in-browser mock (design §4 sample data), and offers the
 * way back to a clean seed after a demo has moved records around.
 */
function MockBadge() {
  return (
    <span className="hidden items-center gap-1 sm:flex">
      <Badge variant="gold" title="Every /api/v2 call is answered in the browser, seeded with the design doc's sample data">
        <Database className="mr-1 h-3 w-3" />
        Mock API
      </Badge>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Reset demo data"
        title="Reset demo data"
        onClick={() => {
          resetMockDb();
          window.location.reload();
        }}
      >
        <RotateCcw className="h-3.5 w-3.5" />
      </Button>
    </span>
  );
}

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const dark = resolvedTheme === 'dark';
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      onClick={() => setTheme(dark ? 'light' : 'dark')}
      aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}
    >
      {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
    </Button>
  );
}
