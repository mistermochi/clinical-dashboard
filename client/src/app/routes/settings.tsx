import { createRoute } from '@tanstack/react-router';
import { Route as rootRoute } from './__root';
import { GithubPanel } from '@/app/lazy-screens';
import { Suspense } from 'react';

export const Route = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings',
  component: () => (
    <Suspense fallback={<p className="state-msg" role="status">Loading…</p>}>
      <GithubPanel />
    </Suspense>
  ),
});