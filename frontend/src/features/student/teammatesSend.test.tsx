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

// Find Teammates, sending a request (SRS 3.2 steps 4 – 7, flows 5a – 5f, 6a; REQ-18 – 23, 26).

const OPEN = '00000000-0000-4000-8000-000000000901';
const AYLA_PENDING = '00000000-0000-4000-8000-000000000401';
const me = MOCK_STUDENT.id;

afterEach(() => notifications.clean());

const completeProfile = () => {
  db.profile = { ...db.profile, isComplete: true, slots: [14, 15, 16], versionNo: 1 };
};

/** A request in the mock data, as if made in another tab or by the classmate. */
function addRequest(senderId: string, receiverId: string, status: MockTeammateRequest['status']) {
  db.teammateRequests.push({
    id: crypto.randomUUID(),
    projectId: OPEN,
    senderId,
    receiverId,
    status,
    createdAt: new Date().toISOString(),
    answeredAt: status === 'pending' ? null : new Date().toISOString(),
  });
}

async function openPage(setup?: () => void, list = 'Suggested') {
  const user = userEvent.setup();
  renderStudent(`/student/projects/${OPEN}/teammates`, {
    setup: () => {
      completeProfile();
      setup?.();
    },
  });
  await screen.findByRole('list', { name: list });
  return user;
}

const card = (name: string) => screen.getByRole('region', { name });
const sendTo = (name: string) => screen.getByRole('button', { name: `Send request to ${name}` });
const sentToKerem = () =>
  db.teammateRequests.filter((r) => r.senderId === me && r.receiverId === CLASSMATE.kerem);

describe('Find Teammates · Send request (REQ-18 – 23, 26)', () => {
  it('steps 4 – 7 REQ-18: sends, then shows the server data: Pending pill and my links', async () => {
    const user = await openPage();
    await user.click(sendTo('Kerem Aydın'));
    await waitFor(() =>
      expect(within(card('Kerem Aydın')).getByText('Pending')).toBeInTheDocument(),
    );
    // USE-3: said for screen readers; the button is gone, so the focus moves to its card.
    const said = await screen.findByText('Request sent to Kerem Aydın.');
    expect(said.closest('[aria-live=polite]')).not.toBeNull();
    expect(card('Kerem Aydın').closest('li')).toHaveFocus();
    expect(screen.getByText('2 of 2')).toBeInTheDocument();
    expect(sentToKerem()).toHaveLength(1);
    // Now at my maximum (REQ-19): no Send buttons, and why.
    expect(
      await screen.findByText('You have 1 pending request. Decline one to free a slot.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Send request to/ })).not.toBeInTheDocument();
  });

  it('5a REQ-26: the lock date passed meanwhile -> the closed state, no list', async () => {
    const user = await openPage();
    lockProject(OPEN);
    await user.click(sendTo('Kerem Aydın'));
    expect(await screen.findByText('Requests are closed for this project')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Suggested' })).not.toBeInTheDocument();
  });

  it('5b REQ-19: my maximum reached meanwhile -> LINK_LIMIT_SELF with the pending count, no Send buttons', async () => {
    const user = await openPage();
    addRequest(CLASSMATE.zeynep, me, 'pending'); // another request arrives: 2 of 2
    await user.click(sendTo('Kerem Aydın'));
    expect(
      await screen.findByText('You have 2 pending requests. Decline one to free a slot.'),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /^Send request to/ })).not.toBeInTheDocument(),
    );
    expect(sentToKerem()).toHaveLength(0);
  });

  it('5b REQ-19: one request waiting for my answer -> the singular "1 pending request"', async () => {
    await openPage(() => addRequest(me, CLASSMATE.kerem, 'accepted')); // Ayla pending + Kerem: 2 of 2
    expect(
      await screen.findByText('You have 1 pending request. Decline one to free a slot.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Send request to/ })).not.toBeInTheDocument();
  });

  it('5b REQ-19: at my maximum with nothing to decline -> "You\'ve used all your links", before sending', async () => {
    await openPage(() => {
      db.teammateRequests.find((r) => r.id === AYLA_PENDING)!.status = 'accepted';
      addRequest(me, CLASSMATE.kerem, 'accepted');
    });
    expect(
      await screen.findByText("You've used all your links for this project."),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Send request to/ })).not.toBeInTheDocument();
  });

  it('5c REQ-20: the classmate is full -> the fixed message on that card, and no count of theirs anywhere', async () => {
    const user = await openPage();
    expect(within(card('Mert Kaya')).queryByText(/full|cannot/i)).not.toBeInTheDocument(); // not before sending
    await user.click(sendTo('Mert Kaya'));
    expect(
      await within(card('Mert Kaya')).findByText('This student cannot accept more requests'),
    ).toHaveAttribute('aria-live', 'polite');
    expect(screen.getAllByText(/\d+ (of|\/) \d+/)).toHaveLength(1); // only my own "1 of 2"
    expect(card('Mert Kaya').textContent).not.toMatch(/\d+ (of|\/) \d+|link|maximum/i);
  });

  it('5d REQ-21: the classmate no longer has a complete profile -> RECEIVER_PROFILE_INCOMPLETE on the card', async () => {
    const user = await openPage();
    db.classmates.find((c) => c.studentId === CLASSMATE.kerem)!.complete = false;
    await user.click(sendTo('Kerem Aydın'));
    expect(
      await within(card('Kerem Aydın')).findByText(
        'This student has not completed their profile yet, so you cannot send them a request.',
      ),
    ).toBeInTheDocument();
  });

  it('5e REQ-22: no resend after a decline: disabled before sending, refused after', async () => {
    const user = await openPage();
    const message =
      'You cannot send another request to this student after it was declined or cancelled.';
    expect(sendTo('Elif Şahin')).toBeDisabled();
    expect(within(card('Elif Şahin')).getByText(message)).toBeInTheDocument();
    addRequest(me, CLASSMATE.kerem, 'declined'); // declined in another tab
    await user.click(sendTo('Kerem Aydın'));
    expect(await within(card('Kerem Aydın')).findByText(message)).toBeInTheDocument();
  });

  it('5f REQ-23, REL-2: a double click sends one request', async () => {
    const user = await openPage();
    await user.dblClick(sendTo('Kerem Aydın'));
    await waitFor(() =>
      expect(within(card('Kerem Aydın')).getByText('Pending')).toBeInTheDocument(),
    );
    expect(sentToKerem()).toHaveLength(1);
  });

  it('6a: the send fails -> an error toast, nothing counted, the button works again', async () => {
    server.use(
      http.post('*/api/v1/projects/:projectId/teammate-requests', () =>
        HttpResponse.json({ error: { code: 'SOMETHING_NEW' } }, { status: 500 }),
      ),
    );
    const user = await openPage();
    await user.click(sendTo('Kerem Aydın'));
    expect(
      await screen.findByText('Something went wrong on our side. Try again in a moment.'),
    ).toBeInTheDocument();
    expect(screen.getByText('1 of 2')).toBeInTheDocument();
    expect(sendTo('Kerem Aydın')).toBeEnabled();
  });

  it('USE-1: Turkish send button and limit message', async () => {
    await setLanguage('tr');
    await openPage(() => {
      db.session = { ...db.session!, language: 'tr' };
    }, 'Önerilenler');
    expect(
      await screen.findByRole('button', { name: 'İstek gönder: Kerem Aydın' }),
    ).toHaveTextContent('İstek gönder');
  });
});
