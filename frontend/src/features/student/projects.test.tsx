import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Schemas } from '../../api';
import { server } from '../../mocks/server';
import { renderStudent } from './renderStudent';

const PROJECTS = '*/api/v1/projects';
type Item = Schemas['StudentProjectListItem'];

const onlyProject = (over: Partial<Item>) =>
  server.use(
    http.get(PROJECTS, () =>
      HttpResponse.json([
        {
          id: '00000000-0000-4000-8000-000000000999',
          title: 'Mobile Apps',
          courseName: 'CS 350',
          lockAt: '2026-11-24T21:30:00Z', // 25 Nov, 00:30 in Istanbul
          state: 'open',
          findTeammates: 'open',
          teamsPublished: false,
          profileComplete: true,
          ...over,
        } satisfies Item,
      ]),
    ),
  );

const card = (name = 'Mobile Apps') => screen.findByRole('region', { name });

/** Answers the page's phone media query as a 360 px screen would. */
const onPhone = () =>
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) =>
      ({
        matches: query.includes('max-width'),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
      }) as unknown as MediaQueryList,
  );

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Projects list (REQ-6, REQ-32)', () => {
  it('shows every project with its course and lock date', async () => {
    renderStudent('/student/projects');
    expect(screen.queryByRole('heading', { name: 'Your projects' })).not.toBeInTheDocument();
    const databases = within(await card('Databases Group Assignment'));
    expect(databases.getByText('CS 240')).toBeInTheDocument();
    expect(databases.getByText('Profile lock: 4 Dec 2026, 23:59')).toBeInTheDocument();
    expect(await card('Software Engineering Term Project')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Projects', level: 1 })).toBeInTheDocument();
    expect(screen.getByText('Projects your instructors added you to')).toBeInTheDocument();
  });

  it('shows the lock date in Istanbul time (D18)', async () => {
    onlyProject({});
    renderStudent('/student/projects');
    expect(within(await card()).getByText('Profile lock: 25 Nov 2026, 00:30')).toBeInTheDocument();
  });

  it.each<[string, Partial<Item>, string[]]>([
    ['requests open', {}, ['Profile complete', 'Requests open']],
    ['requests off', { findTeammates: 'off' }, ['Profile complete', 'Requests off']],
    [
      'locked with an incomplete profile',
      { state: 'locked', findTeammates: 'read_only', profileComplete: false },
      ['Profile incomplete', 'Requests closed'],
    ],
    [
      'published',
      { state: 'published', findTeammates: 'read_only', teamsPublished: true },
      ['Profile complete', 'Team published'],
    ],
  ])('status: %s', async (_name, over, labels) => {
    onlyProject(over);
    renderStudent('/student/projects');
    const item = within(await card());
    for (const label of labels) expect(item.getByText(label)).toBeInTheDocument();
  });

  it.each<[string, Partial<Item>, string]>([
    ['open', {}, 'Requests open until 25 Nov'],
    ['published', { state: 'published', teamsPublished: true }, 'Team published'],
  ])('phone, %s: one status line (USE-2)', async (_name, over, label) => {
    onPhone();
    onlyProject(over);
    renderStudent('/student/projects');
    const item = within(await card());
    expect(item.getByText(label)).toBeInTheDocument();
    expect(item.queryByText('Profile complete')).not.toBeInTheDocument();
  });

  it.each<[string, Partial<Item>]>([
    ['before the lock', {}],
    ['after the lock', { state: 'locked', findTeammates: 'read_only' }],
    ['after publication', { state: 'published', findTeammates: 'read_only', teamsPublished: true }],
  ])('phone, incomplete profile %s: the line says so instead (D5)', async (_name, over) => {
    onPhone();
    onlyProject({ ...over, profileComplete: false });
    renderStudent('/student/projects');
    const item = within(await card());
    expect(item.getByText('Profile incomplete')).toBeInTheDocument();
    expect(item.queryByText(/^Requests|^Team published/)).not.toBeInTheDocument();
  });

  it.each<[string, Partial<Item>, string, RegExp]>([
    ['Find teammates before publication', {}, 'Open project', /999\/teammates$/],
    ['My team once published', { teamsPublished: true }, 'Open project', /999\/team$/],
    ['My profile while incomplete', { profileComplete: false }, 'Complete profile', /\/profile$/],
  ])('the action leads to %s', async (_name, over, name, href) => {
    onlyProject(over);
    renderStudent('/student/projects');
    const link = within(await card()).getByRole('link', { name });
    expect(link.getAttribute('href')).toMatch(href);
  });

  it('USE-5: skeleton cards while loading', async () => {
    server.use(http.get(PROJECTS, () => delay('infinite')));
    renderStudent('/student/projects');
    expect(await screen.findByRole('status', { name: 'Loading your projects…' })).toBeVisible();
  });

  it('empty: explains when projects appear', async () => {
    server.use(http.get(PROJECTS, () => HttpResponse.json([])));
    renderStudent('/student/projects');
    expect(await screen.findByText(/^No projects are available yet\./)).toBeInTheDocument();
  });

  it('USE-5: an error with Try again, then the list', async () => {
    server.use(
      http.get(PROJECTS, () =>
        HttpResponse.json({ error: { code: 'INTERNAL_ERROR' } }, { status: 500 }),
      ),
    );
    renderStudent('/student/projects');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Something went wrong on our side. Try again in a moment.',
    );
    server.resetHandlers();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await card('Databases Group Assignment')).toBeInTheDocument();
  });
});
