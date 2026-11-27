import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { db } from '../../mocks/db';
import { server } from '../../mocks/server';
import { renderApp } from '../../test/utils';

const url = (path: string) => `*/api/v1${path}`;

describe('Instructor dashboard', () => {
  it('lists my projects with their state and the next action', async () => {
    renderApp('/instructor', { role: 'instructor' });
    const term = await screen.findByRole('region', { name: 'Software Engineering Term Project' });
    expect(within(term).getByText('SE 301')).toBeInTheDocument();
    expect(within(term).getByText('Open')).toBeInTheDocument();
    expect(within(term).getByText('48 students')).toBeInTheDocument();
    expect(within(term).getByRole('link', { name: /Open project/ })).toHaveAttribute(
      'href',
      `/instructor/projects/${db.projects[0].id}`,
    );

    const databases = screen.getByRole('region', { name: 'Databases Group Assignment' });
    expect(within(databases).getByText('Profiles locked')).toBeInTheDocument();
    expect(within(databases).getByRole('link', { name: /Generate teams/ })).toHaveAttribute(
      'href',
      `/instructor/projects/${db.projects[1].id}/teams`,
    );
  });

  it('shows the lock date in Istanbul time', async () => {
    renderApp('/instructor', { role: 'instructor' });
    const term = await screen.findByRole('region', { name: 'Software Engineering Term Project' });
    // 20:59 UTC is 23:59 in Istanbul (D18)
    expect(within(term).getByText(/20 Nov 2026, 23:59/)).toBeInTheDocument();
  });

  it('shows an empty state that points to Create project', async () => {
    server.use(http.get(url('/projects'), () => HttpResponse.json([])));
    renderApp('/instructor', { role: 'instructor' });
    expect(await screen.findByText('You have no projects yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create project' })).toHaveAttribute(
      'href',
      '/instructor/projects/new',
    );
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
    await userEvent.click(screen.getByRole('link', { name: 'Create project' }));
    expect(await screen.findByRole('heading', { name: 'Create project' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/instructor/projects/new');
  });
});
