import { createRouter, RouterProvider } from '@tanstack/react-router';
import { rootRoute } from './routes/__root';
import { Route as indexRoute } from './routes/index';
import { Route as reviewRoute } from './routes/review';
import { Route as reviewSlugRoute } from './routes/review.$slug';
import { Route as notesRoute } from './routes/notes';
import { Route as notesSlugRoute } from './routes/notes.$slug';
import { Route as evidenceRoute } from './routes/evidence';
import { Route as evidenceSlugRoute } from './routes/evidence.$slug';
import { Route as inboxRoute } from './routes/inbox';
import { Route as inboxSlugRoute } from './routes/inbox.$slug';
import { Route as settingsRoute } from './routes/settings';

const router = createRouter({
  routeTree: rootRoute.addChildren([
    indexRoute,
    reviewRoute.addChildren([reviewSlugRoute]),
    notesRoute.addChildren([notesSlugRoute]),
    evidenceRoute.addChildren([evidenceSlugRoute]),
    inboxRoute.addChildren([inboxSlugRoute]),
    settingsRoute,
  ]),
  defaultPreload: 'intent',
  defaultPendingMs: 1000,
  defaultStaleTime: 1000 * 60 * 5, // 5 minutes
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

export { router, RouterProvider };