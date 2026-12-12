import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Schemas } from '../../api';
import { setLanguage } from '../../i18n';
import { server } from '../../mocks/server';
import { dayPart } from './greeting';
import { renderStudent } from './renderStudent';

const PROJECTS = '*/api/v1/projects';

const project = (over: Partial<Schemas['StudentProjectListItem']> = {}) => ({
  id: '00000000-0000-4000-8000-000000000999',
  title: 'Mobile Apps Project',
  courseName: 'CS 350',
  lockAt: '2026-12-10T20:59:00Z',
  state: 'open' as const,
  findTeammates: 'open' as const,
  teamsPublished: false,
  profileComplete: true,
  ...over,
});

const onlyProject = (over: Partial<Schemas['StudentProjectListItem']>) =>
  server.use(http.get(PROJECTS, () => HttpResponse.json([project(over)])));

afterEach(() => {
  vi.useRealTimers();
});

describe('greeting by Istanbul time (D18)', () => {
  it.each([
    ['2026-11-26T06:00:00Z', 'morning'], // 09:00 in Istanbul
    ['2026-11-26T10:00:00Z', 'afternoon'], // 13:00
    ['2026-11-26T17:00:00Z', 'evening'], // 20:00
    ['2026-11-26T01:00:00Z', 'evening'], // 04:00
  ])('%s is %s', (iso, part) => {
    expect(dayPart(new Date(iso))).toBe(part);
  });
});

describe('Student Home (REQ-6, 13, 32)', () => {
  it('REQ-6: greets the student by first name with the date', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-26T17:00:00Z'));
    renderStudent('/student');
    expect(await screen.findByRole('heading', { name: 'Good evening, Demo' })).toBeInTheDocument();
    expect(screen.getByText('Thursday 26 November')).toBeInTheDocument();
  });

  it('REQ-32: one card per project with course, title, lock date and statuses', async () => {
    renderStudent('/student');
    const card = await screen.findByRole('region', { name: 'Databases Group Assignment' });
    expect(within(card).getByText('CS 240')).toBeInTheDocument();
    expect(within(card).getByText('Profile lock: 4 Dec 2026, 23:59')).toBeInTheDocument();
    expect(within(card).getByText('Profile complete')).toBeInTheDocument();
    expect(within(card).getByText('Requests closed')).toBeInTheDocument();
    expect(screen.getAllByRole('region', { name: /Project|Assignment/ })).toHaveLength(2);
  });

  it('profile incomplete: the card says so, offers Complete profile, and it is in Needs your attention', async () => {
    const { router } = renderStudent('/student');
    const card = await screen.findByRole('region', { name: 'Software Engineering Term Project' });
    expect(within(card).getByText('Profile incomplete')).toBeInTheDocument();
    expect(within(card).getByText('Requests open')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Needs your attention' })).toBeInTheDocument();
    expect(
      screen.getByText(
        'Your profile is incomplete for Software Engineering Term Project. Complete it before 11 Dec 2026, 23:59.',
      ),
    ).toBeInTheDocument();
    // USE-3: it navigates, so it is a link; in the card and in Needs your attention.
    for (const link of screen.getAllByRole('link', { name: 'Complete profile' }))
      expect(link).toHaveAttribute('href', '/student/profile');
    await userEvent.click(within(card).getByRole('link', { name: 'Complete profile' }));
    expect(router.state.location.pathname).toBe('/student/profile');
  });

  it('Open project leads to Find Teammates while teams are not published', async () => {
    const { router } = renderStudent('/student');
    const card = await screen.findByRole('region', { name: 'Databases Group Assignment' });
    await userEvent.click(within(card).getByRole('button', { name: 'Open project' }));
    expect(router.state.location.pathname).toMatch(/^\/student\/projects\/.+\/teammates$/);
  });

  it('Find Teammates off: the card shows "Requests off"', async () => {
    onlyProject({ findTeammates: 'off' });
    renderStudent('/student');
    const card = await screen.findByRole('region', { name: 'Mobile Apps Project' });
    expect(within(card).getByText('Requests off')).toBeInTheDocument();
  });

  it('published: the card shows "Published" and Open project leads to My team', async () => {
    onlyProject({ state: 'published', findTeammates: 'read_only', teamsPublished: true });
    const { router } = renderStudent('/student');
    const card = await screen.findByRole('region', { name: 'Mobile Apps Project' });
    expect(within(card).getByText('Published')).toBeInTheDocument();
    await userEvent.click(within(card).getByRole('button', { name: 'Open project' }));
    expect(router.state.location.pathname).toMatch(/\/team$/);
  });

  it('13a: no projects yet explains when they appear, and nothing needs attention', async () => {
    server.use(http.get(PROJECTS, () => HttpResponse.json([])));
    renderStudent('/student');
    expect(
      await screen.findByText(
        'No projects are available yet. They appear when an instructor adds your email to a class list.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Needs your attention' })).not.toBeInTheDocument();
  });

  it('13b: the list is unavailable: error banner with Try again (USE-5)', async () => {
    server.use(
      http.get(PROJECTS, () =>
        HttpResponse.json({ error: { code: 'INTERNAL_ERROR' } }, { status: 500 }),
      ),
    );
    renderStudent('/student');
    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't load your projects.");
    server.resetHandlers();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByRole('region', { name: 'Databases Group Assignment' }),
    ).toBeInTheDocument();
  });

  it('USE-1: the page is in Turkish when TR is chosen', async () => {
    await setLanguage('tr');
    // The account's saved language wins after login (LanguageSync), so the account says TR.
    server.use(
      http.get('*/api/v1/auth/me', () =>
        HttpResponse.json({
          id: '11111111-1111-4111-8111-111111111111',
          email: 'student@std.medipol.edu.tr',
          fullName: 'Demo Student',
          role: 'student',
          language: 'tr',
        }),
      ),
    );
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-26T06:00:00Z'));
    renderStudent('/student');
    expect(await screen.findByRole('heading', { name: 'Günaydın, Demo' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Projeleriniz' })).toBeInTheDocument();
    expect(screen.getByText('26 Kasım Perşembe')).toBeInTheDocument();
  });
});
