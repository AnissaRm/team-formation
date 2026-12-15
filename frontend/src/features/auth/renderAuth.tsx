import { render } from '@testing-library/react';
import { createMemoryRouter, type InitialEntry } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { AppProviders } from '../../app/providers';
import { createQueryClient } from '../../app/queryClient';
import { RequireAuth } from '../../app/RequireAuth';
import { resetMockDb } from '../../mocks/db';
import { AccountPage } from './AccountPage';
import { AuthLayout } from './AuthLayout';
import { ForgotPasswordPage } from './ForgotPasswordPage';
import { LoginPage } from './LoginPage';
import { RegisterPage } from './RegisterPage';
import { ResetPasswordPage } from './ResetPasswordPage';
import { VerifyPage } from './VerifyPage';

/**
 * Tests only: the sign-in pages inside AuthLayout at a URL (or a history entry with its state),
 * against the mock server.
 * (Until Safa's router uses these pages, renderApp still shows the placeholders.)
 */
export function renderAuth(entry: InitialEntry) {
  resetMockDb('none');
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({ queries: { retry: false }, mutations: { retry: false } });
  const router = createMemoryRouter(
    [
      {
        element: <AuthLayout />,
        children: [
          { path: 'register', element: <RegisterPage /> },
          { path: 'verify', element: <VerifyPage /> },
          { path: 'login', element: <LoginPage /> },
          { path: 'forgot-password', element: <ForgotPasswordPage /> },
          { path: 'reset-password', element: <ResetPasswordPage /> },
        ],
      },
      {
        // Signed-in stubs behind the real guard, so tests can check where login leads.
        element: <RequireAuth />,
        children: [
          { path: 'account', element: <AccountPage /> },
          { path: 'student', element: <p>student home</p> },
          { path: 'student/profile', element: <p>student profile</p> },
          { path: 'instructor', element: <p>instructor home</p> },
          { path: 'instructor/projects/new', element: <p>new project</p> },
        ],
      },
    ],
    { initialEntries: [entry] },
  );
  const view = render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return { ...view, router };
}
