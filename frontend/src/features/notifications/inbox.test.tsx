import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { db } from '../../mocks/db';
import { server } from '../../mocks/server';
import { renderApp } from '../../test/utils';
import { i18n } from '../../i18n';
import { linkOf, messageOf, type Notification } from './notifications';

// Inbox (Figma frame 07, REQ-7). Seed: "added to project" (19 Nov) and a request from Demo
// Classmate (20 Nov), both unread, on project 901.
const OPEN = '00000000-0000-4000-8000-000000000901';
const url = (path: string) => `*/api/v1${path}`;
const main = () => within(screen.getByRole('main'));

const item = (type: Notification['type'], payload: Partial<Notification['payload']> = {}) =>
  ({
    id: 'n1',
    type,
    projectId: OPEN,
    payload: { projectTitle: 'SE 301 project', ...payload },
    createdAt: '2026-12-01T09:00:00Z',
    readAt: null,
  }) satisfies Notification;

describe('Inbox (Figma frame 07)', () => {
  it('lists every notification, newest first, with its project and the unread count', async () => {
    renderApp('/student/inbox', { role: 'student' });
    const list = await screen.findByRole('list', { name: 'Earlier' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Demo Classmate sent you a teammate request, unread');
    expect(rows[0]).toHaveTextContent('Software Engineering Term Project ·');
    expect(rows[1]).toHaveTextContent('You were added to Software Engineering Term Project');
    expect(main().getByText('2 unread notifications')).toBeInTheDocument();
  });

  it('marks one as read when it is opened, and goes to its page', async () => {
    const { router } = renderApp('/student/inbox', { role: 'student' });
    await userEvent.click(
      await screen.findByRole('link', { name: 'Demo Classmate sent you a teammate request' }),
    );
    expect(router.state.location.pathname).toBe(`/student/projects/${OPEN}/teammates`);
    expect(router.state.location.search).toBe('?tab=requests');
    expect(db.notifications.find((n) => n.type === 'request_received')?.readAt).not.toBeNull();
    expect(db.notifications.find((n) => n.type === 'added_to_project')?.readAt).toBeNull();
  });

  it('marks all as read', async () => {
    renderApp('/student/inbox', { role: 'student' });
    await screen.findByRole('list', { name: 'Earlier' });
    await userEvent.click(main().getByRole('button', { name: 'Mark all as read' }));
    expect(await main().findByText('Everything is read.')).toBeInTheDocument();
    expect(main().queryByRole('button', { name: 'Mark all as read' })).not.toBeInTheDocument();
    expect(db.notifications.every((n) => n.readAt !== null)).toBe(true);
  });

  it('groups Today and Earlier, in Istanbul days (#139)', async () => {
    renderApp('/student/inbox', { role: 'student' });
    // 21:30 UTC yesterday is already today in Istanbul (UTC+3).
    const now = new Date();
    const lateYesterdayUtc = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1, 21, 30),
    );
    const todayInIstanbul = now.getUTCHours() < 21 ? lateYesterdayUtc : now;
    db.notifications = [
      {
        ...item('teams_published', { teamNumber: 3 }),
        id: 'today',
        createdAt: todayInIstanbul.toISOString(),
      },
      ...db.notifications,
    ];
    const today = await screen.findByRole('list', { name: 'Today' });
    expect(within(today).getAllByRole('listitem')).toHaveLength(1);
    expect(today).toHaveTextContent('Teams are published: you are in Team 3');
    const earlier = screen.getByRole('list', { name: 'Earlier' });
    expect(within(earlier).getAllByRole('listitem')).toHaveLength(2);
    expect(main().getByRole('heading', { name: 'Today', level: 2 })).toBeInTheDocument();
  });

  it('has Review on a received request and See team on published teams (#139)', async () => {
    const { router } = renderApp('/student/inbox', { role: 'student' });
    db.notifications = [
      { ...item('teams_published', { teamNumber: 3 }), id: 'published' },
      ...db.notifications,
    ];
    const earlier = await screen.findByRole('list', { name: 'Earlier' });
    const rows = within(earlier).getAllByRole('listitem');
    expect(within(rows[0]).getByRole('link', { name: /^See team: / })).toHaveAttribute(
      'href',
      `/student/projects/${OPEN}/team`,
    );
    // The "added to project" row has no inline action.
    expect(within(rows[2]).getAllByRole('link')).toHaveLength(1);
    await userEvent.click(
      within(rows[1]).getByRole('link', {
        name: 'Review: Demo Classmate sent you a teammate request',
      }),
    );
    expect(router.state.location.search).toBe('?tab=requests');
    expect(db.notifications.find((n) => n.type === 'request_received')?.readAt).not.toBeNull();
  });

  it('says so when there are no notifications', async () => {
    renderApp('/student/inbox', { role: 'student' });
    db.notifications = [];
    expect(await screen.findByText('You have no notifications.')).toBeInTheDocument();
  });

  it('shows placeholders while loading', async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.get(url('/notifications'), async () => {
        await gate;
      }),
    );
    renderApp('/student/inbox', { role: 'student' });
    await screen.findByRole('heading', { name: 'Inbox', level: 1 });
    expect(main().getByRole('status', { name: 'Loading…' })).toBeInTheDocument();
    release();
    expect(await screen.findByRole('list', { name: 'Earlier' })).toBeInTheDocument();
  });

  it('shows the error with Try again when the list cannot be loaded', async () => {
    server.use(http.get(url('/notifications'), () => HttpResponse.error()));
    renderApp('/student/inbox', { role: 'student' });
    await screen.findByRole('main');
    const alert = await main().findByRole('alert', {}, { timeout: 5000 });
    expect(alert).toHaveTextContent('Cannot reach the server.');
    server.resetHandlers();
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('list', { name: 'Earlier' })).toBeInTheDocument();
  });

  it('is reached from the bell with See all', async () => {
    const { router } = renderApp('/student', { role: 'student' });
    await userEvent.click(await screen.findByRole('button', { name: '2 unread notifications' }));
    await userEvent.click(await screen.findByRole('link', { name: 'See all' }));
    expect(router.state.location.pathname).toBe('/student/inbox');
    expect(await screen.findByRole('heading', { name: 'Inbox', level: 1 })).toBeInTheDocument();
  });
});

