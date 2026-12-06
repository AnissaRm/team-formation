import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { setLanguage } from '../../i18n';
import { CLASSMATE, db, MOCK_STUDENT, type MockTeammateRequest } from '../../mocks/db';
import { server } from '../../mocks/server';
import { renderStudent } from './renderStudent';

// Find Teammates, Requests tab, read-only side (SRS 3.2 step 8, flow 2b; REQ-24 – 26).
// Seed on the open project: Ayla → me pending, me → Elif declined, me → Zeynep cancelled,
// Kerem → me withdrawn. On the locked project: me → Ayla accepted, Kerem → me expired.

const OPEN = '00000000-0000-4000-8000-000000000901';
const LOCKED = '00000000-0000-4000-8000-000000000902';
const MINE = '*/api/v1/projects/:projectId/teammate-requests';
const me = MOCK_STUDENT.id;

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
    expect(within(card('Ayla Demir')).getByText('Sent 21 Nov')).toBeInTheDocument();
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

  it('USE-1: Turkish groups and dated lines', async () => {
    await setLanguage('tr');
    renderStudent(`/student/projects/${OPEN}/teammates?tab=requests`, {
      setup: () => {
        completeProfile();
        db.session = { ...db.session!, language: 'tr' };
      },
    });
    expect(await screen.findByRole('list', { name: 'Yanıtınızı bekleyenler' })).toBeInTheDocument();
    expect(screen.getByText('21 Kas tarihinde gönderildi')).toBeInTheDocument();
    expect(
      screen.getByText(
        '22 Kas tarihinde reddedildi · yeni bir isteği yalnızca Elif Şahin gönderebilir',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Kapananlar' })).toBeInTheDocument();
  });
});
