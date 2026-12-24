import { expect, test, type Page } from '@playwright/test';
import {
  GENERATION_TIMEOUT,
  completeProfile,
  createProject,
  logIn,
  navigate,
  openTeammates,
  passLockDate,
  setLanguage,
  switchTo,
  target,
} from './support';

// E2E-5 After the lock date, generate teams (REQ-14, REQ-26, REQ-41, REQ-43, REQ-44, REQ-47,
// REQ-50). docs/test-plan.md §3. Runs at 1280 px and at 360 px (USE-2).
//
// Setup in the app itself: the instructor creates a project with 6 students, teams of 2 – 3 (6 can
// be split), requests on, one required skill and one preferred role; student 1 sends a request to
// student 2, which stays pending. Everyone takes turns in the same page (no reload), so the mock
// server keeps its data. The lock date passes by moving the page's clock (support.passLockDate).

const INSTRUCTOR = process.env.E2E_INSTRUCTOR ?? 'demo.instructor@medipol.edu.tr';
const STUDENTS = [1, 2, 3, 4, 5, 6].map(
  (n) => process.env[`E2E_STUDENT${n}`] ?? `demo.student${n}@std.medipol.edu.tr`,
);
const STUDENT2_NAME = process.env.E2E_STUDENT2_NAME ?? 'Demo Student 2';

const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });

test('E2E-5 After the lock date, generate teams', async ({ page }, testInfo) => {
  const title = `E2E-5 Lock ${testInfo.project.name} ${Date.now().toString(36)}`;

  // Setup: the project, then one pending request from student 1 to student 2.
  await logIn(page, INSTRUCTOR);
  await expect(page).toHaveURL(/\/instructor$/);
  const lockAt = await createProject(page, {
    title,
    emails: STUDENTS,
    minTeamSize: 2,
    maxTeamSize: 3,
    requiredSkill: 'SQL',
    preferredRole: 'Tester',
    lockInMinutes: 5, // stack: wait for a real lock date (support.passLockDate, Yosr 17 Dec)
  });
  await switchTo(page, STUDENTS[0]);
  await setLanguage(page, 'en');
  await completeProfile(page);
  await openTeammates(page, title);
  await page.getByRole('button', { name: `Send request to ${STUDENT2_NAME}`, exact: true }).click();
  await expect(card(page, STUDENT2_NAME).getByText('Pending')).toBeVisible();

  // 1. Move the clock past the lock date.
  await passLockDate(page, lockAt);

  // 2. As a student, open Find Teammates: read-only, closed, and the pending request expired.
  // Stack: the server locks on the next request or within a minute (lock job), so reopen the
  // page for up to 2 minutes after the lock date until it says so (test plan §2, Yosr 17 Dec).
  await expect(async () => {
    await openTeammates(page, title);
    await expect(page.getByText('Requests are closed for this project')).toBeVisible({
      timeout: 5_000,
    });
  }).toPass({ timeout: target === 'stack' ? 120_000 : 15_000 });
  await expect(page.getByRole('button', { name: /^Send request to/ })).toHaveCount(0);
  await page.getByRole('link', { name: 'See your requests' }).click();
  await expect(card(page, STUDENT2_NAME).getByText('Expired', { exact: true })).toBeVisible();
  await expect(card(page, STUDENT2_NAME).getByRole('button')).toHaveCount(0); // no Cancel

  // 3. As the instructor, generate teams.
  await switchTo(page, INSTRUCTOR);
  await expect(page).toHaveURL(/\/instructor$/);
  await page
    .getByRole('region', { name: title })
    .getByRole('link', { name: /^Generate teams/ })
    .click();
  await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
  await page
    .getByRole('region', { name: 'Generate teams' })
    .getByRole('button', { name: 'Generate teams' })
    .click();
  await expect(page).toHaveURL(/\/teams$/, { timeout: GENERATION_TIMEOUT });

  // After 3: every student in exactly one team; each team shows the status of each criterion.
  const table = page.getByRole('table', { name: 'Teams and the status of each criterion' });
  const rows = table.getByRole('row').filter({ has: page.getByRole('cell') });
  await expect(rows).toHaveCount(2); // 6 students, at most 3 per team
  const members = (await rows.locator('td:nth-child(2)').allInnerTexts()).join('\n');
  // Without an account the table shows the address, otherwise the name ("Demo Student 1").
  const placed = [...members.matchAll(/(?:demo\.student|Demo Student )(\d+)/g)].map((m) => m[1]);
  expect(placed.sort(), 'every student is in exactly one team').toEqual(
    STUDENTS.map((_, i) => String(i + 1)),
  );
  for (const row of await rows.all()) {
    const status = /Covered|Weak|Missing|Met|Not met/;
    await expect(row.locator('td').nth(2)).toHaveText(status); // required skills
    await expect(row.locator('td').nth(3)).toHaveText(status); // preferred roles
    await expect(row.locator('td').nth(4)).toContainText(/\d+ h/); // shared hours, with status
  }
  await expect(page.getByText(/score/i)).toHaveCount(0); // no combined score (REQ-46)
});
