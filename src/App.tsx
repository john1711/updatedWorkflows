import { Navigate, Route, Routes } from 'react-router-dom';
import { ThemeProvider } from 'next-themes';

import { AppShell } from '@/components/layout/AppShell';
import { EmptyState } from '@/components/shared/EmptyState';
import { WorkflowsScreen } from '@/features/workflows/components/workflows-screen';
import { WorklistQueueScreen } from '@/features/worklists/components/worklist-queue-screen';
import { WorklistsScreen } from '@/features/worklists/components/worklists-screen';
import { DEFAULT_THEME } from '@/lib/theme';

export default function App() {
  return (
    <ThemeProvider attribute="class" defaultTheme={DEFAULT_THEME} enableSystem={false}>
      <Routes>
        <Route element={<AppShell />}>
          {/* The studio is the landing page; the queue side is one click away. */}
          <Route index element={<Navigate to="/workflows" replace />} />
          {/* One screen for both: the studio keeps its workflow rail on the
              left, and the route is what selects the workflow shown beside it. */}
          <Route path="workflows" element={<WorkflowsScreen />} />
          <Route path="workflows/:workflowId" element={<WorkflowsScreen />} />
          <Route path="worklists" element={<WorklistsScreen />} />
          <Route path="worklists/:worklistId" element={<WorklistQueueScreen />} />
          <Route
            path="*"
            element={<EmptyState title="Page not found" description="Check the address, or pick a section above." />}
          />
        </Route>
      </Routes>
    </ThemeProvider>
  );
}
