import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';
import { client, fieldErrorMessages, hasErrorCode, unwrapEmpty } from '../../api';
import { Button, ButtonLink, PasswordField } from '../../components';
import { AuthMessage } from './AuthLayout';
import { authErrorText } from './authErrors';
import { FocusHeading } from './FocusHeading';

/**
 * Reset password (Figma frame 05; REQ-5). The token comes from the link in the email:
 * /reset-password?token=… The API does not return the email, so the page does not show it.
 */
export function ResetPasswordPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const token = useSearchParams()[0].get('token') ?? '';
  const [password, setPassword] = useState('');
  const save = useMutation({
    mutationFn: (value: string) =>
      unwrapEmpty(client.POST('/auth/reset-password', { body: { token, password: value } })),
    meta: { silent: true }, // this page shows its own message
    // No session is created: Log In comes next, and says that the password was saved.
    onSuccess: () => void navigate('/login', { state: { passwordReset: true } }),
  });

  // 10c: no token, or the server says it is invalid or expired.
  if (!token || hasErrorCode(save.error, 'TOKEN_INVALID_OR_EXPIRED')) {
    return (
      <>
        <FocusHeading>{t('auth.reset.expired.title')}</FocusHeading>
        <p className="ek-auth-muted">{t('auth.reset.expired.body')}</p>
        <ButtonLink to="/forgot-password">{t('auth.reset.expired.requestNew')}</ButtonLink>
      </>
    );
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate(password);
  };

  const fields = fieldErrorMessages(save.error);
  const showBanner = save.isError && Object.keys(fields).length === 0;

  return (
    <>
      <h1>{t('auth.reset.title')}</h1>
      {showBanner && (
        <AuthMessage tone="negative">
          <p>{authErrorText(save.error, {}, t('auth.reset.failed'))}</p>
        </AuthMessage>
      )}
      <form onSubmit={onSubmit} noValidate>
        <PasswordField
          label={t('auth.reset.newPassword')}
          hint={t('auth.fields.passwordHint')}
          autoComplete="new-password"
          value={password}
          onChange={(event) => setPassword(event.currentTarget.value)}
          error={fields.password}
        />
        <Button type="submit" loading={save.isPending}>
          {t('auth.reset.submit')}
        </Button>
      </form>
    </>
  );
}
