import { useMutation } from '@tanstack/react-query';
import { client, unwrapEmpty } from '../../api';

/** POST /auth/resend-verification (REQ-3). Same answer whether or not the address has an account. */
export function useResendVerification() {
  return useMutation({
    mutationFn: (email: string) =>
      unwrapEmpty(client.POST('/auth/resend-verification', { body: { email } })),
    meta: { silent: true }, // the page shows its own message
  });
}
