import { notifications } from '@mantine/notifications';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../../i18n';
import { CLASSMATE, db, MOCK_STUDENT, type MockTeammateRequest } from '../../mocks/db';
import { server } from '../../mocks/server';
import { lockProject } from '../../mocks/teammates';
import { renderStudent } from './renderStudent';

// Find Teammates, Requests tab (SRS 3.2 steps 8 – 10, flows 7a – 7c, 9a – 9c, 10a, 2b; REQ-24 – 26).
// Seed on the open project: Ayla → me pending, me → Elif declined, me → Zeynep cancelled,
// Kerem → me withdrawn. On the locked project: me → Ayla accepted, Kerem → me expired.

const OPEN = '00000000-0000-4000-8000-000000000901';
const LOCKED = '00000000-0000-4000-8000-000000000902';
const AYLA_PENDING = '00000000-0000-4000-8000-000000000401';
const MINE = '*/api/v1/projects/:projectId/teammate-requests';
const me = MOCK_STUDENT.id;

afterEach(() => notifications.clean());

const completeProfile = () => {
  db.profile = { ...db.profile, isComplete: true, slots: [14, 15, 16], versionNo: 1 };
};

function addRequest(senderId: string, receiverId: string, status: MockTeammateRequest['status']) {
  const id = crypto.randomUUID();
  db.teammateRequests.push({
    id,
    projectId: OPEN,
    senderId,
    receiverId,
    status,
    createdAt: new Date().toISOString(),
    answeredAt: status === 'pending' ? null : new Date().toISOString(),
  });
  return id;
}

const request = (id: string) => db.teammateRequests.find((r) => r.id === id)!;

async function openTab(setup?: () => void, projectId = OPEN) {
  const user = userEvent.setup();
  renderStudent(`/student/projects/${projectId}/teammates?tab=requests`, {
    setup: () => {
      completeProfile();
      setup?.();
    },
  });
  await screen.findByRole('region', { name: 'Requests' });
  return user;
}

const group = (name: string) => screen.getByRole('list', { name });
const card = (name: string) => screen.getByRole('region', { name });
const tabBody = () => screen.getByRole('region', { name: 'Requests' });

/** Decline and Cancel ask first (REQ-22); this answers the dialog. */
async function confirmWith(user: ReturnType<typeof userEvent.setup>, button: string) {
  const dialog = await screen.findByRole('dialog');
  await user.click(within(dialog).getByRole('button', { name: button }));
}

