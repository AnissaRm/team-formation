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

/** Log out from the account menu; the app returns to /login without reloading the page. */
export async function logOut(page: Page) {
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: 'Log out' }).click();
  await expect(page).toHaveURL(/\/login$/);
}

/**
 * Log in on the login page that is already open. No page load, so the mock server keeps its data
 * between the people of one scenario.
 */
export async function logInHere(page: Page, email: string, password = PASSWORD) {
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await page.getByLabel('University email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();
}

/** Switch to another account inside the same page (see logInHere). */
export async function switchTo(page: Page, email: string) {
  await logOut(page);
  await logInHere(page, email);
}

/** Pages reached from the account menu (avatar) rather than the sidebar. */
const ACCOUNT_MENU_ITEMS = new Set(['My profile', 'Profilim']);

/**
 * A page of the app shell: an item of the sidebar (on a phone, of the drawer behind the menu
 * button), or My profile in the account menu.
 */
export async function navigate(page: Page, name: string) {
  if (ACCOUNT_MENU_ITEMS.has(name)) {
    await page.getByRole('button', { name: /^(Account menu|Hesap menüsü)$/ }).click();
    await page.getByRole('menuitem', { name, exact: true }).click();
    return;
  }
  // Below Mantine's `sm` breakpoint (48em) the sidebar is a drawer. Decide by the viewport, not
  // by isVisible(), which does not wait and races the first render.
  if ((page.viewportSize()?.width ?? 1280) < 768) {
    await page.getByRole('button', { name: /^(Open menu|Menüyü aç)$/ }).click();
  }
  await page
    .getByRole('navigation', { name: /^(Main navigation|Ana gezinme)$/ })
    .getByRole('link', { name, exact: true })
    .click();
}

/** A lock date 30 days ahead, as the datetime-local input wants it (Istanbul wall clock). */
export function lockDateInput(): string {
  const date = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(date);
  return `${day}T23:59`;
}
