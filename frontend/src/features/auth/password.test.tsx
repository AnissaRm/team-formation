import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { setLanguage } from '../../i18n';
import { server } from '../../mocks/server';
import { renderAuth } from './renderAuth';

const FORGOT = '*/api/v1/auth/forgot-password';
const RESET = '*/api/v1/auth/reset-password';

async function requestLink(email: string) {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('University email'), email);
  await user.click(screen.getByRole('button', { name: 'Send reset link' }));
}

async function saveNewPassword(password: string) {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('New password'), password);
  await user.click(screen.getByRole('button', { name: 'Save and log in' }));
}

describe('Forgot password (REQ-5)', () => {
  it('shows Back to log in, the 1-hour text and the email field', () => {
    renderAuth('/forgot-password');
    expect(screen.getByRole('link', { name: 'Back to log in' })).toHaveAttribute('href', '/login');
    expect(screen.getByRole('heading', { name: 'Reset your password' })).toBeInTheDocument();
    expect(
      screen.getByText("We'll send a link to choose a new password. It works for 1 hour."),
    ).toBeInTheDocument();
  });

  it.each([
    ['a known address', 'student@std.medipol.edu.tr'],
    ['an unknown address', 'nobody@std.medipol.edu.tr'],
  ])('10c: after sending, %s gets the same confirmation', async (_label, email) => {
    renderAuth('/forgot-password');
    await requestLink(email);
    expect(await screen.findByRole('heading', { name: 'Check your inbox' })).toBeInTheDocument();
    expect(
      screen.getByText(
        `If an account uses ${email}, we sent a link to choose a new password. It works for 1 hour.`,
      ),
    ).toBeInTheDocument();
  });

  it('429: RATE_LIMITED tells how long to wait', async () => {
    server.use(
      http.post(FORGOT, () =>
        HttpResponse.json(
          { error: { code: 'RATE_LIMITED', details: { retryAfterSeconds: 45 } } },
          { status: 429 },
        ),
      ),
    );
    renderAuth('/forgot-password');
    await requestLink('ada@std.medipol.edu.tr');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Too many attempts. Try again in 45 seconds.',
    );
  });

  it('no response: says the link could not be sent', async () => {
    server.use(http.post(FORGOT, () => HttpResponse.error()));
    renderAuth('/forgot-password');
    await requestLink('ada@std.medipol.edu.tr');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "We couldn't send the link. Try again.",
    );
  });

  it('REL-2: the button is disabled while the request runs', async () => {
    server.use(
      http.post(FORGOT, async () => {
        await delay('infinite');
        return new HttpResponse(null, { status: 202 });
      }),
    );
    renderAuth('/forgot-password');
    await requestLink('ada@std.medipol.edu.tr');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Send reset link/ })).toBeDisabled(),
    );
  });
});

describe('Reset password (REQ-5)', () => {
  it('shows the new-password form with the 8-character hint (D7) and no email line', () => {
    renderAuth('/reset-password?token=valid');
    expect(screen.getByRole('heading', { name: 'Choose a new password' })).toBeInTheDocument();
    expect(screen.getByText('Use at least 8 characters.')).toBeInTheDocument();
    expect(screen.queryByText(/^For /)).not.toBeInTheDocument();
  });

  it('success: the new password is saved and Log in comes next', async () => {
    const { router } = renderAuth('/reset-password?token=valid');
    await saveNewPassword('a-new-password');
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    // REQ-5, USE-4: Log in says that the save worked. The route changes just before it renders.
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Password changed. Log in with your new password.',
    );
  });

  it('REQ-5: the saved message shows once: gone after a reload or Back (review on #112)', async () => {
    const { router, unmount } = renderAuth('/reset-password?token=valid');
    await saveNewPassword('a-new-password');
    const message = 'Password changed. Log in with your new password.';
    expect(await screen.findByText(message)).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.state).toBeNull());
    expect(screen.getByText(message)).toBeInTheDocument(); // still there to read

    // Away and back: the history entry no longer carries it.
    await userEvent.click(screen.getByRole('link', { name: 'Create an account' }));
    await screen.findByRole('heading', { name: 'Create your account' });
    await act(() => router.navigate(-1));
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(screen.queryByText(message)).not.toBeInTheDocument();

    // A reload: a new page from the same history entry.
    const entry = router.state.location;
    unmount();
    renderAuth(entry);
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(screen.queryByText(message)).not.toBeInTheDocument();
  });

  it('REQ-5, USE-1: the saved message is in Turkish when TR is chosen', async () => {
    await setLanguage('tr');
    renderAuth('/reset-password?token=valid');
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Yeni şifre'), 'a-new-password');
    await user.click(screen.getByRole('button', { name: 'Kaydet ve giriş yap' }));
    expect(
      await screen.findByText('Şifreniz değiştirildi. Yeni şifrenizle giriş yapın.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Şifreyi göster' })).toBeInTheDocument();
  });

  it('TOO_SHORT: the field error is shown under New password', async () => {
    renderAuth('/reset-password?token=valid');
    await saveNewPassword('short');
    expect(await screen.findByText('This value is too short.')).toBeInTheDocument();
    expect(screen.getByLabelText('New password')).toHaveAccessibleDescription(
      /This value is too short\./,
    );
  });

  it('10c: an expired token says links work for 1 hour and offers to request a new one', async () => {
    const { router } = renderAuth('/reset-password?token=expired');
    await saveNewPassword('a-new-password');
    expect(
      await screen.findByRole('heading', { name: 'This reset link has expired.' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Reset links work for 1 hour.')).toBeInTheDocument();
    // A link, not a button (Safa, #84).
    const requestNew = screen.getByRole('link', { name: 'Request a new link' });
    expect(requestNew).toHaveAttribute('href', '/forgot-password');
    await userEvent.click(requestNew);
    expect(router.state.location.pathname).toBe('/forgot-password');
  });

  it('10c: the expired page is in Turkish when TR is chosen', async () => {
    await setLanguage('tr');
    const { router } = renderAuth('/reset-password');
    expect(
      screen.getByRole('heading', { name: 'Bu sıfırlama bağlantısının süresi dolmuş.' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Sıfırlama bağlantıları 1 saat geçerlidir.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: 'Yeni bağlantı iste' }));
    expect(router.state.location.pathname).toBe('/forgot-password');
  });

  it('10c: a link without a token is expired, without calling the server', () => {
    let called = false;
    server.use(
      http.post(RESET, () => {
        called = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderAuth('/reset-password');
    expect(
      screen.getByRole('heading', { name: 'This reset link has expired.' }),
    ).toBeInTheDocument();
    expect(called).toBe(false);
  });

  it('USE-1: the page is in Turkish when TR is chosen', async () => {
    await setLanguage('tr');
    renderAuth('/reset-password?token=valid');
    expect(screen.getByRole('heading', { name: 'Yeni bir şifre belirleyin' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Kaydet ve giriş yap' })).toBeInTheDocument();
  });
});
