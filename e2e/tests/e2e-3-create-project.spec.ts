import { expect, test, type Page } from '@playwright/test';
import { lockDateInput, logIn, logInHere, logOut } from './support';

// E2E-3 Create a project with a pasted class list (REQ-30, REQ-31, REQ-32, REQ-36, REQ-39, REQ-6).
// docs/test-plan.md §3. Runs at 1280 px and at 360 px (USE-2).
//
// Mock: the instructor logs out and the student logs in inside the same page (no reload), so the
// mock server keeps the new project; the mock notifies an added student, visible to that address
// only. Stack: the same steps against the seeded accounts; the title is unique per run.

const INSTRUCTOR = process.env.E2E_INSTRUCTOR ?? 'demo.instructor@medipol.edu.tr';
const STUDENT = process.env.E2E_STUDENT ?? 'demo.student1@std.medipol.edu.tr';

async function pick(page: Page, combobox: string, option: string) {
  await page.getByRole('combobox', { name: combobox }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}

test('E2E-3 Create a project with a pasted class list', async ({ page }, testInfo) => {
  const title = `E2E-3 Library App ${testInfo.project.name} ${Date.now().toString(36)}`;

  // 1. Log in as the instructor.
  await logIn(page, INSTRUCTOR);
  await expect(page).toHaveURL(/\/instructor$/);

  // 2. Create a project: title, course, team size, required skills, preferred roles, lock date.
  await page.getByRole('link', { name: 'New project' }).last().click();
  await expect(page.getByRole('heading', { name: 'Create project' })).toBeVisible();
  await page.getByLabel(/Project title/).fill(title);
  await page.getByLabel(/Course name/).fill('CS 240');
  // 4 (entered here): the minimum is larger than the maximum.
  await page.getByLabel(/Minimum team size/).fill('5');
  await page.getByLabel(/Maximum team size/).fill('4');
  await page.getByRole('button', { name: 'Add a required skill' }).click();
  await pick(page, 'Skill 1', 'SQL');
  await page.getByRole('button', { name: 'Add a preferred role' }).click();
  await pick(page, 'Role 1', 'Tester');
  await page.getByLabel(/Profile lock date and time/).fill(lockDateInput());

  // 3. Paste a class list with the student, one invalid address and one duplicate.
  await page
    .getByLabel('Paste email addresses')
    .fill(`${STUDENT}\nteacher@gmail.com\n${STUDENT.toUpperCase()}`);
  await expect(page.getByText('1 student address ready to add.', { exact: false })).toBeVisible();

  // 4. Save: nothing is saved and both team-size fields are marked.
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByLabel(/Minimum team size/)).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByLabel(/Maximum team size/)).toHaveAttribute('aria-invalid', 'true');
  await expect(
    page.getByText('The minimum team size cannot be larger than the maximum.').first(),
  ).toBeVisible();
  await expect(page.getByText('Project created')).toBeHidden();

  // 5. Correct it and save.
  await page.getByLabel(/Minimum team size/).fill('3');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByText('Project created')).toBeVisible();

  // After 3: the server's numbers. The duplicate is added once, the invalid one is listed.
  const step = page.getByRole('region', { name: 'Pasted and single addresses' });
  await expect(step.getByText('1 student added.')).toBeVisible();
  await expect(step.getByText('1 address was a duplicate and was added only once.')).toBeVisible();
  await expect(step.getByRole('list', { name: 'Addresses not added' })).toContainText(
    'teacher@gmail.com',
  );

  // After 5: the project exists once.
  await page.getByRole('link', { name: 'Back to dashboard' }).click();
  await expect(page.getByRole('region', { name: title })).toHaveCount(1);

  // 6. Log in as the student: the project is in their list (REQ-6, REQ-32) and they were
  //    notified in-app (REQ-39); the newest notification comes first.
  await logOut(page);
  await logInHere(page, STUDENT);
  await expect(page).toHaveURL(/\/student$/);
  await expect(page.getByRole('region', { name: title })).toBeVisible();
  await page.getByRole('button', { name: /unread notification/ }).click();
  const dropdown = page.locator('.mantine-Popover-dropdown');
  await expect(dropdown.getByText(/^You were added to a project$/).first()).toBeVisible();
  await expect(dropdown.locator('p').first()).toHaveText('You were added to a project');
});
