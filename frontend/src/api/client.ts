import createClient from 'openapi-fetch';
import type { components, paths } from './schema';
import { ApiError, apiErrorFromBody } from './errors';

// ---------------------------------------------------------------------------------------------
// The only way to call the server. Types come from docs/api/openapi.yaml (npm run api:generate);
// never hand-write a URL or a response type. Usage:
//
//   const skills = await unwrap(client.GET('/skills'));
//   const user = await unwrap(client.PATCH('/auth/me', { body: { language: 'tr' } }));
// ---------------------------------------------------------------------------------------------

/** Shortcut for the schemas of the contract: `Schemas['User']`. */
export type Schemas = components['schemas'];

// The contract lists X-Requested-With on every state-changing call. The wrapper adds it, so the
// type removes it from what a caller has to pass. Idempotency-Key stays required where the
// contract requires it (POST /projects, POST .../teams/changes).
type StripRequestedWith<Operation> = Operation extends { parameters: infer P }
  ? Omit<Operation, 'parameters'> & { parameters: StripHeader<P> }
  : Operation;

type StripHeader<P> = P extends { header: infer H }
  ? Omit<P, 'header'> &
      (keyof Omit<H, 'X-Requested-With'> extends never
        ? { header?: never }
        : { header: Omit<H, 'X-Requested-With'> })
  : P;

type ClientPaths = {
  [Path in keyof paths]: { [Method in keyof paths[Path]]: StripRequestedWith<paths[Path][Method]> };
};

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export const API_BASE_PATH = '/api/v1';

export const client = createClient<ClientPaths>({
  baseUrl: new URL(API_BASE_PATH, window.location.origin).href,
  credentials: 'same-origin', // the session cookie; the API serves the front end from one origin
  // Looked up on every call, so tests and the mock server can replace fetch at any time.
  fetch: (request) => globalThis.fetch(request),
});

client.use({
  onRequest({ request }) {
    if (!SAFE_METHODS.has(request.method.toUpperCase())) {
      request.headers.set('X-Requested-With', 'fetch');
    }
    return request;
  },
});

type CallResult = { data?: unknown; error?: unknown; response: Response };

async function settle<T extends CallResult>(call: Promise<T>): Promise<T> {
  let result: T;
  try {
    result = await call;
  } catch {
    throw new ApiError({ status: 0, code: 'NETWORK_ERROR' });
  }
  if (result.error !== undefined || !result.response.ok) {
    throw apiErrorFromBody(result.response.status, result.error);
  }
  return result;
}

/** Returns the body of a successful call; throws ApiError otherwise. */
export async function unwrap<T extends CallResult>(
  call: Promise<T>,
): Promise<Exclude<T['data'], undefined>> {
  const result = await settle(call);
  return result.data as Exclude<T['data'], undefined>;
}

/** Same, but also returns the HTTP status (for example POST /skills: 201 created, 200 already there). */
export async function unwrapWithStatus<T extends CallResult>(
  call: Promise<T>,
): Promise<{ data: Exclude<T['data'], undefined>; status: number }> {
  const result = await settle(call);
  return { data: result.data as Exclude<T['data'], undefined>, status: result.response.status };
}

/** For calls without a body in the answer (204, 202). */
export async function unwrapEmpty(call: Promise<CallResult>): Promise<void> {
  await settle(call);
}
