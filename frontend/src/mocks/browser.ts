import { setupWorker } from 'msw/browser';
import { handlers } from './handlers';
import { parseMockRole, resetMockDb } from './db';

/** Starts the mock server in the browser (service worker in public/mockServiceWorker.js). */
export async function startMocks(): Promise<void> {
  resetMockDb(parseMockRole(import.meta.env.VITE_MOCK_ROLE));
  const worker = setupWorker(...handlers);
  await worker.start({
    onUnhandledRequest: 'warn', // an API call without a mock handler is logged in the console
    quiet: false,
  });
}
