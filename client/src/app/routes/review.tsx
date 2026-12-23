import { createRoute } from '@tanstack/react-router';
import { Route as rootRoute } from './__root';
import { ReviewHome } from '@/app/lazy-screens';
import { Suspense } from 'react';

export const Route = createRoute({
  getParentRoute: () => rootRoute,
  path: '/review',
  component: () => (
    <Suspense fallback={<p className="state-msg" role="status">Loading…</p>}>
      <ReviewHome />
    </Suspense>
  ),
});