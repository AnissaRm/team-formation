import { expect, test } from '@playwright/test';
import { logIn, PASSWORD, target, uniqueEmail, verificationLink } from './support';

// E2E-1 Register and log in (REQ-1, REQ-2, REQ-3, REQ-6). docs/test-plan.md §3.
// On the real server this scenario is checked once by hand with a real @std inbox (test plan §2).

async function register(page: import('@playwright/test').Page, name: string, email: string) {
  await page.goto('/');
  // Logged out, the app sends the person to Log In, which links to Register.
  await page
    .getByRole('link', { name: /Register|Create an account|Sign up/ })
    .first()
    .click();
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
  await page.getByLabel('Full name').fill(name);
  await page.getByLabel('University email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
}

test.describe('E2E-1 Register and log in', () => {
  test('a student registers, verifies the email and sees the student home', async ({
    page,
  }, info) => {
    const email = uniqueEmail('std.medipol.edu.tr', `s-${info.project.name}`);

    // 1. Register: confirmation that a link was sent
    await register(page, 'E2E Student', email);
    await expect(page.getByRole('heading', { name: 'Check your inbox' })).toBeVisible();
    await expect(page.getByText(`We sent a verification link to ${email}.`)).toBeVisible();

    // ... and the account cannot log in yet (the mock has no memory of registrations)
    if (target === 'stack') {
      await logIn(page, email);
      await expect(page.getByText(/not verified yet/)).toBeVisible();
    }

    // 2. Open the verification link: the account is active and Log In comes next
    await page.goto(await verificationLink(page, email));
    await expect(page.getByRole('heading', { name: 'Your email is verified' })).toBeVisible();
    await page.getByRole('button', { name: 'Log in to continue' }).click();
    await expect(page).toHaveURL(/\/login$/);

    // 3. Log in: student home with the project list (or "no projects")
    await logIn(page, email);
    await expect(page).toHaveURL(/\/student$/);
    await expect(page.getByRole('heading', { name: 'Your projects' })).toBeVisible();
  });

  test('an instructor registers with @medipol.edu.tr and gets the instructor home', async ({
    page,
  }, info) => {
    const email = uniqueEmail('medipol.edu.tr', `i-${info.project.name}`);

    // 4. Same steps with an instructor address: the role comes from the domain only
    await register(page, 'E2E Instructor', email);
    await expect(page.getByRole('heading', { name: 'Check your inbox' })).toBeVisible();
    await page.goto(await verificationLink(page, email));
    await expect(page.getByRole('heading', { name: 'Your email is verified' })).toBeVisible();

    await logIn(page, email);
    await expect(page).toHaveURL(/\/instructor$/);
    await expect(page.getByRole('heading', { name: 'Projects', level: 1 })).toBeVisible();
    await expect(page.getByRole('main').getByRole('link', { name: 'New project' })).toBeVisible();
  });

  test('a non-Medipol address is refused under the email field (REQ-2)', async ({ page }) => {
    await register(page, 'Outsider', `e2e-${Date.now()}@gmail.com`);
    await expect(page.getByText(/Use your Medipol University email/)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Check your inbox' })).toHaveCount(0);
  });
});
