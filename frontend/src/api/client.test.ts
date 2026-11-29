import { renderHook, act } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { resetMockDb } from '../mocks/db';
import { server } from '../mocks/server';
import {
  ApiError,
  client,
  hasErrorCode,
  isUnexpected,
  unwrap,
  unwrapEmpty,
  unwrapWithStatus,
  useIdempotencyKey,
} from './index';

const url = (path: string) => `*/api/v1${path}`;

describe('API client', () => {
  it('adds X-Requested-With: fetch to state-changing requests', async () => {
    resetMockDb('student');
    let header: string | null = null;
    server.use(
      http.post(url('/auth/logout'), ({ request }) => {
        header = request.headers.get('X-Requested-With');
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await unwrapEmpty(client.POST('/auth/logout'));
    expect(header).toBe('fetch');
  });

  it('does not add it to GET requests', async () => {
    resetMockDb('student');
    let header: string | null = 'unset';
    server.use(
      http.get(url('/skills'), ({ request }) => {
        header = request.headers.get('X-Requested-With');
        return HttpResponse.json([]);
      }),
    );
    await unwrap(client.GET('/skills'));
    expect(header).toBeNull();
  });

  it('sends the Idempotency-Key header that the contract requires', async () => {
    resetMockDb('instructor');
    let key: string | null = null;
    server.use(
      http.post(url('/projects'), ({ request }) => {
        key = request.headers.get('Idempotency-Key');
        return HttpResponse.json({}, { status: 201 });
      }),
    );
    await client.POST('/projects', {
      body: {
        title: 'T',
        courseName: 'C',
        minTeamSize: 3,
        maxTeamSize: 5,
        lockAt: '2026-12-01T10:00:00Z',
      },
      params: { header: { 'Idempotency-Key': 'abc' } },
    });
    expect(key).toBe('abc');
  });

  it('returns the body of a successful call', async () => {
    resetMockDb('student');
    const skills = await unwrap(client.GET('/skills'));
    expect(skills.map((s) => s.name)).toContain('Python');
  });

  it('returns the HTTP status with unwrapWithStatus (201 created, 200 already existed)', async () => {
    resetMockDb('instructor');
    const created = await unwrapWithStatus(client.POST('/skills', { body: { name: 'Rust' } }));
    expect(created.status).toBe(201);
    const again = await unwrapWithStatus(client.POST('/skills', { body: { name: 'rust' } }));
    expect(again.status).toBe(200);
    expect(again.data.id).toBe(created.data.id);
  });

  it('throws ApiError with status, code, details and fields', async () => {
    server.use(
      http.get(url('/skills'), () =>
        HttpResponse.json(
          {
            error: {
              code: 'LINK_LIMIT_SELF',
              details: { pendingReceived: 2, max: 3 },
              fields: { a: 'REQUIRED' },
            },
          },
          { status: 409 },
        ),
      ),
    );
    const error = await unwrap(client.GET('/skills')).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    const apiError = error as ApiError;
    expect(apiError.status).toBe(409);
    expect(apiError.code).toBe('LINK_LIMIT_SELF');
    expect(apiError.details).toEqual({ pendingReceived: 2, max: 3 });
    expect(apiError.fields).toEqual({ a: 'REQUIRED' });
  });

  it('turns 401 NOT_AUTHENTICATED into an ApiError', async () => {
    resetMockDb('none');
    const error = await unwrap(client.GET('/skills')).catch((e: unknown) => e);
    expect(hasErrorCode(error, 'NOT_AUTHENTICATED')).toBe(true);
  });

  it('maps a network failure to NETWORK_ERROR (status 0)', async () => {
    server.use(http.get(url('/skills'), () => HttpResponse.error()));
    const error = (await unwrap(client.GET('/skills')).catch((e: unknown) => e)) as ApiError;
    expect(error.code).toBe('NETWORK_ERROR');
    expect(error.status).toBe(0);
    expect(isUnexpected(error)).toBe(true);
  });

  it('maps a non-API 500 answer to UNEXPECTED_ERROR', async () => {
    server.use(
      http.get(url('/skills'), () => new HttpResponse('Internal Server Error', { status: 500 })),
    );
    const error = (await unwrap(client.GET('/skills')).catch((e: unknown) => e)) as ApiError;
    expect(error.code).toBe('UNEXPECTED_ERROR');
    expect(error.status).toBe(500);
    expect(isUnexpected(error)).toBe(true);
  });

  it('does not treat business errors as unexpected', () => {
    expect(isUnexpected(new ApiError({ status: 409, code: 'STALE_REVISION' }))).toBe(false);
    expect(isUnexpected(new ApiError({ status: 422, code: 'VALIDATION_ERROR' }))).toBe(false);
  });
});

describe('useIdempotencyKey', () => {
  it('gives a UUID that stays the same until renewed', () => {
    const { result } = renderHook(() => useIdempotencyKey());
    const [first] = result.current;
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(result.current[0]).toBe(first);
    act(() => result.current[1]());
    expect(result.current[0]).not.toBe(first);
  });
});

// Compile-time checks (npm run typecheck): what a screen may and may not write.
export async function typeChecks() {
  await client.POST('/auth/logout'); // X-Requested-With is added by the wrapper, not passed by callers
  // @ts-expect-error POST /projects needs the Idempotency-Key header
  await client.POST('/projects', {
    body: { title: 't', courseName: 'c', minTeamSize: 3, maxTeamSize: 5, lockAt: 'x' },
  });
  // @ts-expect-error unknown path
  await client.GET('/not-in-the-contract');
  // @ts-expect-error language must be en or tr
  await client.PATCH('/auth/me', { body: { language: 'de' } });
  // @ts-expect-error path parameter is required
  await client.GET('/projects/{projectId}');
}
