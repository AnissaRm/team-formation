import { describe, expect, it } from 'vitest';
import type { ErrorCode } from '../api';
import { resources } from './resources';

type Tree = { [key: string]: string | Tree };

function flatten(tree: Tree, prefix = ''): string[] {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === 'string' ? [`${prefix}${key}`] : flatten(value, `${prefix}${key}.`),
  );
}

const en = resources.en.translation as Tree;
const tr = resources.tr.translation as Tree;

// Adding an error code to the contract makes this object fail to compile until a text is written.
const ALL_ERROR_CODES: Record<ErrorCode, true> = {
  VALIDATION_ERROR: true,
  EMAIL_DOMAIN_NOT_ALLOWED: true,
  EMAIL_ALREADY_REGISTERED: true,
  TOKEN_INVALID_OR_EXPIRED: true,
  INVALID_CREDENTIALS: true,
  ACCOUNT_NOT_VERIFIED: true,
  NOT_AUTHENTICATED: true,
  FORBIDDEN: true,
  NOT_FOUND: true,
  PROFILE_INCOMPLETE: true,
  REQUESTS_OFF: true,
  REQUESTS_CLOSED: true,
  LINK_LIMIT_SELF: true,
  RECEIVER_FULL: true,
  RECEIVER_PROFILE_INCOMPLETE: true,
  REQUEST_ALREADY_EXISTS: true,
  REQUEST_RESEND_NOT_ALLOWED: true,
  REQUEST_NOT_PENDING: true,
  PROJECT_PUBLISHED: true,
  LOCK_DATE_PASSED: true,
  GENERATION_NOT_ALLOWED: true,
  GENERATION_RUNNING: true,
  TEAM_SIZE_NOT_POSSIBLE: true,
  DRAFT_EXISTS: true,
  NO_DRAFT: true,
  NO_ALTERNATIVE_FOUND: true,
  SOLVER_ERROR: true,
  INVALID_CHANGE: true,
  STALE_REVISION: true,
  WARNINGS_NOT_ACKNOWLEDGED: true,
  PUBLICATION_BLOCKED: true,
  CSV_UNREADABLE: true,
};

describe('translations', () => {
  it('has a text for every error code of the contract, in English and Turkish', () => {
    for (const code of Object.keys(ALL_ERROR_CODES)) {
      expect(en.errors, `en errors.${code}`).toHaveProperty(code);
      expect(tr.errors, `tr errors.${code}`).toHaveProperty(code);
    }
  });

  it('has the same keys in English and Turkish for every feature that exists in both', () => {
    const features = Object.keys(en).filter((feature) => feature in tr);
    for (const feature of features) {
      expect(flatten(tr[feature] as Tree).sort(), feature).toEqual(
        flatten(en[feature] as Tree).sort(),
      );
    }
  });

  it('has no feature that exists in English only (Turkish may follow in Sprint 5, but not for common/errors)', () => {
    for (const feature of ['common', 'errors']) {
      expect(tr, feature).toHaveProperty(feature);
    }
  });
});
