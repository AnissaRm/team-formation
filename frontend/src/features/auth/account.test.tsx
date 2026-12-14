import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { i18n } from '../../i18n';
import { server } from '../../mocks/server';
import { renderApp } from '../../test/utils';
import { renderAuth } from './renderAuth';

const ME = '*/api/v1/auth/me';
const FORGOT = '*/api/v1/auth/forgot-password';
const sendLink = () => screen.findByRole('button', { name: 'Send reset link' });

describe('Account (REQ-5, REQ-6, USE-1)', () => {
  it.each([
    ['student', 'Demo Student', 'student@std.medipol.edu.tr'],
    ['instructor', 'Demo Instructor', 'instructor@medipol.edu.tr'],
  ] as const)('REQ-6: shows the details of a %s, read-only', async (role, name, email) => {
    renderApp('/account', { role });
    expect(await screen.findByRole('heading', { name: 'Account', level: 1 })).toBeInTheDocument();
    const fullName = screen.getByLabelText('Full name');
    expect(fullName).toHaveValue(name);
    expect(fullName).toHaveAttribute('readonly');
    const address = screen.getByLabelText('University email');
    expect(address).toHaveValue(email);
    expect(address).toHaveAttribute('readonly');
    expect(address).toHaveAccessibleDescription("Your email sets your role and can't be changed.");
    expect(screen.queryByRole('button', { name: /^Save/ })).not.toBeInTheDocument();
  });

  it('shows the email when the account has no name', async () => {
    server.use(
      http.get(ME, () =>
        HttpResponse.json({
          id: '11111111-1111-4111-8111-111111111111',
          email: 'ada@std.medipol.edu.tr',
          fullName: null,
          role: 'student',
          language: 'en',
        }),
      ),
    );
    renderAuth('/account');
    expect(await screen.findByLabelText('Full name')).toHaveValue('ada@std.medipol.edu.tr');
  });

  it('USE-1: the language field saves with PATCH /auth/me and switches the app', async () => {
    const sent: unknown[] = [];
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'PATCH')
        void request
          .clone()
          .json()
          .then((body) => sent.push(body));
    });
    renderApp('/account', { role: 'student' });
    await userEvent.click(await screen.findByRole('combobox', { name: 'Language' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Türkçe' }));
    expect(await screen.findByRole('heading', { name: 'Hesap', level: 1 })).toBeInTheDocument();
    await waitFor(() => expect(sent).toEqual([{ language: 'tr' }]));
    expect(i18n.language).toBe('tr');
    // The switch in the top bar follows: one language, two controls.
    expect(screen.getByRole('radio', { name: 'TR' })).toBeChecked();
    server.events.removeAllListeners();
  });

  it('REQ-5: sends the reset link to my own address and confirms it in place of the button', async () => {
    let body: unknown;
    server.use(
      http.post(FORGOT, async ({ request }) => {
        body = await request.json();
        return new HttpResponse(null, { status: 202 });
      }),
    );
    renderApp('/account', { role: 'student' });
    await userEvent.click(await sendLink());
    const message = await screen.findByText(
      'If an account uses student@std.medipol.edu.tr, we sent a link to choose a new password. It works for 1 hour.',
    );
    expect(message).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Send reset link' })).not.toBeInTheDocument();
    expect(body).toEqual({ email: 'student@std.medipol.edu.tr' });
  });

  it('REL-2: the button is disabled while the link is being sent', async () => {
    server.use(http.post(FORGOT, () => delay('infinite')));
    renderApp('/account', { role: 'student' });
    const button = await sendLink();
    await userEvent.click(button);
    await waitFor(() => expect(button).toBeDisabled());
  });

  it.each([
    ['RATE_LIMITED', 429, { retryAfterSeconds: 45 }, 'Too many attempts. Try again in 45 seconds.'],
    ['INTERNAL_ERROR', 500, {}, 'Something went wrong on our side. Try again in a moment.'],
  ])('%s shows as an alert', async (code, status, details, text) => {
    server.use(
      http.post(FORGOT, () => HttpResponse.json({ error: { code, details } }, { status })),
    );
    renderApp('/account', { role: 'student' });
    await userEvent.click(await sendLink());
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    expect(await sendLink()).toBeEnabled(); // the link was not sent: try again
  });

  it('logs out and returns to Log in', async () => {
    const { router } = renderApp('/account', { role: 'instructor' });
    await userEvent.click(await screen.findByRole('button', { name: 'Log out' }));
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
  });

  it('asks a logged-out person to log in', async () => {
    const { router } = renderApp('/account');
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
  });

  it('USE-5: loading while GET /auth/me runs', async () => {
    server.use(http.get(ME, () => delay('infinite')));
    renderApp('/account', { role: 'student' });
    expect(await screen.findByRole('status')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Account' })).not.toBeInTheDocument();
  });

  it('USE-5: an error with Try again when GET /auth/me fails, then the page', async () => {
    server.use(
      http.get(ME, () => HttpResponse.json({ error: { code: 'INTERNAL_ERROR' } }, { status: 500 })),
    );
    renderApp('/account', { role: 'student' });
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong on our side.');
    server.resetHandlers();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Account', level: 1 })).toBeInTheDocument();
  });
});
