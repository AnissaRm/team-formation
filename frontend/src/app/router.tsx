import type { RouteObject } from 'react-router';
import {
  AuthLayout,
  ForgotPasswordPage,
  LoginPage,
  RegisterPage,
  ResetPasswordPage,
  VerifyPage,
} from '../features/auth';
import { HomePage } from '../features/student';
import { AppLayout } from './AppLayout';
import { SamplePage } from './dev/SamplePage';
import { NotFoundPage } from './pages/NotFoundPage';
import { PlaceholderPage } from './pages/PlaceholderPage';
import { RouteError } from './pages/RouteError';
import { PublicLayout } from './PublicLayout';
import { RequireAuth } from './RequireAuth';
import { RequireRole } from './RequireRole';
import { RoleRedirect } from './RoleRedirect';

// The route table of the roadmap ("Routes" in the front-end tab). Every screen is a placeholder
// until its owner replaces the element with the real page from src/features/<feature>/.
// Owners: Lina = auth + student screens, Safa = instructor screens (and this file's structure).

const placeholder = (screen: string, owner: 'Lina' | 'Safa', reqs: string) => (
  <PlaceholderPage screen={screen} owner={owner} reqs={reqs} />
);

const devRoutes: RouteObject[] = import.meta.env.DEV
  ? [
      { path: 'dev/sample', element: <SamplePage /> },
      { path: 'dev/components', element: placeholder('componentGallery', 'Lina', '—') },
    ]
  : [];

export const routes: RouteObject[] = [
  {
    errorElement: <RouteError />,
    children: [
      {
        // Sign-in pages (Lina): full-width split screen, so they have their own layout.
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
        // Public: no login needed (only the 404 for now)
        element: <PublicLayout />,
        children: [{ path: '*', element: <NotFoundPage /> }],
      },
      {
        // Signed in
        element: <RequireAuth />,
        children: [
          { index: true, element: <RoleRedirect /> },
          {
            element: <AppLayout />,
            children: [
              {
                path: 'student',
                element: <RequireRole role="student" />,
                children: [
                  { index: true, element: <HomePage /> },
                  { path: 'profile', element: placeholder('studentProfile', 'Lina', 'REQ-8 – 13') },
                  {
                    path: 'projects/:id/teammates',
                    element: placeholder('findTeammates', 'Lina', 'REQ-14 – 26'),
                  },
                  {
                    path: 'projects/:id/team',
                    element: placeholder('myTeam', 'Lina', 'REQ-27 – 29'),
                  },
                ],
              },
              {
                path: 'instructor',
                element: <RequireRole role="instructor" />,
                children: [
                  {
                    index: true,
                    element: placeholder('instructorDashboard', 'Safa', 'REQ-30 – 37'),
                  },
                  {
                    path: 'projects/new',
                    element: placeholder('projectForm', 'Safa', 'REQ-30 – 37'),
                  },
                  {
                    path: 'projects/:id/edit',
                    element: placeholder('projectForm', 'Safa', 'REQ-36, 38 – 40'),
                  },
                  {
                    path: 'projects/:id',
                    element: placeholder('projectPage', 'Safa', 'REQ-31, 38, 39'),
                  },
                  {
                    path: 'projects/:id/teams',
                    element: placeholder('teams', 'Safa', 'REQ-41 – 50, 63 – 66'),
                  },
                  {
                    path: 'projects/:id/teams/compare',
                    element: placeholder('compare', 'Safa', 'REQ-51 – 54'),
                  },
                  {
                    path: 'projects/:id/teams/modify',
                    element: placeholder('modifyTeams', 'Safa', 'REQ-58 – 62'),
                  },
                  {
                    path: 'projects/:id/teams/:teamId',
                    element: placeholder('explanation', 'Safa', 'REQ-55 – 57'),
                  },
                ],
              },
              ...devRoutes,
              { path: '*', element: <NotFoundPage /> },
            ],
          },
        ],
      },
    ],
  },
];
