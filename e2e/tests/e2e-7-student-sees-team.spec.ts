import { expect, test, type Page } from '@playwright/test';
import { createProject, logIn, passLockDate, switchTo } from './support';

// E2E-7 Student sees the published team (REQ-27, REQ-28, REQ-65, SEC-3, SEC-4).
// docs/test-plan.md §3. Runs at 1280 px and at 360 px (USE-2), in English and in Turkish (USE-1).
//
// "Continues from E2E-6": every test starts from an empty mock server, so the setup repeats
// E2E-6's instructor steps without its checks: project, lock date passed, teams generated,
// student 1 moved to Team 2, published. The mock builds team 1 = students 1, 3, 5 and team 2 =
// 2, 4, 6; after the move Team 2 = 2, 4, 6, 1 and Team 1 = 3, 5. So student 2 is in student 1's
// team, and the student from another team is student 3 (test plan §3). On the server the engine
// decides the teams; see e2e/README.md.

const INSTRUCTOR = process.env.E2E_INSTRUCTOR ?? 'demo.instructor@medipol.edu.tr';
const STUDENTS = [1, 2, 3, 4, 5, 6].map(
  (n) => process.env[`E2E_STUDENT${n}`] ?? `demo.student${n}@std.medipol.edu.tr`,
);
const STUDENT2_NAME = process.env.E2E_STUDENT2_NAME ?? 'Demo Student 2';
// A preferred role of student 2's profile (the mock's: Front-End Developer).
const STUDENT2_ROLE = process.env.E2E_STUDENT2_ROLE ?? 'Front-End Developer';

const TEXT = {
  en: {
    bell: /^\d+ unread notifications?$/,
    published: 'Teams were published',
    team: 'Team 2',
    otherTeam: 'Team 1',
    status: 'Team published',
    skills: 'Skills',
    level: /· (Beginner|Intermediate|Advanced)$/,
    noSkills: 'No skills or roles listed',
    sharedHours: "When you're all free",
    hours: /^\d+ h( a week)?$/,
  },
  tr: {
    bell: /^\d+ okunmamış bildirim$/,
    published: 'Takımlar yayınlandı',
    team: 'Takım 2',
    otherTeam: 'Takım 1',
    status: 'Takım yayınlandı',
    skills: 'Beceriler',
    level: /· (Başlangıç|Orta|İleri)$/,
    noSkills: /Beceri veya rol/,
    sharedHours: 'Hepinizin boş olduğu saatler',
    hours: /^Haftada \d+ sa\.$|^\d+ sa\.$/,
  },
} as const;

type Lang = keyof typeof TEXT;

/** E2E-6's instructor steps, without its checks. */
async function publishTeams(page: Page, title: string) {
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
  await expect(page).toHaveURL(/\/teams$/, { timeout: 30_000 });

  // Student 1 to Team 2, as in E2E-6.
  await page.getByRole('link', { name: 'Edit teams' }).click();
  const team = (n: number) => page.getByRole('region', { name: `Team ${n}`, exact: true });
  await team(1)
    .getByRole('button', { name: new RegExp(`^${STUDENTS[0].replace(/\./g, '\\.')}`) })
    .click();
  await team(2)
    .getByRole('button', { name: `Move ${STUDENTS[0]} to Team 2` })
    .click();
  await page
    .getByRole('checkbox', { name: "I've reviewed the warnings and want to save this change." })
    .check();
  await page.getByRole('button', { name: 'Save change' }).click();
  await expect(page.getByText(/^Change saved\./)).toBeVisible();

  await page.getByRole('link', { name: 'Back to teams' }).click();
  await page.getByRole('link', { name: 'Approve and publish' }).click();
  await page
    .getByRole('checkbox', {
      name: /^I've reviewed the (\d+ warnings|warning) and want to publish/,
    })
    .check();
  await page.getByRole('button', { name: 'Publish teams' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.getByText('Published · students can see their team')).toBeVisible();
}

/** Signed in as a student: the "teams published" notification in the bell opens My Team. */
async function openTeamFromNotification(page: Page, lang: Lang) {
  const t = TEXT[lang];
  if (lang === 'tr') await page.getByRole('banner').getByText('TR', { exact: true }).click();
  await page.getByRole('button', { name: t.bell }).click();
  await page.getByRole('link', { name: t.published }).click();
  await expect(page).toHaveURL(/\/student\/projects\/[^/]+\/team$/);
  await expect(page.getByText(t.status)).toBeVisible();
}

/** The team card: a region named by its heading ("Team 2"). */
const teamCard = (page: Page, name: string) => page.getByRole('region', { name, exact: true });

for (const lang of ['en', 'tr'] as const) {
  test(`E2E-7 Student sees the published team (${lang})`, async ({ page }, testInfo) => {
    const t = TEXT[lang];
    const title = `E2E-7 ${lang} ${testInfo.project.name} ${Date.now().toString(36)}`;
    await publishTeams(page, title);

    // 1 – 2. Student 1 opens the notification, then My Team.
    await switchTo(page, STUDENTS[0]);
    await openTeamFromNotification(page, lang);
    await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
    const mine = teamCard(page, t.team);
    await expect(mine.getByRole('heading', { name: t.team })).toBeVisible();

    // After 2: teammates' names, skills with levels, preferred roles and emails (REQ-28, SEC-4).
    await expect(mine.getByText(STUDENT2_NAME)).toBeVisible();
    await expect(mine.getByText(STUDENT2_ROLE)).toBeVisible();
    for (const n of [2, 4, 6]) await expect(mine.getByText(STUDENTS[n - 1]).first()).toBeVisible();
    await expect(mine.getByText(t.skills).first()).toBeVisible();
    await expect(mine.getByText(t.level).first()).toBeVisible();
    // Student 6 has no account yet: the email in place of the name, and a neutral line.
    await expect(mine.getByText(t.noSkills).first()).toBeVisible();
    // ... plus the team's shared hours.
    await expect(mine.getByText(t.sharedHours)).toBeVisible();
    await expect(mine.getByText(t.hours)).toBeVisible();
    // No experience, explanation, gap analysis or score (REQ-28, SEC-3).
    await expect(page.getByText(/experience|deneyim/i)).toHaveCount(0);
    await expect(page.getByText(/Required skill|Preferred role ·|Gerekli beceri/)).toHaveCount(0);
    await expect(page.getByText(/Covered|Weak|Missing|Not met|score|%/)).toHaveCount(0);
    await expect(page.getByText(/Incomplete|Eksik/)).toHaveCount(0);

    // 3. A student from the other team opens My Team. (Back to English first: the shared log-in
    //    steps are in English.)
    if (lang === 'tr') await page.getByRole('banner').getByText('EN', { exact: true }).click();
    await switchTo(page, STUDENTS[2]);
    await openTeamFromNotification(page, lang);
    const theirs = teamCard(page, t.otherTeam);
    await expect(theirs.getByRole('heading', { name: t.otherTeam })).toBeVisible();
    await expect(theirs.getByText(STUDENTS[4]).first()).toBeVisible();
    // After 3: the first team's emails are not visible (SEC-4).
    for (const n of [1, 2, 4, 6]) await expect(page.getByText(STUDENTS[n - 1])).toHaveCount(0);
    await expect(page.getByText(STUDENT2_NAME)).toHaveCount(0);
  });
}
