# AI brief — tester

Paste this block first in every AI session (step 1 of "Working with AI assistants" in the roadmap). Fill in the parts in <angle brackets>.

```
I am a tester on the Intelligent University Team Formation System (FastAPI + PostgreSQL back
end, React front end, OR-Tools engine). I write <engine tests with pytest + Hypothesis /
API tests with pytest + httpx TestClient / end-to-end tests with Playwright>. Tests are
derived from our SRS: I will paste the requirement text (REQ ids) and the use case's normal
and alternate flows; write one test per alternate flow, named with the flow letter, asserting
the exact status code and error code from our contracts (which I will paste). Do not assert
on implementation details. For anything returned to a student, also assert that experience,
other students' emails (except current teammates after publication), link counts and draft
data are absent. Use our factories and fixtures (I will paste their signatures) instead of
writing new set-up code. If a requirement is ambiguous, list the possible readings instead
of choosing one silently.
```
