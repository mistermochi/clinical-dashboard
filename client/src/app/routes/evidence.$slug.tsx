import { createRoute } from '@tanstack/react-router';
import { Route as evidenceRoute } from './evidence';
import { Suspense } from 'react';

export const Route = createRoute({
  getParentRoute: () => evidenceRoute,
  path: '$slug',
  component: () => (
    <Suspense fallback={<p className="state-msg" role="status">Loading…</p>}>
      <div>Evidence Note: {import.meta.env.DEV && 'TODO: Note page component'}</div>
    </Suspense>
  ),
});