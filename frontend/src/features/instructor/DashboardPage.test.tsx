import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../mocks/db';
import { server } from '../../mocks/server';
import { renderApp } from '../../test/utils';
import { lockLine } from './lockLine';
import { i18n } from '../../i18n';

const url = (path: string) => `*/api/v1${path}`;

// "Now" for the relative lock dates: Fri 27 Nov 2026, 15:00 in Istanbul.
beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-11-27T12:00:00Z'), toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
});

const main = () => within(screen.getByRole('main'));

describe('Instructor dashboard', () => {
  it('lists my projects with their state and the next action', async () => {
    renderApp('/instructor', { role: 'instructor' });
    const term = await screen.findByRole('region', { name: 'Software Engineering Term Project' });
    expect(within(term).getByText('SE 301')).toBeInTheDocument();
    expect(within(term).getByText('Collecting profiles')).toBeInTheDocument();
    expect(within(term).getByText('48 students')).toBeInTheDocument();
    expect(within(term).getByRole('link', { name: /Open project/ })).toHaveAttribute(
      'href',
      `/instructor/projects/${db.projects[0].id}`,
    );

    const databases = screen.getByRole('region', { name: 'Databases Group Assignment' });
    expect(within(databases).getByText('Profiles locked')).toBeInTheDocument();
    expect(within(databases).getByRole('link', { name: /Generate teams/ })).toHaveAttribute(
      'href',
      `/instructor/projects/${db.projects[1].id}`,
    );
  });

  it('shows the title, the number of active projects and the lock date as one line', async () => {
    renderApp('/instructor', { role: 'instructor' });
    expect(await screen.findByRole('heading', { name: 'Projects', level: 1 })).toBeInTheDocument();
    expect(await screen.findByText('2 active')).toBeInTheDocument();
    const term = screen.getByRole('region', { name: 'Software Engineering Term Project' });
    expect(within(term).getByText('Locks 11 Dec · in 14 days')).toBeInTheDocument();
    const databases = screen.getByRole('region', { name: 'Databases Group Assignment' });
    expect(within(databases).getByText('Locks 4 Dec · in 7 days')).toBeInTheDocument();
  });

  it('writes the lock line in Istanbul calendar days, in English and Turkish', async () => {
    const now = new Date('2026-11-27T12:00:00Z');
    const t = i18n.t.bind(i18n);
    // 20:59 UTC on the 28th is 23:59 in Istanbul: tomorrow
    expect(lockLine('2026-11-28T20:59:00Z', t, now)).toBe('Locks 28 Nov · tomorrow');
    expect(lockLine('2026-11-29T20:59:00Z', t, now)).toBe('Locks 29 Nov · in 2 days');
    await i18n.changeLanguage('tr');
    expect(lockLine('2026-11-30T20:59:00Z', t, now)).toBe('Kilitlenme: 30 Kas · 3 gün sonra');
    await i18n.changeLanguage('en');
  });

  it('shows an empty state that points to Create project', async () => {
    server.use(http.get(url('/projects'), () => HttpResponse.json([])));
    renderApp('/instructor', { role: 'instructor' });
    expect(await screen.findByText('You have no projects yet')).toBeInTheDocument();
    // the header's button and the empty state's own (Figma frame 19)
    const links = main().getAllByRole('link', { name: 'New project' });
    expect(links).toHaveLength(2);
    for (const link of links) expect(link).toHaveAttribute('href', '/instructor/projects/new');
  });

  it('shows an error with a retry button when the list cannot be loaded', async () => {
    server.use(http.get(url('/projects'), () => HttpResponse.error()));
    renderApp('/instructor', { role: 'instructor' });
    const retry = await screen.findByRole('button', { name: 'Try again' }, { timeout: 5000 });
    server.resetHandlers();
    await userEvent.click(retry);
    expect(
      await screen.findByRole('region', { name: 'Software Engineering Term Project' }),
    ).toBeInTheDocument();
  });

  it('opens the Create Project form from the dashboard', async () => {
    const { router } = renderApp('/instructor', { role: 'instructor' });
    await screen.findByRole('region', { name: 'Software Engineering Term Project' });
    await userEvent.click(main().getByRole('link', { name: 'New project' }));
    expect(await screen.findByRole('heading', { name: 'Create project' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/instructor/projects/new');
  });
});

describe('Instructor Projects page (Figma frame 19)', () => {
  it('lists my projects under the Projects title, and the sidebar label is its current link', async () => {
    renderApp('/instructor/projects', { role: 'instructor' });
    expect(await screen.findByRole('heading', { name: 'Projects', level: 1 })).toBeInTheDocument();
    expect(
      await screen.findByRole('region', { name: 'Software Engineering Term Project' }),
    ).toBeInTheDocument();
    expect(screen.getByText('2 active')).toBeInTheDocument();
    const nav = within(screen.getByRole('navigation', { name: 'Main navigation' }));
    const label = nav.getByRole('link', { name: 'Projects' });
    expect(label).toHaveAttribute('href', '/instructor/projects');
    expect(label).toHaveAttribute('aria-current', 'page');
  });

  it('shows placeholder cards while loading', async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.get(url('/projects'), async () => {
        await gate;
      }),
    );
    renderApp('/instructor/projects', { role: 'instructor' });
    await screen.findByRole('main');
    expect(await main().findByRole('status', { name: 'Loading…' })).toBeInTheDocument();
    release();
    expect(
      await screen.findByRole('region', { name: 'Software Engineering Term Project' }),
    ).toBeInTheDocument();
    expect(main().queryByRole('status', { name: 'Loading…' })).not.toBeInTheDocument();
  });

  it('shows the empty state with New project when there are no projects', async () => {
    server.use(http.get(url('/projects'), () => HttpResponse.json([])));
    renderApp('/instructor/projects', { role: 'instructor' });
    expect(await screen.findByText('You have no projects yet')).toBeInTheDocument();
    expect(main().getAllByRole('link', { name: 'New project' })).toHaveLength(2);
  });

  it('shows the error with Try again when the list cannot be loaded', async () => {
    server.use(http.get(url('/projects'), () => HttpResponse.error()));
    renderApp('/instructor/projects', { role: 'instructor' });
    await screen.findByRole('main');
    const alert = await main().findByRole('alert', {}, { timeout: 5000 });
    expect(alert).toHaveTextContent(
      'Cannot reach the server. Check your connection and try again.',
    );
    server.resetHandlers();
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByRole('region', { name: 'Software Engineering Term Project' }),
    ).toBeInTheDocument();
  });
});
