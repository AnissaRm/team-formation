import { describe, expect, it } from 'vitest';
import { ApiError, client, unwrap } from '../api';
import { resetMockDb } from './db';

const register = (email: string) =>
  unwrap(
    client.POST('/auth/register', {
      body: { fullName: 'Ada Yılmaz', email, password: 'longenough' },
    }),
  );

describe('mock POST /auth/register (contract)', () => {
  it('answers a non-Medipol address with 422 EMAIL_DOMAIN_NOT_ALLOWED and fields.email', async () => {
    resetMockDb('none');
    const error = await register('ada@gmail.com').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 422,
      code: 'EMAIL_DOMAIN_NOT_ALLOWED',
      fields: { email: 'INVALID_EMAIL' },
    });
  });

  it('keeps 409 for an address that already has an account', async () => {
    resetMockDb('none');
    const error = await register('student@std.medipol.edu.tr').catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 409, code: 'EMAIL_ALREADY_REGISTERED' });
  });
});
