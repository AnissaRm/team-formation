import { describe, expect, it } from 'vitest';
import { setLanguage } from '../i18n';
import { ApiError, isUnexpected } from './errors';
import { errorMessage, fieldErrorMessages } from './errorMessage';

describe('errorMessage', () => {
  it('uses the exact SRS wording for LINK_LIMIT_SELF with the number from details', () => {
    const error = new ApiError({
      status: 409,
      code: 'LINK_LIMIT_SELF',
      details: { pendingReceived: 2, max: 3 },
    });
    expect(errorMessage(error)).toBe('You have 2 pending requests. Decline one to free a slot.');
  });

  it('uses the exact SRS wording for RECEIVER_FULL and REQUESTS_CLOSED', () => {
    expect(errorMessage(new ApiError({ status: 409, code: 'RECEIVER_FULL' }))).toBe(
      'This student cannot accept more requests',
    );
    expect(errorMessage(new ApiError({ status: 409, code: 'REQUESTS_CLOSED' }))).toBe(
      'Requests are closed for this project',
    );
  });

  it('fills TEAM_SIZE_NOT_POSSIBLE from details', () => {
    const error = new ApiError({
      status: 409,
      code: 'TEAM_SIZE_NOT_POSSIBLE',
      details: { students: 7, min: 4, max: 5, suggestions: [{ min: 3, max: 4 }] },
    });
    expect(errorMessage(error)).toBe(
      '7 students cannot form teams of 4–5. Choose a different team size range.',
    );
  });

  it('translates to the current language', async () => {
    await setLanguage('tr');
    const error = new ApiError({
      status: 409,
      code: 'LINK_LIMIT_SELF',
      details: { pendingReceived: 2 },
    });
    expect(errorMessage(error)).toBe('2 bekleyen isteğiniz var. Yer açmak için birini reddedin.');
  });

  it('falls back to the generic message for anything that is not a contract error', () => {
    const generic = 'Something went wrong on our side. Try again in a moment.';
    expect(errorMessage(new Error('boom'))).toBe(generic);
    expect(errorMessage('text')).toBe(generic);
    expect(errorMessage(new ApiError({ status: 409, code: 'NOT_A_REAL_CODE' as never }))).toBe(
      generic,
    );
  });
});

describe('RATE_LIMITED', () => {
  it('tells how long to wait, in English and Turkish', async () => {
    const error = new ApiError({
      status: 429,
      code: 'RATE_LIMITED',
      details: { retryAfterSeconds: 30 },
    });
    expect(errorMessage(error)).toBe('Too many attempts. Try again in 30 seconds.');
    await setLanguage('tr');
    expect(errorMessage(error)).toBe('Çok fazla deneme yaptınız. 30 saniye sonra tekrar deneyin.');
  });

  it('does not show a raw placeholder when the server sends no wait time', () => {
    const error = new ApiError({ status: 429, code: 'RATE_LIMITED' });
    expect(errorMessage(error)).toBe('Too many attempts. Try again later.');
  });

  it('is a business answer, not an unexpected failure (no toast)', () => {
    expect(isUnexpected(new ApiError({ status: 429, code: 'RATE_LIMITED' }))).toBe(false);
  });
});

describe('fieldErrorMessages', () => {
  it('has a message for every problem code of the contract', () => {
    const error = new ApiError({
      status: 422,
      code: 'VALIDATION_ERROR',
      fields: {
        a: 'REQUIRED',
        b: 'TOO_SHORT',
        c: 'TOO_LONG',
        d: 'INVALID_EMAIL',
        e: 'NOT_IN_LIST',
        f: 'OUT_OF_RANGE',
        g: 'IN_PAST',
        h: 'DUPLICATE',
      },
    });
    expect(fieldErrorMessages(error)).toEqual({
      a: 'This field is required.',
      b: 'This value is too short.',
      c: 'This value is too long.',
      d: 'Enter a valid email address.',
      e: 'Choose a value from the list.',
      f: 'This value is outside the allowed range.',
      g: 'This date and time is in the past. Choose a later one.',
      h: 'This value is already used.',
    });
  });

  it('translates to the current language', async () => {
    await setLanguage('tr');
    const error = new ApiError({
      status: 422,
      code: 'VALIDATION_ERROR',
      fields: { name: 'REQUIRED' },
    });
    expect(fieldErrorMessages(error)).toEqual({ name: 'Bu alan zorunludur.' });
  });

  it('falls back to a generic text for a problem code the front end does not know yet', () => {
    const error = new ApiError({
      status: 422,
      code: 'VALIDATION_ERROR',
      fields: { email: 'SOMETHING_NEW' as never },
    });
    expect(fieldErrorMessages(error)).toEqual({ email: 'This value is not valid.' });
  });

  it('returns nothing for errors without fields', () => {
    expect(fieldErrorMessages(new Error('x'))).toEqual({});
  });
});
