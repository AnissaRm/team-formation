import type { RouteObject } from 'react-router';
import {
  AccountPage,
  AuthLayout,
  ForgotPasswordPage,
  LoginPage,
  RegisterPage,
  ResetPasswordPage,
  VerifyPage,
} from '../features/auth';
import {
  FindTeammatesPage,
  HomePage,
  MyTeamPage,
  ProfilePage,
  ProjectsPage,
  RequirementsPage,
} from '../features/student';
import { AppLayout } from './AppLayout';
import { SamplePage } from './dev/SamplePage';
import { NotFoundPage } from './pages/NotFoundPage';
import { PlaceholderPage } from './pages/PlaceholderPage';
import { RouteError } from './pages/RouteError';
import { PublicLayout } from './PublicLayout';
import { RequireAuth } from './RequireAuth';
import { RequireRole } from './RequireRole';
import { RoleRedirect } from './RoleRedirect';
import { CreateProjectPage, DashboardPage, InstructorProjectsPage } from '../features/instructor';
import { EditProjectPage } from '../features/instructor/EditProjectPage';
import { ProjectPage } from '../features/instructor/ProjectPage';
import { StudentProfilePage, StudentsPage } from '../features/instructor/StudentsPage';
import { ComparePage } from '../features/instructor/ComparePage';
import { ModifyTeamsPage } from '../features/instructor/ModifyTeamsPage';
import { PublishPage } from '../features/instructor/PublishPage';
import { TeamsPage } from '../features/instructor/TeamsPage';
import { TeamDetailsPage } from '../features/instructor/TeamDetailsPage';
import { InboxPage } from '../features/notifications/InboxPage';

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
                  { path: 'profile', element: <ProfilePage /> },
                  { path: 'inbox', element: <InboxPage /> },
                  { path: 'projects', element: <ProjectsPage /> },
                  { path: 'projects/:id/requirements', element: <RequirementsPage /> },
                  { path: 'projects/:id/teammates', element: <FindTeammatesPage /> },
                  { path: 'projects/:id/team', element: <MyTeamPage /> },
                ],
              },
              {
                path: 'instructor',
                element: <RequireRole role="instructor" />,
                children: [
                  { index: true, element: <DashboardPage /> },
                  { path: 'projects', element: <InstructorProjectsPage /> },
                  { path: 'projects/new', element: <CreateProjectPage /> },
                  { path: 'projects/:id/edit', element: <EditProjectPage /> },
                  { path: 'projects/:id', element: <ProjectPage /> },
                  { path: 'projects/:id/students', element: <StudentsPage /> },
                  { path: 'projects/:id/students/:entryId', element: <StudentProfilePage /> },
                  { path: 'projects/:id/teams', element: <TeamsPage /> },
                  { path: 'projects/:id/teams/publish', element: <PublishPage /> },
                  { path: 'projects/:id/teams/compare', element: <ComparePage /> },
                  { path: 'projects/:id/teams/modify', element: <ModifyTeamsPage /> },
                  { path: 'projects/:id/teams/:teamId', element: <TeamDetailsPage /> },
                ],
              },
              // Any signed-in person, student or instructor.
              { path: 'account', element: <AccountPage /> },
              ...devRoutes,
              { path: '*', element: <NotFoundPage /> },
            ],
          },
        ],
      },
    ],
  },
];
