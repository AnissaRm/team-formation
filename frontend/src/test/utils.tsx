import { render } from '@testing-library/react';
import type { QueryClient } from '@tanstack/react-query';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { AppProviders } from '../app/providers';
import { createQueryClient } from '../app/queryClient';
import { routes } from '../app/router';
import { resetMockDb, type MockRole } from '../mocks/db';

interface RenderAppOptions {
  /** Who is logged in at the start. */
  role?: MockRole;
  queryClient?: QueryClient;
}

/** Renders the whole app (providers, guards, layout) at a URL, against the mock server. */
export function renderApp(path: string, { role = 'none', queryClient }: RenderAppOptions = {}) {
  resetMockDb(role);
  const client = queryClient ?? createQueryClient();
  client.setDefaultOptions({
    queries: { retry: false, staleTime: 0 },
  });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const view = render(
    <AppProviders queryClient={client}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return { ...view, router, queryClient: client };
}
