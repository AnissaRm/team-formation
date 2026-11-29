import { useTranslation } from 'react-i18next';
import { fieldErrorMessages } from '../../api';
import { AuthMessage } from './AuthLayout';
import { authErrorText } from './authErrors';
import type { useResendVerification } from './useResendVerification';

/** "A new link is on its way" after sending, or why it could not be sent (e.g. RATE_LIMITED). */
export function ResendFeedback({ resend }: { resend: ReturnType<typeof useResendVerification> }) {
  const { t } = useTranslation();
  if (resend.isSuccess) {
    return (
      <AuthMessage tone="positive">
        <p>{t('auth.resend.sent')}</p>
      </AuthMessage>
    );
  }
  if (resend.isError && Object.keys(fieldErrorMessages(resend.error)).length === 0) {
    return (
      <AuthMessage tone="negative">
        <p>{authErrorText(resend.error, {}, t('auth.resend.failed'))}</p>
      </AuthMessage>
    );
  }
  return null;
}
