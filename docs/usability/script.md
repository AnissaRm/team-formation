# Usability test script (USE-3, USE-4)

Owners: Safa and Lina (test plan §1 and §6). Session date: Thu 17 Dec 2026.
Results go in [`results.md`](results.md), participant numbers only.

## 1. Purpose

The test checks two requirements of the SRS (Part 2, Usability), quoted exactly:

> **USE-3:** In a usability test with 10 Students, at least 9 shall complete their profile and
> availability within 10 minutes without help. Completion means that all required profile fields
> are filled and availability is saved.

> **USE-4:** In a usability test with 10 Students, at least 9 shall correctly identify the action
> needed to save a profile and the action needed to return to the project page without assistance.

| Requirement | Measured in | Pass |
|---|---|---|
| USE-3 | Task 2 | At least 9 of 10 participants: every required profile field filled and the profile, availability included, saved, within 600 seconds, with no assist |
| USE-4 | Task 2 (save found without assist) and Task 3 (return to the project page) | At least 9 of 10 participants with both: the save action found without assist in Task 2, and Task 3 passed |

Required profile fields on the built My Profile page: at least one skill with a level, at least
one role, the experience question answered, and at least one free hour in the availability grid.
Working preferences are optional.

## 2. Participants (D20, updated 12 Dec)

- 10 students outside our team who have never seen Ekip. They don't have to be in our course.
- Each team member brings about two and sends their names privately to Lina and Safa.
- Each participant uses one prepared student account with no profile:
  `usability1@std.medipol.edu.tr` to `usability10@std.medipol.edu.tr`, on the test server.
  All 10 accounts are on the class list of one test project.
- Participant P1 uses `usability1`, P2 uses `usability2`, and so on.
- Results use the numbers P1 to P10 only. Names never go into the repository; Lina and Safa keep
  the list privately.
- No password is written in the repository. The moderator gets the account details from Yosr
  before the session.

## 3. Setup

Before the first session (Safa and Lina, with Yosr):

- The 10 accounts exist and are verified on the test server, and each one still has no profile.
  Since each participant starts from an empty profile, every account is used by one participant only.
- The test project has the 10 accounts on its class list, teammate requests turned on, and a
  profile lock date after Thu 17 Dec, so the project's card on Home opens the project.
- Browser: the latest Chrome, signed out of Ekip, at the front-end address of the test server.
- Viewport (the test plan does not set one; USE-2 asks for both):
  - P1 to P5: desktop, browser window 1280 px wide.
  - P6 to P10: phone, 360 px wide: a real phone, or Chrome's device toolbar at 360 × 740. Write
    which one in the results.
- Language: English or Turkish, as the participant prefers. The moderator sets it with EN | TR in
  the header before Task 1, so the switch is not part of any task.
- Screen recording only if the participant agrees (section 4). Recordings stay with Lina and Safa,
  never in the repository, and are deleted after the results are written.
- Roles: one moderator (reads the script, gives assists) and one note taker (times each task,
  fills in the sheet). Safa and Lina take turns.
- Stopwatch: the note taker starts the time when the moderator finishes reading a task and stops
  it when the success criterion is met or the participant gives up.

## 4. Moderator script

Read aloud:

> Thank you for helping us. We are testing a web app that helps form project teams for a course.
> We are testing the app, not you: if something is hard, that is the app's problem, and it is
> exactly what we want to find.
>
> I will give you a few short tasks, one at a time. Please think aloud while you work: say what
> you are looking for, what you expect to happen and what surprises you.
>
> I can't help you during the tasks, because we want to see how the app works on its own. If you
> are stuck, keep trying as you normally would. You can stop at any time.
>
> The account you use is a test account. Please enter only made-up or general information; nothing
> you enter is used for a real course.

Consent (ask, and note yes / no in the results):

> May we record the screen while you work? Only the screen, no camera, and the recording is
> deleted after we write down the results. You can say no and still take part.

Rules for the moderator:

