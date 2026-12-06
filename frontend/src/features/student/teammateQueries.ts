import { client, errorMessage, isApiError, unwrap } from '../../api';
import { i18n } from '../../i18n';

// Find Teammates queries (REQ-14 – 26): one place for the keys, so a send or an answer
// refetches exactly what the page shows (REL-3).

export const recommendationsKey = (projectId: string) =>
  ['projects', projectId, 'teammates', 'recommendations'] as const;

export const myRequestsKey = (projectId: string) =>
  ['projects', projectId, 'teammates', 'requests'] as const;

export const fetchRecommendations = (projectId: string) =>
  unwrap(
    client.GET('/projects/{projectId}/teammates/recommendations', {
      params: { path: { projectId } },
    }),
  );

export const fetchMyRequests = (projectId: string) =>
  unwrap(
    client.GET('/projects/{projectId}/teammate-requests', { params: { path: { projectId } } }),
  );

export const sendRequest = (projectId: string, receiverId: string) =>
  unwrap(
    client.POST('/projects/{projectId}/teammate-requests', {
      params: { path: { projectId } },
      body: { receiverId },
    }),
  );

export type RequestAction = 'accept' | 'decline' | 'cancel';

/** Accept or decline (receiver, REQ-24), cancel (sender, REQ-25). */
export function answerRequest(requestId: string, action: RequestAction) {
  const init = { params: { path: { requestId } } };
  if (action === 'accept')
    return unwrap(client.POST('/teammate-requests/{requestId}/accept', init));
  if (action === 'decline')
    return unwrap(client.POST('/teammate-requests/{requestId}/decline', init));
  return unwrap(client.POST('/teammate-requests/{requestId}/cancel', init));
}

/** errors.<CODE>, or INTERNAL_ERROR when the code has no text (network failures have NETWORK_ERROR). */
export const messageOf = (error: unknown) =>
  isApiError(error) && i18n.exists(`errors.${error.code}`)
    ? errorMessage(error)
    : i18n.t('errors.INTERNAL_ERROR');
