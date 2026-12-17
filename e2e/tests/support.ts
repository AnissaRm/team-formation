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

/**
 * Stack only: a lock date `minutes` whole minutes from now (rounded up to the next minute, as the
 * input has no seconds), for a scenario that then waits for it to pass (passLockDate). The server
 * accepts any future lock date, and locks the project on the first request after it (lock_job's
 * ensure_locked) or within a minute (the lock job). No test-only endpoint, so it works on the
 * real server too.
 */
export function soonLockDate(minutes: number): { input: string; at: Date } {
  const at = new Date(Math.ceil((Date.now() + minutes * 60_000) / 60_000) * 60_000);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return {
    input: `${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}`,
    at,
  };
}

/** Instructor: create a project from the dashboard with requests on and a pasted class list. */
export async function createProject(
  page: Page,
  {
    title,
    emails,
    minTeamSize = 2,
    maxTeamSize = 4,
    maxLinks = 2,
    requiredSkill,
    preferredRole,
    minSharedHours,
    lockInMinutes,
  }: {
    title: string;
    emails: string[];
    minTeamSize?: number;
    maxTeamSize?: number;
    maxLinks?: number;
    /** One required skill, picked from the shared list (e.g. "SQL"). */
    requiredSkill?: string;
    /** One preferred role, picked from the shared list (e.g. "Tester"). */
    preferredRole?: string;
    /** Minimum shared meeting hours per week (the form's default is 0, no minimum). */
    minSharedHours?: number;
    /**
     * Stack: lock this many minutes from now, so passLockDate() can wait for it (E2E-5 – 7).
     * Leave it out for the usual lock date 30 days ahead. Ignored on the mock, which moves the clock.
     */
    lockInMinutes?: number;
  },
): Promise<Date | null> {
  await page.getByRole('link', { name: 'New project' }).last().click();
  await expect(page.getByRole('heading', { name: 'Create project' })).toBeVisible();
  await page.getByLabel(/Project title/).fill(title);
  await page.getByLabel(/Course name/).fill('SE 302');
  await page.getByLabel(/Minimum team size/).fill(String(minTeamSize));
  await page.getByLabel(/Maximum team size/).fill(String(maxTeamSize));
  if (requiredSkill) {
    await page.getByRole('button', { name: 'Add a required skill' }).click();
    await pick(page, 'Skill 1', requiredSkill);
  }
  if (preferredRole) {
    await page.getByRole('button', { name: 'Add a preferred role' }).click();
    await pick(page, 'Role 1', preferredRole);
  }
  if (minSharedHours !== undefined)
    await page.getByLabel(/Minimum shared meeting hours/).fill(String(minSharedHours));
  const soon =
    target === 'stack' && lockInMinutes !== undefined ? soonLockDate(lockInMinutes) : null;
  await page.getByLabel(/Profile lock date and time/).fill(soon?.input ?? lockDateInput());
  await page.getByRole('switch', { name: 'Students can send teammate requests' }).check();
  await page.getByLabel(/Maximum requests per student/).fill(String(maxLinks));
  await page.getByLabel('Paste email addresses').fill(emails.join('\n'));
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByText('Project created')).toBeVisible();
  await expect(page.getByText(`${emails.length} students added.`)).toBeVisible();
  return soon?.at ?? null;
}

/** Student 1 saves a complete profile (free Monday 09:00, like the other demo students). */
export async function completeProfile(page: Page) {
  await navigate(page, 'My profile');
  await page.getByRole('combobox', { name: /^Select( skill)?$/ }).click();
  await page.getByRole('option', { name: 'Python', exact: true }).click();
  await page
    .getByRole('region', { name: 'Skills' })
    .getByRole('radio', { name: 'Intermediate' })
    .click();
  await page.getByRole('checkbox', { name: 'Tester' }).click();
  await page.getByRole('radio', { name: 'No', exact: true }).click();
  await page.getByRole('button', { name: 'Monday 09:00' }).click();
  await page.getByRole('button', { name: /^Save( profile)?$/ }).click();
  await expect(page.getByText('Profile saved')).toBeVisible();
}

/** Student: from the home page, the project's card, then Find Teammates. */
export async function openTeammates(page: Page, title: string) {
  await navigate(page, 'Home');
  await page
    .getByRole('region', { name: title })
    .getByRole('link', { name: 'Open project' })
    .click();
  await expect(page.getByRole('heading', { name: 'Find teammates', level: 1 })).toBeVisible();
}

/** Pick an option of a combobox by their visible names. */
export async function pick(page: Page, combobox: string, option: string) {
  await page.getByRole('combobox', { name: combobox }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}

/**
 * Get past the lock date.
 * Mock: the mock server runs in the page, so moving the page's clock is enough; it locks the
 * project on the next call (src/mocks/clock.ts).
 * Stack (and the real server): nothing can move the server's clock, so the project was created
 * with a lock date a few minutes ahead (createProject's lockInMinutes) and this waits until it
 * has passed, plus a few seconds for clock drift. The next request locks the project.
 */
export async function passLockDate(page: Page, lockAt: Date | null = null) {
  if (target === 'mock') {
    // lockDateInput() is 30 days ahead; 31 days later the lock date has passed.
    await page.clock.setSystemTime(new Date(Date.now() + 31 * 24 * 60 * 60 * 1000));
    return;
  }
  if (!lockAt) throw new Error('On the stack, create the project with lockInMinutes first');
  const wait = lockAt.getTime() - Date.now() + LOCK_DRIFT_MS;
  if (wait > 0) await page.waitForTimeout(wait);
}

/** Margin after the lock date for the difference between this machine's and the server's clock. */
const LOCK_DRIFT_MS = 5_000;
