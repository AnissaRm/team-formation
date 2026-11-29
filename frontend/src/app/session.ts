import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { client, hasErrorCode, unwrap, unwrapEmpty, type Schemas } from '../api';
import { setLanguage, type AppLanguage } from '../i18n';

export type User = Schemas['User'];
export type Role = Schemas['Role'];

/** Cache key of the signed-in user. Everything under ['auth', ...] survives a log out. */
export const meQueryKey = ['auth', 'me'] as const;

/** null = nobody is logged in (that is an answer, not an error). */
export async function fetchMe(): Promise<User | null> {
  try {
    return await unwrap(client.GET('/auth/me'));
  } catch (error) {
    if (hasErrorCode(error, 'NOT_AUTHENTICATED')) return null;
    throw error;
  }
}

export function useMe() {
  return useQuery({
    queryKey: meQueryKey,
    queryFn: fetchMe,
    staleTime: 5 * 60_000,
    retry: false,
    meta: { silent: true }, // the guards show their own error state with a retry button
  });
}

/** POST /auth/logout, then forget everything that was loaded for this person (privacy). */
export function useLogout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      try {
        await unwrapEmpty(client.POST('/auth/logout'));
      } catch (error) {
        // Already logged out on the server: the goal is reached.
        if (!hasErrorCode(error, 'NOT_AUTHENTICATED')) throw error;
      }
    },
    onSuccess: () => {
      queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== 'auth' });
      queryClient.setQueryData(meQueryKey, null);
    },
  });
}

/**
 * Changes the interface language now; when signed in, also saves it with PATCH /auth/me
 * and shows what the server returned.
 */
export function useChangeLanguage() {
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: (language: AppLanguage) => unwrap(client.PATCH('/auth/me', { body: { language } })),
    onSuccess: (user) => queryClient.setQueryData(meQueryKey, user),
  });
  const me = useMe();
  const signedIn = Boolean(me.data);
  return {
    change: (language: AppLanguage) => {
      void setLanguage(language);
      if (signedIn) save.mutate(language);
    },
    isSaving: save.isPending,
  };
}
