import { Anchor } from '@mantine/core';
import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { client, fieldErrorMessages, unwrapEmpty } from '../../api';
import { Button, TextField } from '../../components';
import { AuthMessage } from './AuthLayout';
import { authErrorText } from './authErrors';
import { FocusHeading } from './FocusHeading';

/** Forgot password (Figma frame 04; REQ-5). */
export function ForgotPasswordPage() {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const send = useMutation({
    mutationFn: (value: string) =>
      unwrapEmpty(client.POST('/auth/forgot-password', { body: { email: value } })),
    meta: { silent: true }, // this page shows its own message
  });

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    send.mutate(email);
  };

  const backToLogin = (
    <Anchor component={Link} to="/login" size="sm">
      {t('auth.forgot.backToLogin')}
    </Anchor>
  );

  // 10c: the same answer whether or not the address belongs to an account.
  if (send.isSuccess) {
    return (
      <>
        {backToLogin}
        <FocusHeading>{t('auth.forgot.sent.title')}</FocusHeading>
        <p>{t('auth.forgot.sent.body', { email: send.variables })}</p>
      </>
    );
  }

  const fields = fieldErrorMessages(send.error);
  const showBanner = send.isError && Object.keys(fields).length === 0;

  return (
    <>
      {backToLogin}
      <h1>{t('auth.forgot.title')}</h1>
      <p className="ek-auth-muted">{t('auth.forgot.intro')}</p>
      {showBanner && (
        <AuthMessage tone="negative">
          <p>{authErrorText(send.error, {}, t('auth.forgot.failed'))}</p>
        </AuthMessage>
      )}
      <form onSubmit={onSubmit} noValidate>
        <TextField
          label={t('auth.fields.email')}
          type="email"
          autoComplete="email"
          value={email}
          onChange={(event) => setEmail(event.currentTarget.value)}
          error={fields.email}
        />
        <Button type="submit" loading={send.isPending}>
          {t('auth.forgot.submit')}
        </Button>
      </form>
    </>
  );
}
