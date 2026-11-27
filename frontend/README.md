# Front end

React 19 + TypeScript (strict) + Vite, Mantine (D15), React Router, TanStack Query, React Hook Form + Zod,
react-i18next, Vitest + Testing Library, MSW. It talks only to the REST API under `/api/v1`.

## Run it

```
cd frontend
npm install
npm run dev:mock     # no back end needed: the MSW mock server answers the API
npm run dev          # against the real back end (proxy /api -> http://localhost:8000)
```

`npm run dev:mock` opens http://localhost:5173 already logged in as a student. Change who you are in
`.env.mock.local` (not committed): `VITE_MOCK_ROLE=instructor` or `none` (start logged out).
The mock state lives in memory and resets when the page reloads.

Mock login rules: a `@std.medipol.edu.tr` email logs in as a student, `@medipol.edu.tr` as an instructor,
password `wrong` gives INVALID_CREDENTIALS, an email starting `unverified@` gives ACCOUNT_NOT_VERIFIED.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run api:generate` | Writes `src/api/schema.d.ts` from `../docs/api/openapi.yaml`. Runs by itself before dev, test, build and typecheck. The file is generated and not committed. |
| `npm run lint` · `npm run format` · `npm run format:check` | ESLint · Prettier (write) · Prettier (check) |
| `npm run typecheck` | `tsc -b` |
| `npm test` · `npm run test:watch` | Vitest |
| `npm run build` | Typecheck and production build |

CI (`.github/workflows/frontend.yml`) runs: install, generate, lint, format check, typecheck, test, build.

## Folders

```
src/api/            client generated from the contract (Safa)
src/app/            router, providers, layout, guards, shared states (Safa)
src/components/     shared UI components and tokens (Lina)
src/features/…      one folder per feature (Lina: student, auth · Safa: instructor, notifications)
src/i18n/{en,tr}/   one JSON file per feature
src/mocks/          MSW handlers and in-memory data
```

## Rules in code

**Calling the server.** Only through `src/api`. Never write a URL or a response type by hand.

```ts
import { client, unwrap } from '../api';
const skills = await unwrap(client.GET('/skills'));                       // body, or throws ApiError
const user = await unwrap(client.PATCH('/auth/me', { body: { language: 'tr' } }));
```

- `X-Requested-With: fetch` and the session cookie are added for you.
- `unwrapWithStatus` also returns the HTTP status (201 created vs 200 already existed); `unwrapEmpty` is for 204/202.
- Calls that need an `Idempotency-Key` (POST /projects, POST …/teams/changes) will not compile without it.
  Use `const [key, renewKey] = useIdempotencyKey()` when the form or preview opens.
- If a type you need is missing, the contract is missing something: follow "Changing a contract".

**Errors.** Every failure throws `ApiError { status, code, details, fields }`.
`errorMessage(error)` returns the translated sentence (`errors.<CODE>`, with `details` filling placeholders).
`fieldErrorMessages(error)` gives the 422 `fields` as messages for the inputs.
`NETWORK_ERROR` and `UNEXPECTED_ERROR` are added by the client for failures outside the contract.
A server or network failure shows one toast automatically; business errors (403, 404, 409, 422) are yours to show.
`NOT_AUTHENTICATED` anywhere sends the person to `/login`.

**Every query has three states** (USE-5). Use `<QueryBoundary query={…} isEmpty={…} emptyMessage={…}>`.

**Texts.** No literal strings in components: `t('feature.screen.element')`. Your files are
`src/i18n/en/<feature>.json` and `src/i18n/tr/<feature>.json`; the content is placed under the key `<feature>`
automatically, so you never edit a shared file.

**Dates.** The API sends UTC; show Istanbul time with `formatDateTime(iso)` and convert `datetime-local`
inputs with `istanbulInputToUtc` / `utcToIstanbulInput` (`src/i18n/format.ts`).

**Server data.** After a successful save, refetch and show what the server returned (REL-3).
Buttons that send a command are disabled while the request runs (REL-2).

## Add a screen

1. Build the page in `src/features/<feature>/`.
2. In `src/app/router.tsx` replace the route's `placeholder(...)` element with your page.
3. Copy the structure of `src/app/dev/SamplePage.tsx` (open it at `/dev/sample` in development).

## Add a mock for your endpoints

Add handlers to `src/mocks/handlers.ts` and fixtures to `src/mocks/db.ts`, typed with
`components['schemas'][…]`, so a contract change breaks the build. The same handlers serve
`npm run dev:mock` and the tests (`renderApp(path, { role })` in `src/test/utils.tsx`).
Mock mode logs every API call that has no handler in the browser console.
