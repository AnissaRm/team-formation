import { expect, test, type Page } from '@playwright/test';
import { logIn, target } from './support';

// E2E-2 Complete the profile (REQ-8, REQ-9, REQ-10, REQ-11, REL-3). docs/test-plan.md §3.
// Runs in English and in Turkish (USE-1), at 1280 px and at 360 px (USE-2).

const STUDENT = process.env.E2E_STUDENT ?? 'demo.student1@std.medipol.edu.tr';

const TEXT = {
  en: {
    myProfile: 'My profile',
    myProjects: 'My projects',
    projectsTitle: 'Your projects',
    selectSkill: /^Select( skill)?$/, // the short label is used at 360 px
    skills: /^Skills/,
    intermediate: 'Intermediate',
    experienceNo: 'No',
    monday9: 'Monday 09:00',
    tuesday10: 'Tuesday 10:00',
    preferences: 'Working preferences',
    save: /^Save( profile)?$/,
    saved: 'Profile saved',
    unsaved: /^(You have unsaved changes|Unsaved changes)$/,
    removePython: 'Remove Python',
    skillsMissing: 'Add at least one skill with a level.',
    nothingSaved: 'Some sections need your attention. Nothing was saved.',
    hours: (n: number) => `${n} h`,
  },
  tr: {
    myProfile: 'Profilim',
    myProjects: 'Projelerim',
    projectsTitle: 'Projeleriniz',
    selectSkill: /^(Beceri seçin|Seçin)$/,
    skills: /^Beceriler/,
    intermediate: 'Orta',
    experienceNo: 'Hayır',
    monday9: 'Pazartesi 09:00',
    tuesday10: 'Salı 10:00',
    preferences: 'Çalışma tercihleri',
    save: /^(Profili kaydet|Kaydet)$/,
    saved: 'Profil kaydedildi',
    unsaved: /^(Kaydedilmemiş değişiklikleriniz var|Kaydedilmemiş değişiklikler)$/,
    removePython: 'Python becerisini kaldır',
    skillsMissing: 'Seviyesiyle birlikte en az bir beceri ekleyin.',
    nothingSaved: 'Bazı bölümlere bakmanız gerekiyor. Hiçbir şey kaydedilmedi.',
    hours: (n: number) => `${n} sa.`,
  },
} as const;

type Lang = keyof typeof TEXT;

/** Clicks a main-navigation link; at 360 px the links sit in the side menu behind the burger. */
async function navigate(page: Page, name: string) {
  const burger = page.getByRole('button', { name: /Open menu|Menüyü aç/ });
  if (await burger.isVisible()) {
    await burger.click();
    await page.locator('.mantine-AppShell-navbar').getByRole('link', { name, exact: true }).click();
  } else {
    await page.getByRole('banner').getByRole('link', { name, exact: true }).click();
  }
}

async function openProfile(page: Page, t: (typeof TEXT)[Lang]) {
  await navigate(page, t.myProfile);
  await expect(page.getByRole('button', { name: t.save })).toBeVisible();
}

for (const lang of ['en', 'tr'] as const) {
  test(`E2E-2 Complete the profile (${lang})`, async ({ page }) => {
    const t = TEXT[lang];

    // 1. Log in as a student with no profile. The account's language applies at login, so the
    //    Turkish run switches with the header EN | TR afterwards (saved with PATCH /auth/me).
    await logIn(page, STUDENT);
    await expect(page).toHaveURL(/\/student$/);
    if (lang === 'tr')
      await page.getByRole('banner').locator('label').filter({ hasText: /^TR$/ }).click();
    await expect(page.getByRole('heading', { name: t.projectsTitle })).toBeVisible();
    await openProfile(page, t);

    // 2. Skills with levels (only from the shared list), preferred roles, experience, preferences
    await page.getByRole('combobox', { name: t.selectSkill }).click();
    await page.getByRole('option', { name: 'Python', exact: true }).click();
    const skills = page.getByRole('region', { name: t.skills });
    await skills.getByRole('radio', { name: t.intermediate }).click();
    await page.getByRole('checkbox', { name: 'Tester' }).click();
    await page.getByRole('radio', { name: t.experienceNo, exact: true }).click();
    await page.getByRole('textbox', { name: t.preferences }).fill('Campus, after 16:00');

    // 3. Availability grid
    await page.getByRole('button', { name: t.monday9 }).click();
    await page.getByRole('button', { name: t.tuesday10 }).click();
    await expect(page.getByText(t.hours(2), { exact: true })).toBeVisible();
    await expect(page.getByText(t.unsaved)).toBeVisible();

    // 4. Save
    await page.getByRole('button', { name: t.save }).click();
    await expect(page.getByText(t.saved)).toBeVisible();
    await expect(page.getByText(t.unsaved)).toHaveCount(0);

    // 5. Reload: the saved values are shown (REL-3). The mock server forgets everything on a
    //    browser reload, so on the mock the page is left and opened again (a new GET /profile).
    if (target === 'stack') await page.reload();
    else {
      await navigate(page, t.myProjects);
      await expect(page).toHaveURL(/\/student$/);
      await openProfile(page, t);
    }
    await expect(skills.getByRole('radio', { name: t.intermediate })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: 'Tester' })).toBeChecked();
    await expect(page.getByRole('radio', { name: t.experienceNo, exact: true })).toBeChecked();
    await expect(page.getByRole('button', { name: t.monday9 })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByRole('button', { name: t.tuesday10 })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByText(t.hours(2), { exact: true })).toBeVisible();

    // 6. Clear one required field and save: nothing is saved and the missing field is named
    await page.getByRole('button', { name: t.removePython }).click();
    await page.getByRole('button', { name: t.save }).click();
    await expect(skills.getByText(t.skillsMissing)).toBeVisible();
    await expect(page.getByText(t.nothingSaved)).toBeVisible();
    await expect(page.getByText(t.unsaved)).toBeVisible();
  });
}
