import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { setLanguage } from '../../i18n';
import { server } from '../../mocks/server';
import { renderAuth } from './renderAuth';

describe('Verify (Register / Log In, REQ-3)', () => {
  it('8–9: a valid link activates the account and leads to Log in', async () => {
    const { router } = renderAuth('/verify?token=valid');
    // USE-3: the result takes the focus, so it is announced after "Checking your link…".
    expect(await screen.findByRole('heading', { name: 'Your email is verified' })).toHaveFocus();
    expect(screen.getByText('Welcome to Ekip. Your account is active.')).toBeInTheDocument();
    // A link, not a button (Safa, #84).
    const toLogin = screen.getByRole('link', { name: 'Log in to continue' });
    expect(toLogin).toHaveAttribute('href', '/login');
    await userEvent.click(toLogin);
    expect(router.state.location.pathname).toBe('/login');
  });

  it('6a/7a: TOKEN_INVALID_OR_EXPIRED offers to send a new link', async () => {
    renderAuth('/verify?token=expired');
    expect(
      await screen.findByRole('heading', { name: "This link has expired or isn't valid." }),
    ).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('University email'), 'ada@std.medipol.edu.tr');
    await userEvent.click(screen.getByRole('button', { name: 'Send a new link' }));
    expect(await screen.findByText('We sent a new link. Check your inbox.')).toBeInTheDocument();
  });

  it('6a/7a: the expired page says how long links work and leads back to Log in', async () => {
    const { router } = renderAuth('/verify?token=expired');
    await screen.findByRole('heading', { name: "This link has expired or isn't valid." });
    expect(
      screen.getByText('Verification links work for 24 hours. Enter your email to get a new one.'),
    ).toBeInTheDocument();
    const back = screen.getByRole('link', { name: 'Back to log in' });
    expect(back).toHaveAttribute('href', '/login');
    await userEvent.click(back);
    expect(router.state.location.pathname).toBe('/login');
  });

  it('6a/7a: the expired page is in Turkish when TR is chosen', async () => {
    await setLanguage('tr');
    const { router } = renderAuth('/verify');
    expect(
      screen.getByText(
        'Doğrulama bağlantıları 24 saat geçerlidir. Yeni bir bağlantı almak için e-postanızı girin.',
      ),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: 'Girişe dön' }));
    expect(router.state.location.pathname).toBe('/login');
  });

  it('6a/7a: a link without a token is treated as not valid, without calling the server', () => {
    renderAuth('/verify');
    expect(
      screen.getByRole('heading', { name: "This link has expired or isn't valid." }),
    ).toBeInTheDocument();
  });

  it('429: RATE_LIMITED on "Send a new link" is shown', async () => {
    server.use(
      http.post('*/api/v1/auth/resend-verification', () =>
        HttpResponse.json({ error: { code: 'RATE_LIMITED' } }, { status: 429 }),
      ),
    );
    renderAuth('/verify?token=expired');
    await screen.findByRole('heading', { name: "This link has expired or isn't valid." });
    await userEvent.type(screen.getByLabelText('University email'), 'ada@std.medipol.edu.tr');
    await userEvent.click(screen.getByRole('button', { name: 'Send a new link' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Too many attempts. Try again later.',
    );
  });

  it('no response: says the link could not be checked and can try again', async () => {
    server.use(http.post('*/api/v1/auth/verify', () => HttpResponse.error()));
    renderAuth('/verify?token=valid');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "We couldn't check your link. Try again.",
    );
    server.resetHandlers();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByRole('heading', { name: 'Your email is verified' }),
    ).toBeInTheDocument();
  });

  it('USE-1: the page is in Turkish when TR is chosen', async () => {
    await setLanguage('tr');
    renderAuth('/verify?token=valid');
    expect(
      await screen.findByRole('heading', { name: 'E-postanız doğrulandı' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Proje takımını bul.')).toBeInTheDocument();
  });
});