describe('Find Teammates · Requests (REQ-24 – 26)', () => {
  it('USE-5: skeleton cards while loading', async () => {
    renderStudent(`/student/projects/${OPEN}/teammates?tab=requests`, { setup: completeProfile });
    expect(
      await screen.findByRole('status', { name: 'Loading your requests…' }),
    ).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'Ayla Demir' })).toBeInTheDocument();
  });

  it('step 8, REQ-22, REQ-24, REQ-25: groups by answer, pills, my links, dated lines', async () => {
    await openTab(() => addRequest(me, CLASSMATE.kerem, 'pending'));
    expect(within(group('Waiting for your answer')).getByText('Ayla Demir')).toBeInTheDocument();
    // The count as a pill next to the heading, read out as "1 waiting".
    expect(
      screen.getByRole('heading', { level: 2, name: 'Waiting for your answer 1 waiting' }),
    ).toBeInTheDocument();
    expect(within(group('Sent by you')).getByText('Kerem Aydın')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Linked teammates' })).not.toBeInTheDocument();
    const earlier = within(group('Closed'));
    expect(earlier.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(
      expect.arrayContaining(['Elif Şahin', 'Zeynep Arslan', 'Kerem Aydın']),
    );
    expect(within(card('Ayla Demir')).getByText('Pending')).toHaveAttribute('data-kind', 'neutral');
    expect(within(card('Elif Şahin')).getByText('Declined')).toBeInTheDocument();
    // Dated in Istanbul time (D18); after my declined or cancelled request only they can send (REQ-22).
    expect(within(card('Ayla Demir')).getByText('Received 21 Nov')).toBeInTheDocument(); // review on #69
    expect(
      within(card('Elif Şahin')).getByText(
        'Declined 22 Nov · only Elif Şahin can send a new request',
      ),
    ).toBeInTheDocument();
    expect(
      within(card('Zeynep Arslan')).getByText(
        'Cancelled 23 Nov · only Zeynep Arslan can send a new request',
      ),
    ).toBeInTheDocument();
    expect(
      within(earlier.getAllByRole('region', { name: 'Kerem Aydın' })[0]).getByText(
        'Withdrawn 24 Nov',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('2 of 2')).toBeInTheDocument();
  });

  it('step 8, SEC-3, REQ-20: a received request shows the StudentCard fields only', async () => {
    server.use(
      http.get(MINE, () =>
        HttpResponse.json({
          state: 'open',
          linksUsed: 1,
          maxLinks: 3,
          sent: [],
          received: [
            {
              id: '00000000-0000-4000-8000-000000000999',
              projectId: OPEN,
              status: 'pending',
              direction: 'received',
              createdAt: '2026-12-01T09:00:00Z',
              answeredAt: null,
              other: {
                studentId: '00000000-0000-4000-8000-000000000998',
                fullName: 'Ece Demo',
                skills: [
                  {
                    skillId: '00000000-0000-4000-8000-000000000997',
                    name: 'React',
                    level: 'advanced',
                  },
                ],
                roles: [{ id: '00000000-0000-4000-8000-000000000996', name: 'Tester' }],
                sharedHours: 1,
                sharedSlots: [14],
                email: 'ece.demo@std.medipol.edu.tr',
                hasExperience: true,
                linksUsed: 2,
              },
            },
          ],
        }),
      ),
    );
    await openTab();
    const ece = card('Ece Demo');
    expect(within(ece).getByText('React · Advanced')).toBeInTheDocument();
    expect(within(ece).getByText('Tester')).toBeInTheDocument();
    expect(within(ece).getByText('1 shared hour a week')).toBeInTheDocument();
    expect(ece.textContent).not.toMatch(/ece\.demo@|true|2 of|experience/i);
  });

  it('9 REQ-24: accept, also at my maximum -> Linked, Accepted, both lists refetched', async () => {
    const user = await openTab(() => addRequest(me, CLASSMATE.kerem, 'pending')); // 2 of 2
    expect(screen.getByText('2 of 2')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Accept the request from Ayla Demir' }));
    await waitFor(() =>
      expect(within(group('Linked teammates')).getByText('Ayla Demir')).toBeInTheDocument(),
    );
    expect(within(card('Ayla Demir')).getByText('Accepted')).toBeInTheDocument();
    expect(request(AYLA_PENDING).status).toBe('accepted');
    expect(screen.getByText('2 of 2')).toBeInTheDocument();
  });

  it('9a REQ-24: decline -> Closed, Declined, my link freed', async () => {
    const user = await openTab();
    await user.click(screen.getByRole('button', { name: 'Decline the request from Ayla Demir' }));
    await confirmWith(user, 'Decline request');
    await waitFor(() =>
      expect(within(group('Closed')).getByText('Ayla Demir')).toBeInTheDocument(),
    );
    expect(within(card('Ayla Demir')).getByText('Declined')).toBeInTheDocument();
    expect(within(card('Ayla Demir')).getByText(/^Declined \d{1,2} \w{3}$/)).toBeInTheDocument(); // she can send again
    expect(screen.getByText('0 of 2')).toBeInTheDocument();
  });

  it('USE-3, REQ-24, REQ-25: each answer is announced, and the focus stays in the list', async () => {
    const user = await openTab(() => addRequest(me, CLASSMATE.kerem, 'pending'));
    await user.click(screen.getByRole('button', { name: 'Cancel request to Kerem Aydın' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Close' })).toBeInTheDocument();
    await confirmWith(user, 'Cancel request');
    const said = (
      await screen.findByText('You cancelled your request to Kerem Aydın.')
    ).closest<HTMLElement>('[aria-live=polite]');
    await waitFor(() => expect(tabBody()).toHaveFocus());
    await user.click(screen.getByRole('button', { name: 'Accept the request from Ayla Demir' }));
    await waitFor(() =>
      expect(said).toHaveTextContent('You accepted the request from Ayla Demir.'),
    );
    expect(tabBody()).toHaveFocus();
  });

  it('7a REQ-25: cancel my pending request -> Cancelled, no buttons', async () => {
    let id = '';
    const user = await openTab(() => (id = addRequest(me, CLASSMATE.kerem, 'pending')));
    await user.click(screen.getByRole('button', { name: 'Cancel request to Kerem Aydın' }));
    await confirmWith(user, 'Cancel request');
    await waitFor(() => expect(request(id).status).toBe('cancelled'));
    expect(await screen.findAllByText('Cancelled')).toHaveLength(2); // Zeynep's and Kerem's
    expect(screen.queryByRole('button', { name: /^Cancel request to/ })).not.toBeInTheDocument();
  });

  it('REQ-22: Decline asks first; "Keep it" closes the dialog and sends nothing', async () => {
    let calls = 0;
    server.use(
      http.post('*/api/v1/teammate-requests/:requestId/decline', () => {
        calls += 1;
        return undefined;
      }),
    );
    const user = await openTab();
    await user.click(screen.getByRole('button', { name: 'Decline the request from Ayla Demir' }));
    const dialog = await screen.findByRole('dialog', { name: "Decline Ayla Demir's request?" });
    expect(
      within(dialog).getByText(
        "Ayla Demir won't be able to send you another request for this project.",
      ),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Keep it' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls).toBe(0);
    expect(request(AYLA_PENDING).status).toBe('pending');
    expect(within(card('Ayla Demir')).getByText('Pending')).toBeInTheDocument();
  });

  it('REQ-22, REL-2: Cancel asks first; while it saves, both dialog buttons are disabled', async () => {
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.post('*/api/v1/teammate-requests/:requestId/cancel', async () => {
        await held;
        return undefined;
      }),
    );
    let id = '';
    const user = await openTab(() => (id = addRequest(me, CLASSMATE.kerem, 'pending')));
    await user.click(screen.getByRole('button', { name: 'Cancel request to Kerem Aydın' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Cancel your request to Kerem Aydın?',
    });
    expect(
      within(dialog).getByText(
        "You won't be able to send Kerem Aydın another request for this project.",
      ),
    ).toBeInTheDocument();
    const confirm = within(dialog).getByRole('button', { name: 'Cancel request' });
    await user.click(confirm);
    await waitFor(() => expect(confirm).toBeDisabled());
    expect(within(dialog).getByRole('button', { name: 'Keep it' })).toBeDisabled();
    release();
    await waitFor(() => expect(request(id).status).toBe('cancelled'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('7b REQ-25: accepted before I cancel -> REQUEST_NOT_PENDING banner, Accepted, no second answer', async () => {
    let id = '';
    const user = await openTab(() => (id = addRequest(me, CLASSMATE.kerem, 'pending')));
    request(id).status = 'accepted'; // Kerem accepts meanwhile
    await user.click(screen.getByRole('button', { name: 'Cancel request to Kerem Aydın' }));
    await confirmWith(user, 'Cancel request');
    expect(
      await screen.findByText(
        'This request has already been answered, cancelled or has expired. The list has been refreshed.',
      ),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(within(group('Linked teammates')).getByText('Kerem Aydın')).toBeInTheDocument(),
    );
    expect(request(id).status).toBe('accepted');
  });

  it('9b REQ-26: expired at the lock date -> the banner, Expired, read-only', async () => {
    const user = await openTab();
    lockProject(OPEN);
    await user.click(screen.getByRole('button', { name: 'Accept the request from Ayla Demir' }));
    expect(
      await screen.findByText(/already been answered, cancelled or has expired/),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(within(card('Ayla Demir')).getByText('Expired')).toBeInTheDocument(),
    );
    expect(screen.getByText('Requests are closed for this project')).toBeInTheDocument();
    expect(within(tabBody()).queryByRole('button')).not.toBeInTheDocument();
  });

  it('9c REQ-24: answered in another tab -> the banner, Declined, no Accept', async () => {
    const user = await openTab();
    request(AYLA_PENDING).status = 'declined';
    await user.click(screen.getByRole('button', { name: 'Accept the request from Ayla Demir' }));
    await waitFor(() =>
      expect(within(card('Ayla Demir')).getByText('Declined')).toBeInTheDocument(),
    );
    expect(screen.getByText(/already been answered, cancelled or has expired/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Accept the request/ })).not.toBeInTheDocument();
  });

  it('7c, 10a: the answer fails -> an error toast, still Pending, the button works again', async () => {
    server.use(
      http.post('*/api/v1/teammate-requests/:requestId/accept', () =>
        HttpResponse.json({ error: { code: 'SOMETHING_NEW' } }, { status: 500 }),
      ),
    );
    const user = await openTab();
    const accept = screen.getByRole('button', { name: 'Accept the request from Ayla Demir' });
    await user.click(accept);
    expect(
      await screen.findByText('Something went wrong on our side. Try again in a moment.'),
    ).toBeInTheDocument();
    expect(within(card('Ayla Demir')).getByText('Pending')).toBeInTheDocument();
    expect(accept).toBeEnabled();
    expect(request(AYLA_PENDING).status).toBe('pending');
  });

  it('REQ-26: REQUESTS_CLOSED on an answer -> refetch, read-only, statuses as the server sends them', async () => {
    server.use(
      http.post('*/api/v1/teammate-requests/:requestId/decline', () =>
        HttpResponse.json({ error: { code: 'REQUESTS_CLOSED' } }, { status: 409 }),
      ),
    );
    const user = await openTab();
    db.projects[0].findTeammates = 'read_only';
    await user.click(screen.getByRole('button', { name: 'Decline the request from Ayla Demir' }));
    await confirmWith(user, 'Decline request');
    expect(await screen.findByText('Requests are closed for this project')).toBeInTheDocument();
    expect(within(card('Ayla Demir')).getByText('Pending')).toBeInTheDocument();
    expect(within(tabBody()).queryByRole('button')).not.toBeInTheDocument();
  });

  it('2b REQ-14, REQ-26: after the lock date -> closed banner, requests visible, no actions', async () => {
    await openTab(undefined, LOCKED);
    expect(screen.getByText('Requests are closed for this project')).toBeInTheDocument();
    expect(within(group('Linked teammates')).getByText('Ayla Demir')).toBeInTheDocument();
    expect(within(card('Kerem Aydın')).getByText('Expired')).toBeInTheDocument();
    expect(within(tabBody()).queryByRole('button')).not.toBeInTheDocument();
  });

  it('2a REQ-14: requests off -> the page says so, no lists', async () => {
    renderStudent(`/student/projects/${OPEN}/teammates?tab=requests`, {
      setup: () => {
        completeProfile();
        db.projects[0].findTeammates = 'off';
      },
    });
    expect(
      await screen.findByText("Find Teammates isn't available for this project."),
    ).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  it('no requests at all -> "No requests yet…"', async () => {
    await openTab(() => {
      db.teammateRequests = db.teammateRequests.filter((r) => r.projectId !== OPEN);
    });
    expect(
      screen.getByText('No requests yet. Requests you send or receive appear here.'),
    ).toBeInTheDocument();
    expect(screen.getByText('0 of 2')).toBeInTheDocument();
  });

  it('USE-5: load error -> the reason and Try again, which loads the requests', async () => {
    let calls = 0;
    server.use(
      http.get(MINE, () =>
        ++calls === 1
          ? HttpResponse.json({ error: { code: 'SOMETHING_NEW' } }, { status: 500 })
          : undefined,
      ),
    );
    const user = userEvent.setup();
    renderStudent(`/student/projects/${OPEN}/teammates?tab=requests`, { setup: completeProfile });
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Something went wrong on our side. Try again in a moment.');
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('region', { name: 'Ayla Demir' })).toBeInTheDocument();
  });

  it('USE-1: Turkish groups and actions', async () => {
    await setLanguage('tr');
    renderStudent(`/student/projects/${OPEN}/teammates?tab=requests`, {
      setup: () => {
        completeProfile();
        addRequest(me, CLASSMATE.kerem, 'pending');
        db.session = { ...db.session!, language: 'tr' };
      },
    });
    expect(await screen.findByRole('list', { name: 'Yanıtınızı bekleyenler' })).toBeInTheDocument();
    expect(screen.getByText('21 Kas tarihinde alındı')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Kabul et: Ayla Demir' }), // USE-3: visible text first
    ).toHaveTextContent('Kabul et');
    expect(screen.getByRole('button', { name: 'Reddet: Ayla Demir' })).toHaveTextContent('Reddet');
    expect(screen.getByRole('button', { name: 'İsteği iptal et: Kerem Aydın' })).toHaveTextContent(
      'İsteği iptal et',
    );
    expect(screen.getByRole('list', { name: 'Kapanan istekler' })).toBeInTheDocument();
    expect(
      screen.getByText(
        '22 Kas tarihinde reddedildi · yeni bir isteği yalnızca Elif Şahin gönderebilir',
      ),
    ).toBeInTheDocument();
  });
});

// A student removed from the class list opens a request_withdrawn notice (Anissa, 9 Dec): the
// contract answers 404 NOT_FOUND ("not found, or not yours to see"); the page shows the same
// "not available" as My Team. Any other failure keeps the reason and Try again (USE-5).
describe('Find Teammates · removed from the project (404)', () => {
  const PROJECT = '*/api/v1/projects/:projectId';
  const RECOMMENDED = '*/api/v1/projects/:projectId/teammates/recommendations';
  const notFound = () =>
    HttpResponse.json({ error: { code: 'NOT_FOUND', message: 'Not found' } }, { status: 404 });

  async function expectNotAvailable() {
    expect(
      await screen.findByRole('heading', { name: "This project isn't available", level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to Home' })).toHaveAttribute('href', '/student');
    expect(screen.queryByRole('tab', { name: 'Requests' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  }

  it('Requests: the requests call answers 404 -> "not available", no error with Try again', async () => {
    server.use(http.get(MINE, notFound));
    renderStudent(`/student/projects/${OPEN}/teammates?tab=requests`, { setup: completeProfile });
    await expectNotAvailable();
  });

  it('Requests: the project itself answers 404 -> "not available"', async () => {
    server.use(http.get(PROJECT, notFound), http.get(MINE, notFound));
    renderStudent(`/student/projects/${OPEN}/teammates?tab=requests`, { setup: completeProfile });
    await expectNotAvailable();
  });

  it('Suggested: the recommendations call answers 404 -> "not available"', async () => {
    server.use(http.get(RECOMMENDED, notFound));
    renderStudent(`/student/projects/${OPEN}/teammates`, { setup: completeProfile });
    await expectNotAvailable();
  });

  it('a server failure is not "not available": the reason and Try again stay', async () => {
    server.use(
      http.get(MINE, () =>
        HttpResponse.json({ error: { code: 'INTERNAL_ERROR' } }, { status: 500 }),
      ),
    );
    renderStudent(`/student/projects/${OPEN}/teammates?tab=requests`, { setup: completeProfile });
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Requests' })).toBeInTheDocument();
    expect(screen.queryByText("This project isn't available")).not.toBeInTheDocument();
  });

  it('USE-1: Turkish', async () => {
    await setLanguage('tr');
    server.use(http.get(MINE, notFound));
    renderStudent(`/student/projects/${OPEN}/teammates?tab=requests`, {
      setup: () => {
        completeProfile();
        db.session = { ...db.session!, language: 'tr' };
      },
    });
    expect(
      await screen.findByRole('heading', { name: 'Bu proje kullanılamıyor', level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ana sayfaya dön' })).toHaveAttribute(
      'href',
      '/student',
    );
  });
});
