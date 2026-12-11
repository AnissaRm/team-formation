# Usability test script (USE-3, USE-4)

Owner: Safa with Lina · Test run: Thu 17 Dec 2026 · Plan: [test plan §6](../test-plan.md) ·
Participants: decision D20 · Results: [`results.md`](results.md)

## 1. What we test

| Req | Task | Measure | Pass |
|---|---|---|---|
| USE-3 | Task 1: create a profile with weekly availability | Time from reading the task to "Profile saved", and whether all required fields are filled | At least 9 of 10 finish within 10 minutes without help |
| USE-4 | Task 2: show how to save the profile and how to go back to the project page | Whether each of the two actions is found without help | At least 9 of 10 find both |

We test the interface, not the participant. We don't teach, explain or demonstrate anything
before or during the tasks.

## 2. Setup (by Wed 16 Dec)

- **Server:** the test server, built from the release candidate. Not the mock.
- **Accounts:** `usability1` … `usability10@std.medipol.edu.tr`, seeded by Yosr (D20). Each is
  verified, has no profile, and uses the password from the team's private note (never written in
  this repository).
- **Test project:** "Usability test project", created by Lina or Safa as instructor, with the 10
  accounts on its class list, requests on, a lock date after Thu 17 Dec, and the default
  requirements. Each participant then sees a project on their home page, so Task 2's "project
  page" exists.
- **Device:** one laptop with a mouse, Chrome, window at 1280 px or wider, zoom 100 %. Second
  laptop for the observer's notes.
- **Before each participant:** log out, clear the browser's site data for the test server, and
  sign in with the next unused account. The participant starts on **Home**, signed in, with the
  language they choose (EN or TR, switched by the facilitator before the start).
- **Roles:** one facilitator (reads the script, answers only as allowed below) and one observer
  (times the task and fills the observation sheet). Lina and Safa swap roles halfway.
- **Timer:** a phone stopwatch, held by the observer.

## 3. Before the tasks (read aloud, about 2 minutes)

> Thanks for helping us. We're testing a website for forming project teams, not you, so there are
> no wrong answers. If something is hard to find, that tells us what to fix.
>
> I'll give you two short tasks. Please think aloud: say what you're looking for and what you
> expect to happen. I can't help during a task, but you can stop at any time.
>
> We don't record your name, your screen or your voice. We only write down a participant number,
> the time a task took and what we noticed. Is that OK?

Turkish version, for participants who choose TR:

> Yardımınız için teşekkürler. Proje takımları oluşturmak için bir web sitesini test ediyoruz, sizi
> değil; yanlış cevap yok. Bir şeyi bulmak zorsa, neyi düzeltmemiz gerektiğini gösterir.
>
> Size iki kısa görev vereceğim. Lütfen düşündüklerinizi sesli söyleyin: ne aradığınızı ve ne
> olmasını beklediğinizi. Görev sırasında yardım edemem, ama istediğiniz zaman bırakabilirsiniz.
>
> Adınızı, ekranınızı veya sesinizi kaydetmiyoruz. Yalnızca bir katılımcı numarası, görevin ne
> kadar sürdüğünü ve fark ettiklerimizi not ediyoruz. Uygun mu?

Write down the participant number (P1 … P10) and the chosen language. Nothing else about the
person.

## 4. Task 1: profile and availability (USE-3)

Give the task on a printed card, and read it aloud:

> **Task 1.** Create your profile and enter your weekly availability.
>
> **Görev 1.** Profilinizi oluşturun ve haftalık uygunluğunuzu girin.

- **Start the timer** when you finish reading the card.
- **Stop the timer** when "Profile saved" appears, or at 10:00.
- **Success:** saved within 10 minutes, without help, with every required field filled: at least
  one skill with its level, at least one preferred role, the experience question answered, and at
  least one free hour in the weekly grid.
- If the participant thinks they're done but nothing was saved, say only: "Is there anything
  else you would do?" This doesn't count as help.

The observer writes down where the participant hesitated or went wrong (for example: looked for
the profile in the wrong place, didn't see the grid, tried to save with a missing field), and any
error message they saw.

## 5. Task 2: save and go back (USE-4)

Right after Task 1, on the profile page. Read aloud:

> **Task 2.** Show me how you would save your profile. Show me how you would go back to the
> project page.
>
> **Görev 2.** Profilinizi nasıl kaydedeceğinizi gösterin. Proje sayfasına nasıl döneceğinizi
> gösterin.

- No timer. For each of the two actions, the observer marks **found** (points to it or uses it
  without help), **found after searching** (more than about 15 seconds, still without help), or
  **not found**.
- **Save:** the Save button on the profile page.
- **Back to the project page:** the project in the sidebar (on a phone, in the menu), or Home and
  then the project's card. Either way counts.
- **Success:** both found without help.

## 6. What counts as help

Any of these makes the task **not successful**: pointing at the screen, naming a button or menu,
explaining what a field means, or doing a step for the participant.

Allowed, and not help: repeating the task card word for word, "What are you looking for?",
"What do you expect to happen?", "Is there anything else you would do?", and confirming the
participant may stop.

If the participant asks for help, answer: "What would you try?" If they ask again, or after
10:00, end the task as not successful, then help them finish so they don't leave stuck.

## 7. After the tasks (2 minutes)

Ask these three questions, and write the answers down in the participant's words:

1. What was the hardest part?
2. Was anything missing or confusing on the profile page?
3. On a scale of 1 (very hard) to 5 (very easy), how easy was it?

Thank the participant. Then log out and clear the site data before the next participant.

## 8. Observation sheet (one row per participant)

Copy into `results.md` after the session. Participant number only, never a name.

| P | Lang | Task 1 time | Task 1 success | Required fields missing | Task 2 save | Task 2 back | Task 2 success | Ease (1–5) | Notes |
|---|---|---|---|---|---|---|---|---|---|
| P1 | EN | 06:40 | yes | — | found | found after searching | yes | 4 | Looked for the grid under Skills first |

(The P1 row is an example of how to fill it in.)

## 9. After the session

- Count USE-3 (Task 1 successes) and USE-4 (Task 2 successes). Each needs at least 9 of 10.
- Each problem seen with 2 or more participants becomes a bug or a change request, with the
  participant numbers and no names.
- Results and the decision (pass or fail per requirement) go in `results.md` by Fri 18 Dec, and
  into the release report (test plan §7).
- The participant list (names to numbers) stays with Lina and Safa only, outside the
  repository, and is deleted after the course (D13).
