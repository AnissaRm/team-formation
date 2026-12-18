import { Anchor } from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate, type Location } from 'react-router';
import {
  client,
  errorMessage,
  fieldErrorMessages,
  hasErrorCode,
  unwrap,
  type Schemas,
} from '../../api';
import { fetchMe, meQueryKey } from '../../app/session';
import { Button, PasswordField, TextField } from '../../components';
import { AuthMessage } from './AuthLayout';
import { authErrorText } from './authErrors';
import { ResendFeedback } from './resend';
import { useResendVerification } from './useResendVerification';

type LoginRequest = Schemas['LoginRequest'];

/**
 * Where to go after logging in (REQ-6): back to the page RequireAuth stopped (`state.from`) when it
 * belongs to this role's area, otherwise the role's home. A student is never sent to /instructor/...
 */
function targetAfterLogin(role: Schemas['Role'], from: Partial<Location> | undefined): string {
  const home = role === 'instructor' ? '/instructor' : '/student';
  const path = from?.pathname ?? '';
  return path === home || path.startsWith(`${home}/`) ? `${path}${from?.search ?? ''}` : home;
}

/** Log in (Figma frame 03; REQ-1, REQ-6). Register / Log In flow, step 10. */
export function LoginPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const state = location.state as { from?: Partial<Location>; passwordReset?: boolean } | null;
  const from = state?.from;
  // REQ-5: say it once. The message stays on this page, but its flag leaves the history entry, so
  // a reload or Back doesn't show it again (review on #112).
  const [passwordReset] = useState(state?.passwordReset === true);
  useEffect(() => {
    if (!state?.passwordReset) return;
    void navigate(location, { replace: true, state: from ? { from } : null });
  }, [state, from, location, navigate]);
  const queryClient = useQueryClient();
  const [form, setForm] = useState<LoginRequest>({ email: '', password: '' });
  const resend = useResendVerification();

  const login = useMutation({
    mutationFn: async (body: LoginRequest) => {
      await unwrap(client.POST('/auth/login', { body }));
      // The session cookie is set; GET /auth/me tells who is logged in (REQ-6).
      const me = await queryClient.fetchQuery({
        queryKey: meQueryKey,
        queryFn: fetchMe,
        staleTime: 0,
      });
      if (!me) throw new Error('No session after login');
      return me;
    },
    meta: { silent: true }, // this page shows its own message
    // replace: Back does not return to the login form.
    onSuccess: (me) => void navigate(targetAfterLogin(me.role, from), { replace: true }),
  });

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    resend.reset();
    login.mutate(form);
  };

  const fields = fieldErrorMessages(login.error);
  const notVerified = hasErrorCode(login.error, 'ACCOUNT_NOT_VERIFIED');
  const showBanner =
    login.isError && !notVerified && !hasErrorCode(login.error, 'VALIDATION_ERROR');

  const set = (key: keyof LoginRequest) => (event: { currentTarget: { value: string } }) =>
    setForm({ ...form, [key]: event.currentTarget.value });

  return (
    <>
      <h1>{t('auth.login.title')}</h1>
      {/* REQ-5: after Reset password, until the first log-in attempt. */}
      {passwordReset && login.isIdle && (
        <AuthMessage tone="positive">
          <p>{t('auth.login.passwordReset')}</p>
        </AuthMessage>
      )}
      {notVerified && (
        <AuthMessage tone="negative">
          <p>{errorMessage(login.error)}</p>
          <div className="ek-auth-links">
            <Button
              kind="secondary"
              loading={resend.isPending}
              onClick={() => resend.mutate(form.email)}
            >
              {t('auth.resend.submit')}
            </Button>
          </div>
        </AuthMessage>
      )}
      <ResendFeedback resend={resend} />
      {showBanner && (
        <AuthMessage tone="negative">
          <p>
            {authErrorText(
              login.error,
              // 10a: one message for both fields, no hint which one was wrong.
              { INVALID_CREDENTIALS: t('auth.login.errors.invalidCredentials') },
              t('auth.login.errors.failed'),
            )}
          </p>
        </AuthMessage>
      )}
      <form onSubmit={onSubmit} noValidate>
        <TextField
          label={t('auth.fields.email')}
          type="email"
          autoComplete="email"
          value={form.email}
          onChange={set('email')}
          error={fields.email}
        />
        <PasswordField
          label={t('auth.fields.password')}
          autoComplete="current-password"
          value={form.password}
          onChange={set('password')}
          error={fields.password}
        />
        <Anchor component={Link} to="/forgot-password" size="sm">
          {t('auth.login.forgotPassword')}
        </Anchor>
        <Button type="submit" loading={login.isPending}>
          {t('auth.login.submit')}
        </Button>
      </form>
      <p className="ek-auth-muted">
        {t('auth.login.newHere')}{' '}
        <Anchor component={Link} to="/register">
          {t('auth.login.createAccount')}
        </Anchor>
      </p>
    </>
  );
}
