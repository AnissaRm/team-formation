import { client, unwrap } from '../../api';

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
