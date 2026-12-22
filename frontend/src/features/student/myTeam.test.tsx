import { notifications } from '@mantine/notifications';
import { focusManager } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../../i18n';
import { CLASSMATE, db } from '../../mocks/db';
import { changeMyTeam, publishMyTeam, removeMeFrom } from '../../mocks/myTeam';
import { server } from '../../mocks/server';
import { renderStudent } from './renderStudent';

// My Team (SRS 3.2 View Assigned Team, REQ-27 – 29); each test names its flow.

const LOCKED = '00000000-0000-4000-8000-000000000902'; // CS 240, Databases Group Assignment
const MY_TEAM = '*/api/v1/projects/:projectId/my-team';
const page = (id = LOCKED) => `/student/projects/${id}/team`;
const publish = () => publishMyTeam(LOCKED, '2026-12-12T10:00:00Z');

// Toasts live in Mantine's shared store; start every test without one.
afterEach(() => notifications.clean());

describe('My Team (View Assigned Team)', () => {
  it('2a: before publication, says so and shows no team or draft data (REQ-27)', async () => {
    renderStudent(page());
    expect(
      await screen.findByRole('heading', {
        name: "Teams for this project haven't been published yet",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Your instructor publishes the teams after the lock. You'll get a notification when your team is ready.",
      ),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole('heading', { name: 'Databases Group Assignment' }),
    ).toBeVisible();
    expect(screen.getByText('CS 240')).toBeInTheDocument();
    expect(screen.queryByText('Team published')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy all emails' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Team \d/)).not.toBeInTheDocument();
  });

  it('3: shows the published team: names, roles, skills with levels, emails, shared hours (REQ-28)', async () => {
    renderStudent(page(), { setup: publish });
    const card = await screen.findByRole('region', { name: 'Team 3' });
    // USE-3: the card's title follows the page's h1, no level skipped.
    expect(within(card).getByRole('heading', { name: 'Team 3', level: 2 })).toBeInTheDocument();
    expect(screen.getByText('Team published')).toBeInTheDocument();
    const facts = screen.getByLabelText('Team facts');
    expect(facts).toHaveTextContent('Team size4');
    expect(facts).toHaveTextContent('Published12 Dec');
    expect(
      within(card).getByText('4 members · emails are visible to your team only'),
    ).toBeInTheDocument();
    for (const name of ['Demo Student', 'Ayla Demir', 'Kerem Aydın', 'Deniz Çelik'])
      expect(within(card).getByText(name)).toBeInTheDocument();
    expect(within(card).getByText('You')).toBeInTheDocument();
    expect(
      within(card).getByText('Back-End Developer, Database Administrator'),
    ).toBeInTheDocument();
    expect(within(card).getByText('Python · Advanced')).toBeInTheDocument();
    // My own email too (Figma 17), and every current teammate's.
    for (const email of [
      'student@std.medipol.edu.tr',
      'ayla.demir@std.medipol.edu.tr',
      'kerem.aydin@std.medipol.edu.tr',
      'deniz.celik@std.medipol.edu.tr',
    ])
      expect(within(card).getByRole('link', { name: email })).toHaveAttribute(
        'href',
        `mailto:${email}`,
      );
    // D5: Deniz has no profile, so only Ayla and Kerem count: Monday 14:00 (slot 14).
    expect(within(card).getByText("When you're all free")).toBeInTheDocument();
    expect(within(card).getByText('1 h a week')).toBeInTheDocument();
    // #153: the drag hint belongs to the editable grid on My Profile only.
    expect(screen.queryByText(/Tap or drag across the hours/)).not.toBeInTheDocument();
  });

  it('SEC-3, SEC-4: fields the API should not send are never rendered', async () => {
    server.use(
      http.get(MY_TEAM, () =>
        HttpResponse.json({
          published: true,
          teamNumber: 2,
          sharedHours: 0,
          sharedSlots: [],
          publishedAt: null,
          explanation: 'EXPLANATION TEXT',
          members: [
            {
              studentId: CLASSMATE.ayla,
              fullName: 'Ayla Demir',
              email: 'ayla.demir@std.medipol.edu.tr',
              skills: [],
              roles: [],
              isMe: false,
              hasExperience: true,
              experienceNote: 'EXPERIENCE NOTE',
              linksUsed: 2,
              status: 'Covered',
            },
          ],
        }),
      ),
    );
    renderStudent(page(), { setup: publish });
    const card = await screen.findByRole('region', { name: 'Team 2' });
    for (const text of [/EXPLANATION TEXT/, /EXPERIENCE NOTE/, /experienced/i, /Covered/, /2 of/])
      expect(screen.queryByText(text)).not.toBeInTheDocument();
    expect(within(card).getByText('Ayla Demir')).toBeInTheDocument();
  });

  it('REQ-28: a teammate with no skills or roles shows a neutral line, never "profile incomplete"', async () => {
    renderStudent(page(), { setup: publish });
    const card = await screen.findByRole('region', { name: 'Team 3' });
    // Deniz (mock) has no complete profile: empty skills and roles.
    const deniz = within(card).getByText('Deniz Çelik').closest('li')!;
    expect(within(deniz).getByText('No skills or roles listed')).toBeInTheDocument();
    expect(within(card).getAllByText('No skills or roles listed')).toHaveLength(2); // Deniz and me (empty profile)
    expect(screen.queryByText(/incomplete/i)).not.toBeInTheDocument();
  });

  it('no account yet: fullName null shows the email in place of the name, initials from it', async () => {
    server.use(
      http.get(MY_TEAM, () =>
        HttpResponse.json({
          published: true,
          teamNumber: 4,
          sharedHours: 0,
          sharedSlots: [],
          publishedAt: null,
          members: [
            {
              studentId: null,
              fullName: null,
              email: 'ece.kara@std.medipol.edu.tr',
              skills: [],
              roles: [],
              isMe: false,
            },
          ],
        }),
      ),
    );
    renderStudent(page(), { setup: publish });
    const card = await screen.findByRole('region', { name: 'Team 4' });
    const row = within(card)
      .getByRole('link', { name: 'ece.kara@std.medipol.edu.tr' })
      .closest('li')!;
    expect(within(row).getByText('ece.kara@std.medipol.edu.tr', { selector: 'p' })).toBeVisible();
    expect(within(row).getByText('EK')).toBeInTheDocument();
    expect(within(row).getByText('No skills or roles listed')).toBeInTheDocument();
  });

  it("copies every current member's email, comma-separated, and confirms", async () => {
    const user = userEvent.setup();
    renderStudent(page(), { setup: publish });
    await user.click(await screen.findByRole('button', { name: 'Copy all emails' }));
    expect(await screen.findByText('Emails copied.')).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toBe(
      'student@std.medipol.edu.tr, ayla.demir@std.medipol.edu.tr, kerem.aydin@std.medipol.edu.tr, deniz.celik@std.medipol.edu.tr',
    );
  });

  it('USE-3, REQ-28: copying twice in a row is announced both times, each with its own alert', async () => {
    const user = userEvent.setup();
    renderStudent(page(), { setup: publish });
    const copy = await screen.findByRole('button', { name: 'Copy all emails' });
    await user.click(copy);
    expect(await screen.findByText('Emails copied.')).toBeInTheDocument();
    await user.click(copy);
    await waitFor(() => expect(screen.getAllByText('Emails copied.')).toHaveLength(2));
    for (const text of screen.getAllByText('Emails copied.'))
      expect(text.closest('[role=alert]')).not.toBeNull();
  });

  it("copy failure: the app's error toast with what to do instead", async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));
    renderStudent(page(), { setup: publish });
    await user.click(await screen.findByRole('button', { name: 'Copy all emails' }));
    expect(
      await screen.findByText("Couldn't copy the emails. Select them and copy them yourself."),
    ).toBeInTheDocument();
    expect(screen.getByText('Something went wrong')).toBeInTheDocument();
  });

  it("3b: after Modify Teams, coming back shows the current team; former teammates' emails are gone (REQ-29)", async () => {
    renderStudent(page(), { setup: publish });
    await screen.findByRole('region', { name: 'Team 3' });
    changeMyTeam(LOCKED, [CLASSMATE.mert, CLASSMATE.zeynep], 5);
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    const card = await screen.findByRole('region', { name: 'Team 5' });
    expect(within(card).getByRole('link', { name: 'mert.kaya@std.medipol.edu.tr' })).toBeVisible();
    expect(screen.queryByText('Ayla Demir')).not.toBeInTheDocument();
    expect(screen.queryByText('ayla.demir@std.medipol.edu.tr')).not.toBeInTheDocument();
    expect(
      within(card).getByText('3 members · emails are visible to your team only'),
    ).toBeVisible();
    act(() => focusManager.setFocused(undefined));
  });

  it('3a: the team cannot be loaded: the reason, Retry, and the header without team facts', async () => {
    server.use(
      http.get(MY_TEAM, () =>
        HttpResponse.json({ error: { code: 'INTERNAL_ERROR' } }, { status: 500 }),
      ),
    );
    const user = userEvent.setup();
    renderStudent(page(), { setup: publish });
    const reason = await screen.findByText(
      'Something went wrong on our side. Try again in a moment.',
    );
    expect(reason.closest('[role="alert"]')).not.toBeNull();
    expect(
      await screen.findByRole('heading', { name: 'Databases Group Assignment' }),
    ).toBeVisible();
    expect(screen.queryByText('Team published')).not.toBeInTheDocument();
    expect(screen.queryByText('Team size')).not.toBeInTheDocument();
    server.resetHandlers();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('region', { name: 'Team 3' })).toBeInTheDocument();
  });

  it('USE-5: while loading, a progress note and no team facts or Copy button', async () => {
    server.use(
      http.get(MY_TEAM, async () => {
        await delay('infinite');
        return HttpResponse.json({});
      }),
    );
    renderStudent(page(), { setup: publish });
    expect(await screen.findByRole('status', { name: 'Loading your team…' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy all emails' })).not.toBeInTheDocument();
    expect(screen.queryByText('Team size')).not.toBeInTheDocument();
  });

  it('not available: a removed student gets the "not available" state and a way back to Home', async () => {
    const user = userEvent.setup();
    const { router } = renderStudent(page(), {
      setup: () => {
        publish();
        removeMeFrom(LOCKED);
      },
    });
    expect(
      await screen.findByRole('heading', { name: "This project isn't available" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("The link may be wrong, or you are no longer on this project's class list."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/@std\.medipol\.edu\.tr/)).not.toBeInTheDocument();
    // A link, not a button (Safa, #91).
    const back = screen.getByRole('link', { name: 'Back to Home' });
    expect(back).toHaveAttribute('href', '/student');
    await user.click(back);
    expect(router.state.location.pathname).toBe('/student');
  });

  it('REQ-28: the signed-in student ("You") comes first; the endpoint sends class-list order', async () => {
    renderStudent(page(), { setup: publish });
    const card = await screen.findByRole('region', { name: 'Team 3' });
    const order = ['Demo Student', 'Ayla Demir', 'Kerem Aydın', 'Deniz Çelik'].map((name) =>
      within(card).getByText(name),
    );
    for (let i = 1; i < order.length; i++)
      expect(order[i - 1].compareDocumentPosition(order[i])).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(within(order[0].closest('li')!).getByText('You')).toBeInTheDocument();
  });

  it('published but not placed (teamNumber null): its own message, never "Team 0" (#97)', async () => {
    server.use(
      http.get(MY_TEAM, () =>
        HttpResponse.json({
          published: true,
          teamNumber: null,
          members: [],
          sharedHours: null,
          sharedSlots: [],
          publishedAt: '2026-12-12T10:00:00Z',
        }),
      ),
    );
    renderStudent(page(), { setup: publish });
    expect(
      await screen.findByRole('heading', {
        name: "You're not on a team yet. Your instructor will place you.",
      }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Team 0/)).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: /^Team / })).not.toBeInTheDocument();
    expect(screen.queryByText('Team size')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy all emails' })).not.toBeInTheDocument();
  });

  it('USE-1: the published team and 2a are in Turkish when TR is chosen', async () => {
    await setLanguage('tr');
    const inTurkish = () => {
      db.session = { ...db.session!, language: 'tr' }; // the account language wins (LanguageSync)
    };
    const { unmount } = renderStudent(page(), {
      setup: () => {
        publish();
        inTurkish();
      },
    });
    const card = await screen.findByRole('region', { name: 'Takım 3' });
    expect(screen.getByText('Takım yayınlandı')).toBeInTheDocument();
    expect(
      within(card).getByText('4 üye · e-postaları yalnızca takımınız görebilir'),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Tüm e-postaları kopyala' })).toBeInTheDocument();
    expect(screen.getByText('12 Ara')).toBeInTheDocument();
    expect(within(card).getAllByText('Beceri veya rol belirtilmemiş').length).toBeGreaterThan(0);
    unmount();

    renderStudent(page(), { setup: inTurkish });
    expect(
      await screen.findByRole('heading', { name: 'Bu projenin takımları henüz yayınlanmadı' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Öğretim elemanınız takımları kilit tarihinden sonra yayınlar. Takımınız hazır olduğunda bildirim alacaksınız.',
      ),
    ).toBeInTheDocument();
  });

  it('USE-1: the "not placed" message is in Turkish when TR is chosen', async () => {
    await setLanguage('tr');
    server.use(
      http.get(MY_TEAM, () =>
        HttpResponse.json({
          published: true,
          teamNumber: null,
          members: [],
          sharedHours: null,
          sharedSlots: [],
          publishedAt: '2026-12-12T10:00:00Z',
        }),
      ),
    );
    renderStudent(page(), {
      setup: () => {
        publish();
        db.session = { ...db.session!, language: 'tr' };
      },
    });
    expect(
      await screen.findByRole('heading', {
        name: 'Henüz bir takımda değilsiniz. Öğretim elemanınız sizi bir takıma yerleştirecek.',
      }),
    ).toBeInTheDocument();
  });
});
