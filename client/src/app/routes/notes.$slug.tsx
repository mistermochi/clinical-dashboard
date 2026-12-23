import { createRoute } from '@tanstack/react-router';
import { Route as notesRoute } from './notes';
import { Suspense } from 'react';

export const Route = createRoute({
  getParentRoute: () => notesRoute,
  path: '$slug',
  component: () => (
    <Suspense fallback={<p className="state-msg" role="status">Loading…</p>}>
      <div>Note Page: {import.meta.env.DEV && 'TODO: Note page component'}</div>
    </Suspense>
  ),
});