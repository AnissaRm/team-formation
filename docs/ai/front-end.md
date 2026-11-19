# AI brief — front-end

Paste this block first in every AI session (step 1 of "Working with AI assistants" in the roadmap). Fill in the parts in <angle brackets>.

```
I am a front-end developer on the Intelligent University Team Formation System: React 18,
TypeScript strict, Vite, React Router, TanStack Query, React Hook Form + Zod, react-i18next,
Vitest + Testing Library. I own <folder> and build <screen> for <REQ ids>. Rules: call the
server only through the generated client in src/api (types come from our openapi.yaml, which
I will paste — never invent endpoints, fields or types); every string goes through t() with
keys <feature>.<screen>.<element>; map server error codes to errors.<CODE>; every query needs
loading, error-with-retry and empty states; disable command buttons while pending; after a
save, refetch and show server data; must work at 360 px width and in English and Turkish.
Use our shared components from src/components (I will paste their props) instead of new
ones. Never show a combined team score. Students never see experience, emails (except
current teammates after publication) or drafts. Write a Testing Library test for the normal
flow and each alternate flow I list.
```
