import { Loader } from '@mantine/core';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';
import { client, fieldErrorMessages, hasErrorCode, unwrapEmpty } from '../../api';
import { Button, TextField } from '../../components';
import { AuthMessage } from './AuthLayout';
import { authErrorText } from './authErrors';
import { ResendFeedback } from './resend';
import { useResendVerification } from './useResendVerification';

/** Verify (Figma frame 02; REQ-3). The token comes from the link in the email: /verify?token=… */
export function VerifyPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const token = useSearchParams()[0].get('token') ?? '';
  const verify = useMutation({
    mutationFn: (value: string) =>
      unwrapEmpty(client.POST('/auth/verify', { body: { token: value } })),
    meta: { silent: true }, // this page shows its own message
  });

  // Send the token once on arrival (StrictMode mounts twice in development).
  const sent = useRef(false);
  const { mutate } = verify;
  useEffect(() => {
    if (token && !sent.current) {
      sent.current = true;
      mutate(token);
    }
  }, [token, mutate]);

  // 6a / 7a: no token, or the server says it is invalid or expired.
  if (!token || hasErrorCode(verify.error, 'TOKEN_INVALID_OR_EXPIRED')) return <LinkNotValid />;

  // Steps 8–9: account active. No session is created, so Log In comes next.
  if (verify.isSuccess) {
    return (
      <>
        <h1>{t('auth.verify.success.title')}</h1>
        <p>{t('auth.verify.success.body')}</p>
        <Button onClick={() => void navigate('/login')}>{t('auth.verify.success.toLogin')}</Button>
      </>
    );
  }

  if (verify.isError) {
    return (
      <>
        <h1>{t('auth.verify.checkingTitle')}</h1>
        <AuthMessage tone="negative">
          <p>{authErrorText(verify.error, {}, t('auth.verify.failed'))}</p>
        </AuthMessage>
        <Button onClick={() => verify.mutate(token)}>{t('auth.verify.retry')}</Button>
      </>
    );
  }

  return (
    <>
      <h1>{t('auth.verify.checkingTitle')}</h1>
      <p className="ek-auth-muted" role="status">
        <Loader size="xs" mr="xs" />
        {t('auth.verify.checking')}
      </p>
    </>
  );
}

function LinkNotValid() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const resend = useResendVerification();
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    resend.mutate(email);
  };
  return (
    <>
      <h1>{t('auth.verify.invalid.title')}</h1>
      <p className="ek-auth-muted">{t('auth.verify.invalid.body')}</p>
      <ResendFeedback resend={resend} />
      <form onSubmit={onSubmit} noValidate>
        <TextField
          label={t('auth.fields.email')}
          type="email"
          autoComplete="email"
          value={email}
          onChange={(event) => setEmail(event.currentTarget.value)}
          error={fieldErrorMessages(resend.error).email}
        />
        <Button type="submit" loading={resend.isPending}>
          {t('auth.resend.submit')}
        </Button>
      </form>
      <Button kind="secondary" onClick={() => void navigate('/login')}>
        {t('auth.forgot.backToLogin')}
      </Button>
    </>
  );
}
