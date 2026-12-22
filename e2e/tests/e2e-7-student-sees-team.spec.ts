import { expect, test, type Page } from '@playwright/test';
import {
  GENERATION_TIMEOUT,
  createProject,
  logIn,
  passLockDate,
  readTeams,
  setLanguage,
  switchTo,
  target,
} from './support';

// E2E-7 Student sees the published team (REQ-27, REQ-28, REQ-65, SEC-3, SEC-4).
// docs/test-plan.md §3. Runs at 1280 px and at 360 px (USE-2), in English and in Turkish (USE-1).
//
// "Continues from E2E-6": every test starts from an empty mock server, so the setup repeats
// E2E-6's instructor steps without its checks: project, lock date passed, teams generated,
// student 1 moved to Team 2, published. The mock builds team 1 = students 1, 3, 5 and team 2 =
// 2, 4, 6; after the move Team 2 = 2, 4, 6, 1 and Team 1 = 3, 5. So student 2 is in student 1's
// team, and the student from another team is student 3 (test plan §3). On the stack the engine
// decides the teams, so publishTeams() reads them from the page and moves student 1 to the other
// team; every demo student has an account there. Student 1 needs a complete profile (E2E-5 saves it).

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
    team: 'Team',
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
    team: 'Takım',
    status: 'Takım yayınlandı',
    skills: 'Beceriler',
    level: /· (Başlangıç|Orta|İleri)$/,
    noSkills: /Beceri veya rol/,
    sharedHours: 'Hepinizin boş olduğu saatler',
    hours: /^Haftada \d+ sa\.$|^\d+ sa\.$/,
  },
} as const;

type Lang = keyof typeof TEXT;

/** The shared role list (backend/scripts/seed.py, D8). */
const ROLE =
  /^(Team Leader|Database Administrator|UI Designer|Front-End Developer|Back-End Developer|Tester)/;

/** E2E-6's instructor steps, without its checks. Returns the published teams. */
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
  await expect(page).toHaveURL(/\/teams$/, { timeout: GENERATION_TIMEOUT });

  // Student 1 to the other team, as in E2E-6.
  await page.getByRole('link', { name: 'Edit teams' }).click();
  const team = (n: number) => page.getByRole('region', { name: `Team ${n}`, exact: true });
  const teams = await readTeams(page);
  const from = teams[1].some((s) => s.n === 1) ? 1 : 2;
  const to = from === 1 ? 2 : 1;
  const student1 = teams[from].find((s) => s.n === 1)!;
  await team(from).getByRole('button', { name: student1.name }).click();
  await team(to)
    .getByRole('button', { name: `Move ${student1.name} to Team ${to}` })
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
  return {
    mine: { number: to, students: [...teams[to], student1] },
    other: { number: from, students: teams[from].filter((s) => s.n !== 1) },
  };
}

/** Signed in as a student: the "teams published" notification in the bell opens My Team. */
async function openTeamFromNotification(page: Page, lang: Lang) {
  const t = TEXT[lang];
  await setLanguage(page, lang);
  await page.getByRole('button', { name: t.bell }).click();
  // The newest one: on the stack the accounts also have those of earlier runs.
  await page.getByRole('link', { name: t.published }).first().click();
  await expect(page).toHaveURL(/\/student\/projects\/[^/]+\/team$/);
  await expect(page.getByText(t.status)).toBeVisible();
}

/** The team card: a region named by its heading ("Team 2"). */
const teamCard = (page: Page, name: string) => page.getByRole('region', { name, exact: true });

for (const lang of ['en', 'tr'] as const) {
  test(`E2E-7 Student sees the published team (${lang})`, async ({ page }, testInfo) => {
    const t = TEXT[lang];
    const title = `E2E-7 ${lang} ${testInfo.project.name} ${Date.now().toString(36)}`;
    const { mine: myTeam, other } = await publishTeams(page, title);
    const teammates = myTeam.students.filter((s) => s.n !== 1);
    const withStudent2 = teammates.some((s) => s.n === 2); // always on the mock
    if (target === 'mock') expect(withStudent2).toBe(true);

    // 1 – 2. Student 1 opens the notification, then My Team.
    await switchTo(page, STUDENTS[0]);
    await openTeamFromNotification(page, lang);
    await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
    const mine = teamCard(page, `${t.team} ${myTeam.number}`);
    await expect(mine.getByRole('heading', { name: `${t.team} ${myTeam.number}` })).toBeVisible();

    // After 2: teammates' names, skills with levels, preferred roles and emails (REQ-28, SEC-4).
    if (withStudent2) await expect(mine.getByText(STUDENT2_NAME)).toBeVisible();
    if (target === 'mock') await expect(mine.getByText(STUDENT2_ROLE)).toBeVisible();
    else await expect(mine.getByText(ROLE).first()).toBeVisible();
    for (const { n, name } of teammates) {
      await expect(mine.getByText(STUDENTS[n - 1]).first()).toBeVisible();
      if (target === 'stack') await expect(mine.getByText(name).first()).toBeVisible();
    }
    await expect(mine.getByText(t.skills).first()).toBeVisible();
    await expect(mine.getByText(t.level).first()).toBeVisible();
    // Without a profile (mock: student 6, who has no account yet, so the email replaces the name):
    // a neutral line.
    if (target === 'mock' || teammates.some((s) => s.incomplete))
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
    await setLanguage(page, 'en');
    // On the mock only students 1 – 4 can log in; on the stack all six can.
    const viewer = other.students.find((s) => target === 'stack' || s.n <= 4)!;
    await switchTo(page, STUDENTS[viewer.n - 1]);
    await openTeamFromNotification(page, lang);
    await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
    const theirs = teamCard(page, `${t.team} ${other.number}`);
    await expect(theirs.getByRole('heading', { name: `${t.team} ${other.number}` })).toBeVisible();
    for (const { n } of other.students)
      await expect(theirs.getByText(STUDENTS[n - 1]).first()).toBeVisible();
    // After 3: the first team's emails are not visible (SEC-4).
    for (const { n } of myTeam.students)
      await expect(page.getByText(STUDENTS[n - 1])).toHaveCount(0);
    if (withStudent2) await expect(page.getByText(STUDENT2_NAME)).toHaveCount(0);
    await setLanguage(page, 'en'); // the account keeps its language: leave it as the next run expects
  });
}
