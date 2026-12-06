import { expect, type Page } from '@playwright/test';

// Shared steps of the E2E scenarios (docs/test-plan.md §3).

export const target = process.env.E2E_TARGET === 'stack' ? 'stack' : 'mock';

/** The password of new and seeded accounts. Stack: SEED_DEMO_PASSWORD of backend/scripts/seed.py. */
export const PASSWORD = process.env.E2E_PASSWORD ?? 'e2e-Password-1';

/** A new address per run and per browser project, so E2E-1 can register again (test plan §2). */
export function uniqueEmail(domain: 'std.medipol.edu.tr' | 'medipol.edu.tr', tag: string): string {
  const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  return `e2e-${tag}-${run}@${domain}`;
}

/**
 * The verification link of an address.
 * Mock: the mock server accepts the token "valid".
 * Stack: not decided yet. There are no test-only endpoints (agreed 24 Nov), so the way to read
 * the link (for example the console email backend writing to a file, outside production only)
 * is to be agreed with Yosr. Until then E2E-1 runs on the mock in CI and is checked once by hand
 * on the server (test plan §2).
 */
export async function verificationLink(_page: Page, email: string): Promise<string> {
  if (target === 'mock') return '/verify?token=valid';
  throw new Error(
    `No agreed way yet to read the verification link of ${email} on the stack (see e2e/README.md)`,
  );
}

export async function logIn(page: Page, email: string, password = PASSWORD) {
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await page.getByLabel('University email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();
}
