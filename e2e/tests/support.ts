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
 * Stack: read from the development email log (EMAIL_BACKEND=console). E2E_EMAIL_LOG_URL is the
 * test-only endpoint that lists sent emails; it is added with Yosr's auth module.
 */
export async function verificationLink(page: Page, email: string): Promise<string> {
  if (target === 'mock') return '/verify?token=valid';
  const logUrl = process.env.E2E_EMAIL_LOG_URL;
  if (!logUrl)
    throw new Error('E2E_EMAIL_LOG_URL is needed to read verification links on the stack');
  const response = await page.request.get(logUrl, { params: { to: email } });
  expect(response.ok()).toBeTruthy();
  const body = await response.text();
  const match = /\/verify\?token=[\w.-]+/.exec(body);
  if (!match) throw new Error(`No verification link for ${email} in the email log`);
  return match[0];
}

export async function logIn(page: Page, email: string, password = PASSWORD) {
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await page.getByLabel('University email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();
}
