import { describe, expect, it } from 'vitest';
import { setLanguage } from '../i18n';
import { ApiError } from './errors';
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

describe('fieldErrorMessages', () => {
  it('maps each field to a message', () => {
    const error = new ApiError({
      status: 422,
      code: 'VALIDATION_ERROR',
      fields: { name: 'required', email: 'something_new' },
    });
    expect(fieldErrorMessages(error)).toEqual({
      name: 'This field is required.',
      email: 'This value is not valid.', // unknown problem code -> generic text
    });
  });

  it('returns nothing for errors without fields', () => {
    expect(fieldErrorMessages(new Error('x'))).toEqual({});
  });
});