describe('notification texts and links', () => {
  const t = i18n.t.bind(i18n);
  it('writes each type with its payload, in English and Turkish', async () => {
    expect(messageOf(item('teams_published', { teamNumber: 3 }), t)).toBe(
      'Teams are published: you are in Team 3',
    );
    expect(messageOf(item('request_accepted', { otherStudentName: 'Ali Demir' }), t)).toBe(
      'Ali Demir accepted your teammate request',
    );
    expect(messageOf(item('request_expired'), t)).toBe(
      'Your teammate request with A classmate expired',
    );
    expect(messageOf(item('lock_date_changed', { newLockAt: '2026-12-11T20:59:00Z' }), t)).toMatch(
      /^The profile lock date is now 11 Dec 2026/,
    );
    await i18n.changeLanguage('tr');
    expect(messageOf(item('team_changed', { teamNumber: 2 }), t)).toBe(
      'Takımınız değişti: artık Takım 2 içindesiniz',
    );
    await i18n.changeLanguage('en');
  });

  it("leads to the project's page for the type", () => {
    const base = `/student/projects/${OPEN}`;
    expect(linkOf(item('added_to_project'))).toBe(`${base}/requirements`);
    expect(linkOf(item('lock_date_changed'))).toBe(`${base}/requirements`);
    expect(linkOf(item('request_declined'))).toBe(`${base}/teammates?tab=requests`);
    expect(linkOf(item('team_changed'))).toBe(`${base}/team`);
    expect(linkOf({ ...item('team_changed'), projectId: null })).toBeNull();
  });
});
