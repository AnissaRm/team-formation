import type { components } from './schema';

/** Error codes of the contract (docs/api/openapi.yaml, ErrorCode). */
export type ErrorCode = components['schemas']['ErrorCode'];

/** Problem code of one field in a 422 response (contract: FieldProblem). */
export type FieldProblem = components['schemas']['FieldProblem'];

/** Failures that never reach the contract: no response at all, or a response that is not an API error. */
export type ClientErrorCode = 'NETWORK_ERROR' | 'UNEXPECTED_ERROR';

export type ApiErrorCode = ErrorCode | ClientErrorCode;

export interface ApiErrorInit {
  status: number;
  code: ApiErrorCode;
  details?: Record<string, unknown>;
  fields?: Record<string, FieldProblem>;
}

/**
 * What every failed call throws. The back end never sends user-facing sentences:
 * the screen translates `code` (see errorMessage) and may use `details` and `fields`.
 */
export class ApiError extends Error {
  /** HTTP status; 0 when there was no response. */
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly details: Record<string, unknown>;
  /** Field name -> problem code, for 422 responses. */
  readonly fields: Record<string, FieldProblem>;

  constructor(init: ApiErrorInit) {
    super(init.code);
    this.name = 'ApiError';
    this.status = init.status;
    this.code = init.code;
    this.details = init.details ?? {};
    this.fields = init.fields ?? {};
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export function hasErrorCode(error: unknown, code: ApiErrorCode): boolean {
  return isApiError(error) && error.code === code;
}

/** Errors that are the system's fault rather than a business rule: worth a toast with retry. */
export function isUnexpected(error: unknown): boolean {
  if (!isApiError(error)) return true;
  return error.status >= 500 || error.code === 'NETWORK_ERROR' || error.code === 'UNEXPECTED_ERROR';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Builds an ApiError from the parsed body of a non-2xx response: { error: { code, details?, fields? } }. */
export function apiErrorFromBody(status: number, body: unknown): ApiError {
  const inner = isRecord(body) && isRecord(body.error) ? body.error : null;
  if (inner && typeof inner.code === 'string') {
    return new ApiError({
      status,
      code: inner.code as ApiErrorCode,
      details: isRecord(inner.details) ? inner.details : undefined,
      fields: isRecord(inner.fields) ? (inner.fields as Record<string, FieldProblem>) : undefined,
    });
  }
  return new ApiError({ status, code: 'UNEXPECTED_ERROR' });
}
