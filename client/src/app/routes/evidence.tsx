import { createRoute } from '@tanstack/react-router';
import { Route as rootRoute } from './__root';
import { EvidenceHome } from '@/app/lazy-screens';
import { Suspense } from 'react';

export const Route = createRoute({
  getParentRoute: () => rootRoute,
  path: '/evidence',
  component: () => (
    <Suspense fallback={<p className="state-msg" role="status">Loading…</p>}>
      <EvidenceHome />
    </Suspense>
  ),
});