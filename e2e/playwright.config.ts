import { defineConfig, devices } from '@playwright/test';

// End-to-end tests of the use-case flows (docs/test-plan.md §3). Owner: Safa.
//
// Two targets:
//   E2E_TARGET=mock (default until the auth and profile endpoints run on the test server):
//     starts the front end with the mock server (npm run dev:mock, logged out) on port 5174.
//   E2E_TARGET=stack: runs against an already running stack at E2E_BASE_URL
//     (back end + test database + built front end, test plan §2).
//
// Every scenario also runs at 360 × 740 (USE-2), as the "mobile" project.

const target = process.env.E2E_TARGET === 'stack' ? 'stack' : 'mock';
const MOCK_PORT = 5174;
const baseURL =
  target === 'stack'
    ? (process.env.E2E_BASE_URL ?? 'http://localhost:8000')
    : `http://localhost:${MOCK_PORT}`;

// CI and most machines use Playwright's own Chromium; E2E_CHROME points to another Chrome binary.
const launchOptions = process.env.E2E_CHROME ? { executablePath: process.env.E2E_CHROME } : {};

export default defineConfig({
  testDir: './tests',
  // On the stack, every run shares the seeded accounts (E2E-2 edits demo.student1's profile),
  // so the scenarios run one at a time there. The mock gives each page its own data.
  fullyParallel: target === 'mock',
  workers: target === 'stack' ? 1 : undefined,
  // On the stack, E2E-5 – 7 wait for a real lock date a few minutes ahead (support.passLockDate).
  timeout: target === 'stack' ? 10 * 60_000 : 30_000,
  // The deployed server answers more slowly than the mock in the page.
  expect: { timeout: target === 'stack' ? 15_000 : 5_000 },
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL,
    locale: 'en-GB',
    timezoneId: 'Europe/Istanbul',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions,
  },
  projects: [
    {
      name: 'desktop',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 800 },
      },
    },
    {
      name: 'mobile',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 360, height: 740 },
        isMobile: false,
      },
    },
  ],
  webServer:
    target === 'mock'
      ? {
          command: `npm run dev:mock -- --port ${MOCK_PORT} --strictPort`,
          cwd: '../frontend',
          url: baseURL,
          reuseExistingServer: !process.env.CI,
          env: { VITE_MOCK_ROLE: 'none' },
          timeout: 120_000,
        }
      : undefined,
});

export { target };
