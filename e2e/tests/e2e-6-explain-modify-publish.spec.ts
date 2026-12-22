import { expect, test, type Page } from '@playwright/test';
import {
  GENERATION_TIMEOUT,
  createProject,
  logIn,
  passLockDate,
  readTeams,
  target,
} from './support';

// E2E-6 Explanation, modify, publish (REQ-55 – REQ-58, REQ-60, REQ-61, REQ-64 – REQ-66).
// docs/test-plan.md §3. Runs at 1280 px and at 360 px (USE-2).
//
// "Continues from E2E-5": on the mock every test starts from an empty mock server, so the setup
// repeats E2E-5's instructor steps (project, lock date passed, teams generated) without its
// student checks. The mock builds 2 teams of 3: team 1 = students 1, 3, 5; team 2 = 2, 4, 6;
// team 2 misses the preferred role and has 2 shared hours against a minimum of 3. On the stack the
// engine decides, so the scenario reads the teams from the page (support.readTeams).

const INSTRUCTOR = process.env.E2E_INSTRUCTOR ?? 'demo.instructor@medipol.edu.tr';
const STUDENTS = [1, 2, 3, 4, 5, 6].map(
  (n) => process.env[`E2E_STUDENT${n}`] ?? `demo.student${n}@std.medipol.edu.tr`,
);

async function generateDraft(page: Page, title: string) {
  await logIn(page, INSTRUCTOR);
  await expect(page).toHaveURL(/\/instructor$/);
  const lockAt = await createProject(page, {
    title,
    emails: STUDENTS,
    minTeamSize: 2,
    maxTeamSize: 3,
    requiredSkill: 'SQL',
    preferredRole: 'Tester',
    minSharedHours: 3,
    lockInMinutes: 1, // stack: wait for a real lock date (support.passLockDate)
  });
  // Move the clock first: the dashboard then loads the project list again, now locked.
  await passLockDate(page, lockAt);
  await page.getByRole('link', { name: 'Back to dashboard' }).click();
  await page
    .getByRole('region', { name: title })
    .getByRole('link', { name: /^Generate teams/ })
    .click();
  await page
    .getByRole('region', { name: 'Generate teams' })
    .getByRole('button', { name: 'Generate teams' })
    .click();
  await expect(page).toHaveURL(/\/teams$/, { timeout: GENERATION_TIMEOUT });
}

test('E2E-6 Explanation, modify, publish', async ({ page }, testInfo) => {
  const title = `E2E-6 Teams ${testInfo.project.name} ${Date.now().toString(36)}`;
  await generateDraft(page, title);

  // 1. Open one team's explanation: a team that misses the preferred role, if there is one (on
  //    the mock always Team 2; on the stack it depends on the students' profiles).
  const rows = page
    .getByRole('table', { name: 'Teams and the status of each criterion' })
    .getByRole('row')
    .filter({ has: page.getByRole('cell') });
  await expect(rows).toHaveCount(2);
  const missesRole = await Promise.all(
    [0, 1].map(async (i) => (await rows.nth(i).locator('td').nth(3).innerText()) === 'Not met'),
  );
  const opened = missesRole[1] || !missesRole[0] ? 2 : 1;
  const roleMissing = missesRole[opened - 1];
  if (target === 'mock') expect(roleMissing).toBe(true);
  await page.getByRole('link', { name: `Team ${opened} details` }).click();
  await expect(page.getByRole('heading', { name: `Team ${opened}`, level: 2 })).toBeVisible();
  // After 1: each criterion separately, shared hours next to the minimum, the unmet role named,
  // no combined score.
  const criteria = page.getByRole('region', { name: 'Criteria' });
  await expect(criteria.getByText('Required skill · SQL')).toBeVisible();
  await expect(criteria.getByText('Preferred role · Tester')).toBeVisible();
  if (roleMissing) await expect(criteria.getByText(/^Tester needs 1 member\./)).toBeVisible();
  await expect(
    criteria.getByText(
      target === 'mock'
        ? 'The team shares 2 hours per week; the project minimum is 3.'
        : /^The team shares \d+ hours? per week; the project minimum is 3\.$/,
    ),
  ).toBeVisible();
  await expect(criteria.locator('li')).toHaveCount(3);
  await expect(page.getByText(/score|%/i)).toHaveCount(0);
  await expect(page.getByText(/criteria? met/)).toBeVisible();

  // 2. Move a student to another team; check the preview; save.
  await page.getByRole('link', { name: 'Edit teams' }).click();
  await expect(page.getByRole('heading', { name: 'Edit teams' })).toBeVisible();
  const team = (n: number) => page.getByRole('region', { name: `Team ${n}`, exact: true });
  const teams = await readTeams(page);
  const from = teams[1].some((s) => s.n === 1) ? 1 : 2;
  const to = from === 1 ? 2 : 1;
  const { name } = teams[from].find((s) => s.n === 1)!;
  await team(from).getByRole('button', { name }).click();
  await team(to)
    .getByRole('button', { name: `Move ${name} to Team ${to}` })
    .click();
  // After 2: the preview shows recalculated statuses and the size warning before saving.
  const preview = page.getByRole('region', { name: `If you move ${name} to Team ${to}` });
  await expect(preview.getByText('Preview, not saved')).toBeVisible();
  const after = preview.getByRole('region', { name: `Team ${to} after the change` });
  await expect(after.getByText('3 → 4 members')).toBeVisible();
  await expect(after.getByText('Too big')).toBeVisible();
  await expect(after.getByText(/Covered|Weak|Missing/).first()).toBeVisible();
  await page
    .getByRole('checkbox', { name: "I've reviewed the warnings and want to save this change." })
    .check();
  await page.getByRole('button', { name: 'Save change' }).click();
  await expect(page.getByText(/^Change saved\./)).toBeVisible();

  // 3. Publish, acknowledging the warnings.
  await page.getByRole('link', { name: 'Back to teams' }).click();
  await page.getByRole('link', { name: 'Approve and publish' }).click();
  await expect(page.getByRole('region', { name: 'Warnings' })).toBeVisible();
  const publish = page.getByRole('button', { name: 'Publish teams' });
  await expect(publish).toBeDisabled();
  await page
    .getByRole('checkbox', {
      name: /^I've reviewed the (\d+ warnings|warning) and want to publish/,
    })
    .check();
  await publish.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Publish', exact: true }).click();

  // After 3: all teams published at once; generate and compare are no longer available.
  await expect(page.getByText('Published · students can see their team')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Compare alternatives' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Regenerate' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Approve and publish' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Modify teams' })).toBeVisible();
  await page.getByRole('link', { name: `← ${title}` }).click();
  await expect(
    page.getByText('Teams are published. From now on they can only be changed in Modify teams.'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Generate teams' })).toHaveCount(0);
});