- Do not name buttons, links or pages, and do not point at the screen.
- If the participant asks a question, answer: "What would you try?"
- No help unless the participant has been stuck for 2 minutes (no progress towards the task).
  Then give one hint, as small as possible, and record it as an assist with what was said.
- A task with an assist is "with assist", not "yes".
- If the participant gives up, or a task reaches 10 minutes, note "no" and move to the next task.
  For Task 3 the moderator then shows the route.

## 5. Tasks

Give the participant the card with their account address and password before Task 1. Read each
instruction exactly as written.

### Task 1: Log in

- Starts on: the Log in page of the test server.
- Instruction: "Sign in to the app with the account on this card."
- Success: the student home page is shown with the test project's card.
- Record: completed, time, errors (e.g. a wrong address or password typed), assists.
- Not part of USE-3 or USE-4; it gets the participant to the start of Task 2.

### Task 2: Complete the profile and availability (USE-3, USE-4 save)

- Starts on: the student home page, right after Task 1.
- Instruction (test plan §6): "Create your profile and enter your weekly availability."
- Success: all required fields are filled (at least one skill with a level, at least one role,
  the experience question answered, at least one free hour) and the profile is saved: the
  message "Profile saved" is shown (Turkish: the same message in Turkish), within 600 seconds,
  with no assist.
- Record: completed, time, errors (each "Some sections need your attention. Nothing was saved."
  message counts as one, as does any field the participant fills in and has to undo), assists, and
  in the note which sections caused hesitation.
- Also record for USE-4, "Save found without assist (yes / no)": **yes** when the participant finds
  and uses the profile's save action with no assist about saving, even if Task 2 fails USE-3 for
  time or for another assist. In the note, record what the participant looked for first before
  saving. If the moderator has to give an assist about saving (after the 2-minute rule), it counts
  as **no** for USE-4 save and as an assist for USE-3.

### Task 3: Return to the project page (USE-4)

Anissa named this task. A project has several pages in the app; either of the two below counts as
"the project page".

- Starts on: the My Profile page, right after Task 2.
- Instruction (test plan §6): "Show me how you would go back to the project page."
- Success: the participant opens the test project from My Profile without an assist, by any
  of these three routes (button and page names in English, then Turkish):
  - **Sidebar:** the project's name under "Projects" ("Projeler"). It opens the project's
    Requirements page, "What this project asks for, next to your profile" ("Bu projenin istedikleri
    ve profiliniz").
  - **Home:** "Home" ("Ana sayfa") in the sidebar, or "Back to home" ("Ana sayfaya dön") at the top
    of My Profile, then "Open project" ("Projeyi aç") on the project's card. It opens "Find
    teammates" ("Takım arkadaşı bul").
  - **Projects list:** "Projects" ("Projeler") itself in the sidebar, which opens the list of
    projects, then "Open project" ("Projeyi aç") on the project's card. It also opens "Find
    teammates" ("Takım arkadaşı bul").
- At 1280 px the sidebar is always visible on the left. At 360 px it is inside the menu button at
  the top left of the header; opening that menu is part of the route, not an error.
- Record: completed, time, errors (e.g. a wrong page opened), assists, and in the note the path
  the participant took.

## 6. After the session

Ask, and write the answers in short in the results:

1. How easy or hard was it to fill in your profile? (1 = very hard, 5 = very easy) Why? (USE-3)
2. Was it clear which parts of the profile you had to fill in? (USE-3)
3. Was it clear how to mark the hours when you are free? (USE-3)
4. How did you know your profile was saved? (USE-4)
5. If you wanted to get back to your project from your profile, where would you look? (USE-4)
6. Was anything confusing, or missing?

Thank the participant and sign them out of the app.

## 7. Still to settle before the session

- **Front-end address of the test server:** the test plan names the test server but not the
  address participants open. Safa and Lina confirm it with Yosr before the session.
- **Accounts:** the 10 `usability` accounts are not in the seed script (test plan §2, seeded demo
  accounts). Yosr prepares them on the test server.
