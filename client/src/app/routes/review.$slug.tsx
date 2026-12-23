import { createRoute } from '@tanstack/react-router';
import { Route as reviewRoute } from './review';
import { Suspense } from 'react';
// Note page will be loaded from features/note/note-page

export const Route = createRoute({
  getParentRoute: () => reviewRoute,
  path: '$slug',
  component: () => (
    <Suspense fallback={<p className="state-msg" role="status">Loading…</p>}>
      <div>Review Note: {import.meta.env.DEV && 'TODO: Note page component'}</div>
    </Suspense>
  ),
});