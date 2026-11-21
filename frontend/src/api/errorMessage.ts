import { i18n } from '../i18n';
import { isApiError } from './errors';

/**
 * Turns any thrown error into the sentence the person sees, in the current language.
 * error.code -> errors.<CODE>; error.details fill the placeholders
 * (for example LINK_LIMIT_SELF uses {{pendingReceived}}).
 */
export function errorMessage(error: unknown): string {
  if (!isApiError(error)) return i18n.t('errors.UNEXPECTED_ERROR');
  // RATE_LIMITED names the wait in seconds; without that number use the text without it.
  const waitKnown = typeof error.details.retryAfterSeconds === 'number';
  const key =
    error.code === 'RATE_LIMITED' && !waitKnown
      ? 'errors.RATE_LIMITED_NO_WAIT'
      : `errors.${error.code}`;
  if (!i18n.exists(key)) return i18n.t('errors.UNEXPECTED_ERROR');
  return i18n.t(key, error.details as Record<string, unknown>);
}

/**
 * error.fields (field name -> problem code) as messages to show under the matching inputs.
 * A problem code without its own text falls back to errors.fields.fallback.
 */
export function fieldErrorMessages(error: unknown): Record<string, string> {
  if (!isApiError(error)) return {};
  const messages: Record<string, string> = {};
  for (const [field, problem] of Object.entries(error.fields)) {
    const key = `errors.fields.${problem}`;
    messages[field] = i18n.exists(key) ? i18n.t(key) : i18n.t('errors.fields.fallback');
  }
  return messages;
}
