import { createRoute } from '@tanstack/react-router';
import { Route as rootRoute } from './__root';
import { Suspense } from 'react';
// Notes browser component - will be imported from features/notes/notes-browser

export const Route = createRoute({
  getParentRoute: () => rootRoute,
  path: '/notes',
  component: () => (
    <Suspense fallback={<p className="state-msg" role="status">Loading…</p>}>
      <div>Notes Browser: {import.meta.env.DEV && 'TODO: Notes browser component'}</div>
    </Suspense>
  ),
});