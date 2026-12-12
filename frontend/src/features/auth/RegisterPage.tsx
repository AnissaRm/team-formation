import { Anchor } from '@mantine/core';
import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { client, fieldErrorMessages, hasErrorCode, unwrap, type Schemas } from '../../api';
import { Button, PasswordField, TextField } from '../../components';
import { AuthMessage } from './AuthLayout';
import { authErrorText } from './authErrors';
import { FocusHeading } from './FocusHeading';
import { ResendFeedback } from './resend';
import { useResendVerification } from './useResendVerification';

type RegisterRequest = Schemas['RegisterRequest'];

/** Register (Figma frame 01; REQ-1, REQ-2, REQ-4, USE-1). Register / Log In flow, steps 1–6. */
export function RegisterPage() {
  const { t } = useTranslation();
  const [form, setForm] = useState<RegisterRequest>({ fullName: '', email: '', password: '' });

  const register = useMutation({
    mutationFn: (body: RegisterRequest) => unwrap(client.POST('/auth/register', { body })),
    meta: { silent: true }, // this page shows its own message
  });

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    register.mutate(form);
  };

  if (register.isSuccess) return <CheckInbox email={register.data.email} />;

  const fields = fieldErrorMessages(register.error);
  // 5a: the domain rule has its own sentence, shown under the email field.
  if (hasErrorCode(register.error, 'EMAIL_DOMAIN_NOT_ALLOWED')) {
    fields.email = t('auth.register.errors.domain');
  }
  const exists = hasErrorCode(register.error, 'EMAIL_ALREADY_REGISTERED');
  const showBanner =
    register.isError &&
    !exists &&
    !hasErrorCode(register.error, 'EMAIL_DOMAIN_NOT_ALLOWED') &&
    !hasErrorCode(register.error, 'VALIDATION_ERROR');

  const set = (key: keyof RegisterRequest) => (event: { currentTarget: { value: string } }) =>
    setForm({ ...form, [key]: event.currentTarget.value });

  return (
    <>
      <h1>{t('auth.register.title')}</h1>
      {exists && (
        <AuthMessage tone="negative">
          <p>{t('auth.register.errors.exists')}</p>
          <div className="ek-auth-links">
            <Anchor component={Link} to="/login">
              {t('auth.register.logIn')}
            </Anchor>
            <Anchor component={Link} to="/forgot-password">
              {t('auth.register.forgotPassword')}
            </Anchor>
          </div>
        </AuthMessage>
      )}
      {showBanner && (
        <AuthMessage tone="negative">
          <p>{authErrorText(register.error, {}, t('auth.register.errors.failed'))}</p>
        </AuthMessage>
      )}
      <form onSubmit={onSubmit} noValidate>
        <TextField
          label={t('auth.register.fullName')}
          autoComplete="name"
          value={form.fullName}
          onChange={set('fullName')}
          error={fields.fullName}
        />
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
          hint={t('auth.fields.passwordHint')}
          autoComplete="new-password"
          value={form.password}
          onChange={set('password')}
          error={fields.password}
        />
        <Button type="submit" loading={register.isPending}>
          {t('auth.register.submit')}
        </Button>
      </form>
      <p className="ek-auth-muted">
        {t('auth.register.haveAccount')}{' '}
        <Anchor component={Link} to="/login">
          {t('auth.register.logIn')}
        </Anchor>
      </p>
    </>
  );
}

/** Step 6: the pending account exists and the verification link is on its way. */
function CheckInbox({ email }: { email: string }) {
  const { t } = useTranslation();
  const resend = useResendVerification();
  return (
    <>
      <FocusHeading>{t('auth.register.success.title')}</FocusHeading>
      <p>{t('auth.register.success.body', { email })}</p>
      <ResendFeedback resend={resend} />
      <Button kind="secondary" loading={resend.isPending} onClick={() => resend.mutate(email)}>
        {t('auth.resend.submit')}
      </Button>
    </>
  );
}
