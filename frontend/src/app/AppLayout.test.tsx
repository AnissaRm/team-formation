import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from '../mocks/server';
import { renderApp } from '../test/utils';

const url = (path: string) => `*/api/v1${path}`;

describe('AppLayout', () => {
  it('shows the navigation of a student', async () => {
    renderApp('/student', { role: 'student' });
    await screen.findByRole('heading', { name: 'Your projects' });
    const nav = screen.getAllByRole('navigation', { name: 'Main navigation' })[0];
    expect(within(nav).getByRole('link', { name: 'My projects' })).toHaveAttribute(
      'href',
      '/student',
    );
    expect(within(nav).getByRole('link', { name: 'My profile' })).toHaveAttribute(
      'href',
      '/student/profile',
    );
    expect(within(nav).queryByRole('link', { name: 'Dashboard' })).not.toBeInTheDocument();
  });

  it('shows the navigation of an instructor', async () => {
    renderApp('/instructor', { role: 'instructor' });
    await screen.findByRole('heading', { name: 'Instructor dashboard' });
    const nav = screen.getAllByRole('navigation', { name: 'Main navigation' })[0];
    expect(within(nav).getByRole('link', { name: 'Dashboard' })).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'New project' })).toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: 'My profile' })).not.toBeInTheDocument();
  });

  it('switches the language, saves it with PATCH /auth/me and keeps it', async () => {
    let saved: unknown = null;
    server.use(
      http.patch(url('/auth/me'), async ({ request }) => {
        saved = await request.json();
        expect(request.headers.get('X-Requested-With')).toBe('fetch');
        return HttpResponse.json({
          id: '11111111-1111-4111-8111-111111111111',
          email: 'student@std.medipol.edu.tr',
          fullName: 'Demo Student',
          role: 'student',
          language: 'tr',
        });
      }),
    );
    renderApp('/student', { role: 'student' });
    await screen.findByRole('heading', { name: 'Your projects' });

    await userEvent.click(screen.getByRole('radio', { name: 'TR' }));

    expect(await screen.findByRole('heading', { name: 'Projeleriniz' })).toBeInTheDocument();
    await waitFor(() => expect(saved).toEqual({ language: 'tr' }));
    expect(window.localStorage.getItem('tf.language')).toBe('tr');
    expect(document.documentElement.lang).toBe('tr');
  });

  it('uses the language saved on the account after login', async () => {
    server.use(
      http.get(url('/auth/me'), () =>
        HttpResponse.json({
          id: '11111111-1111-4111-8111-111111111111',
          email: 'student@std.medipol.edu.tr',
          fullName: 'Demo Student',
          role: 'student',
          language: 'tr',
        }),
      ),
    );
    renderApp('/student', { role: 'student' });
    expect(await screen.findByRole('heading', { name: 'Projeleriniz' })).toBeInTheDocument();
  });

  it('switches the language before login without calling the server', async () => {
    renderApp('/login', { role: 'none' });
    await screen.findByRole('heading', { name: 'Welcome back' });
    await userEvent.click(screen.getByRole('radio', { name: 'TR' }));
    expect(await screen.findByRole('heading', { name: 'Tekrar hoş geldiniz' })).toBeInTheDocument();
  });

  it('shows the unread count and marks everything as read', async () => {
    renderApp('/student', { role: 'student' });
    const bell = await screen.findByRole('button', { name: '2 unread notifications' });
    await userEvent.click(bell);
    expect(await screen.findByText('You received a teammate request')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Mark all as read' }));
    expect(await screen.findByRole('button', { name: 'Notifications' })).toBeInTheDocument();
  });

  it('logs out, clears the session and returns to /login', async () => {
    const { router } = renderApp('/student', { role: 'student' });
    await screen.findByRole('heading', { name: 'Your projects' });
    await userEvent.click(screen.getByRole('button', { name: 'Account menu' }));
    expect(await screen.findByText('Signed in as Demo Student')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('menuitem', { name: 'Log out' }));
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
  });
});
