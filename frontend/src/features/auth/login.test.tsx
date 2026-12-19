import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { setLanguage } from '../../i18n';
import { server } from '../../mocks/server';
import { renderAuth } from './renderAuth';

const LOGIN = '*/api/v1/auth/login';

async function logIn(email: string, password = 'longenough') {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('University email'), email);
  await user.type(screen.getByLabelText('Password'), password);
  await user.click(screen.getByRole('button', { name: 'Log in' }));
  return user;
}

describe('Log in (Register / Log In step 10, REQ-1, 6)', () => {
  it('shows the form with Forgot password and Create an account', () => {
    renderAuth('/login');
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Forgot password?' })).toHaveAttribute(
      'href',
      '/forgot-password',
    );
    expect(screen.getByText('New to Ekip?')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create an account' })).toHaveAttribute(
      'href',
      '/register',
    );
  });

  it('success: a student goes to /student after GET /auth/me (REQ-6)', async () => {
    const { router } = renderAuth('/login');
    await logIn('ada@std.medipol.edu.tr');
    expect(await screen.findByText('student home')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/student');
  });

  it('success: an instructor goes to /instructor', async () => {
    const { router } = renderAuth('/login');
    await logIn('hoca@medipol.edu.tr');
    expect(await screen.findByText('instructor home')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/instructor');
  });

  it('REQ-6: a deep link opened while logged out returns to that page after login', async () => {
    const { router } = renderAuth('/student/profile');
    // RequireAuth sends the visitor to /login and keeps the page in state.from.
    await screen.findByRole('heading', { name: 'Welcome back' });
    expect(router.state.location.pathname).toBe('/login');
    await logIn('ada@std.medipol.edu.tr');
    expect(await screen.findByText('student profile')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/student/profile');
  });

  it('REQ-6: without a requested page, login falls back to the role home', async () => {
    const { router } = renderAuth('/login');
    await logIn('ada@std.medipol.edu.tr');
    expect(await screen.findByText('student home')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/student');
  });

  it('REQ-6: a requested page of the other role is ignored; the student goes to their own home', async () => {
    const { router } = renderAuth('/instructor/projects/new');
    await screen.findByRole('heading', { name: 'Welcome back' });
    await logIn('ada@std.medipol.edu.tr');
    expect(await screen.findByText('student home')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/student');
  });

  it('REQ-6: Back after login does not return to the login form', async () => {
    const { router } = renderAuth('/student/profile');
    await screen.findByRole('heading', { name: 'Welcome back' });
    await logIn('ada@std.medipol.edu.tr');
    await screen.findByText('student profile');
    expect(router.state.historyAction).toBe('REPLACE');
  });

  it('10a: INVALID_CREDENTIALS gives one message and marks neither field', async () => {
    renderAuth('/login');
    await logIn('ada@std.medipol.edu.tr', 'wrong');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The email or password is incorrect.',
    );
    expect(screen.getByLabelText('University email')).not.toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Password')).not.toHaveAttribute('aria-invalid', 'true');
  });

  it('not verified: ACCOUNT_NOT_VERIFIED offers to send a new link (REQ-3)', async () => {
    renderAuth('/login');
    const user = await logIn('unverified@std.medipol.edu.tr');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your email is not verified yet. Open the link we sent you, or request a new one.',
    );
    await user.click(screen.getByRole('button', { name: 'Send a new link' }));
    expect(await screen.findByText('We sent a new link. Check your inbox.')).toBeInTheDocument();
  });

  it('10b: INTERNAL_ERROR says we could not log you in right now', async () => {
    server.use(
      http.post(LOGIN, () =>
        HttpResponse.json({ error: { code: 'INTERNAL_ERROR' } }, { status: 500 }),
      ),
    );
    renderAuth('/login');
    await logIn('ada@std.medipol.edu.tr');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "We couldn't log you in right now. Try again in a moment.",
    );
  });

  it('10b: no response at all gives the same message', async () => {
    server.use(http.post(LOGIN, () => HttpResponse.error()));
    renderAuth('/login');
    await logIn('ada@std.medipol.edu.tr');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "We couldn't log you in right now. Try again in a moment.",
    );
  });

  it('429: RATE_LIMITED tells how long to wait', async () => {
    server.use(
      http.post(LOGIN, () =>
        HttpResponse.json(
          { error: { code: 'RATE_LIMITED', details: { retryAfterSeconds: 60 } } },
          { status: 429 },
        ),
      ),
    );
    renderAuth('/login');
    await logIn('ada@std.medipol.edu.tr');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Too many attempts. Try again in 60 seconds.',
    );
  });

  it('REL-2: the button is disabled while the request runs', async () => {
    server.use(
      http.post(LOGIN, async () => {
        await delay('infinite');
        return HttpResponse.json({});
      }),
    );
    renderAuth('/login');
    await logIn('ada@std.medipol.edu.tr');
    await waitFor(() => expect(screen.getByRole('button', { name: /Log in/ })).toBeDisabled());
  });

  it('USE-1: the page is in Turkish when TR is chosen', async () => {
    await setLanguage('tr');
    renderAuth('/login');
    expect(screen.getByRole('heading', { name: 'Tekrar hoş geldiniz' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Hesap oluşturun' })).toBeInTheDocument();
  });
});
