/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "true" starts the MSW mock server instead of calling the real back end. */
  readonly VITE_USE_MOCKS?: string;
  /** Mock session at start-up: student | instructor | none. Only used with mocks. */
  readonly VITE_MOCK_ROLE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
