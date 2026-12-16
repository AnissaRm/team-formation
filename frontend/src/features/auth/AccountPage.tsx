import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { client, errorMessage, unwrapEmpty } from '../../api';
import { useChangeLanguage, useLogout, useMe, type User } from '../../app/session';
import { Button, Card, CardHeader, CardSection, SelectField, TextField } from '../../components';
import { SUPPORTED_LANGUAGES, currentLanguage } from '../../i18n';
import { isAppLanguage } from '../../i18n/language';
import { AuthMessage } from './AuthLayout';
import './account.css';

/**
 * Account, the same page for students and instructors (Figma frames 09 and 29; REQ-5, REQ-6,
 * USE-1). RequireAuth has loaded GET /auth/me before this page shows, and it owns the loading and
 * the error-with-retry states of that call.
 */
export function AccountPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const logout = useLogout();
  const user = useMe().data;
  if (!user) return null;

  return (
    <div className="ek-account">
      <header>
        <h1>{t('auth.account.title')}</h1>
        <p className="ek-account-muted">{t('auth.account.subtitle')}</p>
      </header>
      <Details user={user} />
      <LanguageCard />
      <PasswordCard email={user.email} />
      <div>
        <Button
          kind="secondary"
          loading={logout.isPending}
          onClick={() => logout.mutate(undefined, { onSuccess: () => void navigate('/login') })}
        >
          {t('common.header.logout')}
        </Button>
      </div>
    </div>
  );
}

/** Read-only: PATCH /auth/me changes the language and nothing else. */
function Details({ user }: { user: User }) {
  const { t } = useTranslation();
  const title = t('auth.account.details.title');
  return (
    <Card label={title}>
      <CardHeader title={title} />
      <CardSection>
        <TextField
          label={t('auth.register.fullName')}
          value={user.fullName || user.email}
          readOnly
        />
        <TextField
          label={t('auth.fields.email')}
          value={user.email}
          hint={t('auth.account.details.emailHint')}
          readOnly
        />
      </CardSection>
    </Card>
  );
}

/** The same change as EN | TR in the top bar: now on screen, and saved on the account (USE-1). */
function LanguageCard() {
  const { t, i18n } = useTranslation();
  const { change, isSaving } = useChangeLanguage();
  const title = t('auth.account.language.title');
  return (
    <Card label={title}>
      <CardHeader title={title} />
      <CardSection>
        <SelectField
          label={title}
          hint={t('auth.account.language.hint')}
          value={isAppLanguage(i18n.language) ? i18n.language : currentLanguage()}
          data={SUPPORTED_LANGUAGES.map((language) => ({
            value: language,
            label: t(`auth.account.language.${language}`),
          }))}
          allowDeselect={false}
          readOnly={isSaving} // not disabled: the field keeps the keyboard focus
          onChange={(value) => {
            if (value && isAppLanguage(value)) change(value);
          }}
        />
      </CardSection>
    </Card>
  );
}

/**
 * The reset link of Forgot password, to the person's own address (REQ-5). Once it is sent, the
 * message takes the place of the button, as on Forgot password: no second email by a quick click.
 */
function PasswordCard({ email }: { email: string }) {
  const { t } = useTranslation();
  const send = useMutation({
    mutationFn: () => unwrapEmpty(client.POST('/auth/forgot-password', { body: { email } })),
    meta: { silent: true }, // the card shows its own message
  });
  const title = t('auth.account.password.title');
  return (
    <Card label={title}>
      <CardHeader title={title} />
      <CardSection>
        <p className="ek-account-muted">{t('auth.account.password.hint')}</p>
        {send.isError && (
          <AuthMessage tone="negative">
            <p>{errorMessage(send.error)}</p>
          </AuthMessage>
        )}
        {send.isSuccess ? (
          <LinkSent email={email} />
        ) : (
          <div>
            <Button kind="secondary" loading={send.isPending} onClick={() => send.mutate()}>
              {t('auth.forgot.submit')}
            </Button>
          </div>
        )}
      </CardSection>
    </Card>
  );
}

/** Takes the focus, because the button that had it is gone. */
function LinkSent({ email }: { email: string }) {
  const { t } = useTranslation();
  const message = useRef<HTMLParagraphElement>(null);
  useEffect(() => message.current?.focus(), []);
  return (
    <AuthMessage tone="positive">
      <p ref={message} tabIndex={-1}>
        {t('auth.forgot.sent.body', { email })}
      </p>
    </AuthMessage>
  );
}
