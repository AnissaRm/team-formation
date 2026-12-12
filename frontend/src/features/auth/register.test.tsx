import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from '../../mocks/server';
import { renderAuth } from './renderAuth';

const REGISTER = '*/api/v1/auth/register';

async function fillAndSubmit({
  name = 'Ada Yilmaz',
  email = 'ada@std.medipol.edu.tr',
  password = 'longenough',
} = {}) {
  const user = userEvent.setup();
  if (name) await user.type(screen.getByLabelText('Full name'), name);
  if (email) await user.type(screen.getByLabelText('University email'), email);
  if (password) await user.type(screen.getByLabelText('Password'), password);
  await user.click(screen.getByRole('button', { name: 'Create account' }));
  return user;
}

describe('Register (Register / Log In, REQ-1, 2, 4, USE-1)', () => {
  it('shows the layout, the form and the 8-character hint (D7)', () => {
    renderAuth('/register');
    expect(screen.getByText('Find your project team.')).toBeInTheDocument();
    expect(screen.getByText('Istanbul Medipol University')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Create your account' })).toBeInTheDocument();
    expect(screen.getByText('Use at least 8 characters.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login');
  });

  it('4a: shows each field error under its input; nothing is created', async () => {
    renderAuth('/register');
    await fillAndSubmit({ name: '', email: '', password: 'short' });
    expect(await screen.findAllByText('This field is required.')).toHaveLength(2);
    expect(screen.getByText('This value is too short.')).toBeInTheDocument();
    expect(screen.queryByText('Check your inbox')).not.toBeInTheDocument();
    // USE-3: each one is announced.
    expect(screen.getAllByRole('alert')).toHaveLength(3);
  });

  it('5a: EMAIL_DOMAIN_NOT_ALLOWED names the Medipol addresses under the email field', async () => {
    server.use(
      http.post(REGISTER, () =>
        HttpResponse.json(
          { error: { code: 'EMAIL_DOMAIN_NOT_ALLOWED', fields: { email: 'INVALID_EMAIL' } } },
          { status: 422 },
        ),
      ),
    );
    renderAuth('/register');
    await fillAndSubmit({ email: 'ada@gmail.com' });
    expect(
      await screen.findByText(
        'Use your Medipol University email (@std.medipol.edu.tr or @medipol.edu.tr).',
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('University email')).toHaveAttribute('aria-invalid', 'true');
  });

  it('5b: EMAIL_ALREADY_REGISTERED offers Log in and Forgot password', async () => {
    renderAuth('/register');
    await fillAndSubmit({ email: 'student@std.medipol.edu.tr' });
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('An account with this email already exists.');
    expect(screen.getAllByRole('link', { name: 'Log in' })[0]).toHaveAttribute('href', '/login');
    expect(screen.getByRole('link', { name: 'Forgot password' })).toHaveAttribute(
      'href',
      '/forgot-password',
    );
  });

  it('6: success shows "Check your inbox" and can send a new link (REQ-3)', async () => {
    renderAuth('/register');
    const user = await fillAndSubmit();
    // USE-3: the result takes the focus; the button that had it is gone.
    expect(await screen.findByRole('heading', { name: 'Check your inbox' })).toHaveFocus();
    expect(
      screen.getByText('We sent a verification link to ada@std.medipol.edu.tr.'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Send a new link' }));
    expect(await screen.findByText('We sent a new link. Check your inbox.')).toBeInTheDocument();
  });

  it('6b: INTERNAL_ERROR says the registration could not be confirmed', async () => {
    server.use(
      http.post(REGISTER, () =>
        HttpResponse.json({ error: { code: 'INTERNAL_ERROR' } }, { status: 500 }),
      ),
    );
    renderAuth('/register');
    await fillAndSubmit();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "We couldn't confirm your registration. Try again.",
    );
  });

  it('6b: no response at all gives the same message', async () => {
    server.use(http.post(REGISTER, () => HttpResponse.error()));
    renderAuth('/register');
    await fillAndSubmit();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "We couldn't confirm your registration. Try again.",
    );
  });

  it('429: RATE_LIMITED tells how long to wait', async () => {
    server.use(
      http.post(REGISTER, () =>
        HttpResponse.json(
          { error: { code: 'RATE_LIMITED', details: { retryAfterSeconds: 30 } } },
          { status: 429 },
        ),
      ),
    );
    renderAuth('/register');
    await fillAndSubmit();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Too many attempts. Try again in 30 seconds.',
    );
  });

  it('REL-2: the button is disabled while the request runs', async () => {
    server.use(
      http.post(REGISTER, async () => {
        await delay('infinite');
        return HttpResponse.json({});
      }),
    );
    renderAuth('/register');
    await fillAndSubmit();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Create account/ })).toBeDisabled(),
    );
  });
});
