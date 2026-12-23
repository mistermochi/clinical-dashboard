import { createRoute } from '@tanstack/react-router';
import { Route as inboxRoute } from './inbox';
import { InboxDetailPage } from '@/app/lazy-screens';
import { Suspense } from 'react';

export const Route = createRoute({
  getParentRoute: () => inboxRoute,
  path: '$slug',
  component: () => (
    <Suspense fallback={<p className="state-msg" role="status">Loading…</p>}>
      <InboxDetailPage />
    </Suspense>
  ),
});