import { expect, test, type Page } from '@playwright/test';
import { lockDateInput, logIn, navigate, switchTo } from './support';

// E2E-4 Teammate request at the maximum (REQ-17, REQ-18, REQ-19, REQ-20, REQ-24).
// docs/test-plan.md §3. Runs at 1280 px and at 360 px (USE-2).
//
// Setup in the app itself: the instructor creates a project with requests on, at most 2 links,
// and demo.student1 – 4 on the class list. Then four students take turns in the same page (no
// reload), so the mock server keeps the requests. Mock: students 2 – 4 are seeded with complete
// profiles; student 1 saves one here (on the stack E2E-2 has done that already).

const INSTRUCTOR = process.env.E2E_INSTRUCTOR ?? 'demo.instructor@medipol.edu.tr';
const student = (n: 1 | 2 | 3 | 4) =>
  process.env[`E2E_STUDENT${n}`] ?? `demo.student${n}@std.medipol.edu.tr`;
// The names the accounts show on the cards (mock seed; the stack seed uses the same names).
const NAME = {
  1: process.env.E2E_STUDENT1_NAME ?? 'Demo Student',
  2: process.env.E2E_STUDENT2_NAME ?? 'Demo Student 2',
  3: process.env.E2E_STUDENT3_NAME ?? 'Demo Student 3',
} as const;

async function createProject(page: Page, title: string) {
  await page.getByRole('link', { name: 'New project' }).last().click();
  await expect(page.getByRole('heading', { name: 'Create project' })).toBeVisible();
  await page.getByLabel(/Project title/).fill(title);
  await page.getByLabel(/Course name/).fill('SE 302');
  await page.getByLabel(/Minimum team size/).fill('2');
  await page.getByLabel(/Maximum team size/).fill('4');
  await page.getByLabel(/Profile lock date and time/).fill(lockDateInput());
  await page.getByRole('switch', { name: 'Students can send teammate requests' }).check();
  await page.getByLabel(/Maximum requests per student/).fill('2');
  await page
    .getByLabel('Paste email addresses')
    .fill([1, 2, 3, 4].map((n) => student(n as 1 | 2 | 3 | 4)).join('\n'));
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByText('Project created')).toBeVisible();
  await expect(page.getByText('4 students added.')).toBeVisible();
}

/** Student 1 saves a complete profile (free Monday 09:00, like the other demo students). */
async function completeProfile(page: Page) {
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

/** From the student home: the project's card, then Find Teammates. */
async function openTeammates(page: Page, title: string) {
  await navigate(page, 'My projects');
  await page
    .getByRole('region', { name: title })
    .getByRole('button', { name: 'Open project' })
    .click();
  await expect(page.getByRole('heading', { name: 'Find teammates', level: 1 })).toBeVisible();
}

/** The newest notification in the bell's list. */
async function expectNotification(page: Page, text: string) {
  await page.getByRole('button', { name: /unread notification/ }).click();
  const dropdown = page.locator('.mantine-Popover-dropdown');
  await expect(dropdown.locator('p').first()).toHaveText(text);
  await page.keyboard.press('Escape');
}

const links = (page: Page) => page.locator('.ek-teammates-links strong');
const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });

test('E2E-4 Teammate request at the maximum', async ({ page }, testInfo) => {
  const title = `E2E-4 Teammates ${testInfo.project.name} ${Date.now().toString(36)}`;

  // Setup: requests on, at most 2 links, students 1 – 4 on the class list.
  await logIn(page, INSTRUCTOR);
  await expect(page).toHaveURL(/\/instructor$/);
  await createProject(page, title);

  // 1. Student 1 sends a request to student 2: pending, one of my two links.
  await switchTo(page, student(1));
  await expect(page).toHaveURL(/\/student$/);
  await completeProfile(page);
  await openTeammates(page, title);
  await page.getByRole('button', { name: `Send request to ${NAME[2]}`, exact: true }).click();
  await expect(card(page, NAME[2]).getByText('Pending')).toBeVisible();
  await expect(links(page)).toHaveText('1 of 2');

  // After 1: student 2 has an in-app notification. 2. Student 2 accepts.
  await switchTo(page, student(2));
  await expectNotification(page, 'You received a teammate request');
  await openTeammates(page, title);
  await page.getByRole('tab', { name: 'Requests' }).click();
  await page
    .getByRole('button', { name: `Accept the request from ${NAME[1]}`, exact: true })
    .click();
  await expect(
    page.getByRole('list', { name: 'Linked teammates' }).getByText(NAME[1]),
  ).toBeVisible();

  // After 2: student 1 is told, and the accepted request counts as a link.
  await switchTo(page, student(1));
  await expectNotification(page, 'Your teammate request was accepted');
  await openTeammates(page, title);
  await expect(card(page, NAME[2]).getByText('Accepted')).toBeVisible();
  await expect(links(page)).toHaveText('1 of 2');

  // 3. Student 1 sends a request to student 3: now at 2 of 2, no more Send buttons.
  await page.getByRole('button', { name: `Send request to ${NAME[3]}`, exact: true }).click();
  await expect(card(page, NAME[3]).getByText('Pending')).toBeVisible();
  await expect(links(page)).toHaveText('2 of 2');
  await expect(page.getByRole('button', { name: /^Send request to/ })).toHaveCount(0);

  // 4. Student 4 tries to send a request to student 1: refused with the fixed text (5c), and
  //    student 1's link count is shown nowhere (REQ-20).
  await switchTo(page, student(4));
  await openTeammates(page, title);
  await expect(card(page, NAME[1])).not.toContainText(/\d+ (of|\/) \d+|link|maximum|full/i);
  await page.getByRole('button', { name: `Send request to ${NAME[1]}`, exact: true }).click();
  await expect(
    card(page, NAME[1]).getByText('This student cannot accept more requests'),
  ).toBeVisible();
  await expect(card(page, NAME[1])).not.toContainText(/\d+ (of|\/) \d+|link/i);
  await expect(links(page)).toHaveText('0 of 2'); // only student 4's own count
});
