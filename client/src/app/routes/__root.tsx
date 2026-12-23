import { createRootRoute, Outlet } from '@tanstack/react-router';
import { Suspense } from 'react';
import { ErrorBoundary } from '@/ui/error-boundary';

export const Route = createRootRoute({
  component: () => (
    <div className="hatch-space-root" data-hatch-space-root>
      <ErrorBoundary variant="shell">
        <Suspense fallback={<div>Loading…</div>}>
          <Outlet />
        </Suspense>
      </ErrorBoundary>
    </div>
  ),
});

export const rootRoute = Route;