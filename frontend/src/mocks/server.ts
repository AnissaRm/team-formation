import { setupServer } from 'msw/node';
import { handlers } from './handlers';

/** Same handlers for Vitest (Node). Started in src/test/setup.ts. */
export const server = setupServer(...handlers);
