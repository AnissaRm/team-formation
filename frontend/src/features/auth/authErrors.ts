import { errorMessage, isApiError, isUnexpected } from '../../api';

/**
 * Picks the sentence for a failed auth call: the page's own text when there is one
 * (`pageTexts[code]`), the page's "couldn't …" text when the system failed (no answer, 5xx),
 * otherwise the shared text from errors.json (e.g. RATE_LIMITED with its seconds).
 */
export function authErrorText(
  error: unknown,
  pageTexts: Partial<Record<string, string>>,
  failedText: string,
): string {
  if (isApiError(error) && pageTexts[error.code]) return pageTexts[error.code] as string;
  if (isUnexpected(error)) return failedText;
  return errorMessage(error);
}
