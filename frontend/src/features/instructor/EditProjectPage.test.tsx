import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Schemas } from '../../api';
import { db } from '../../mocks/db';
import { server } from '../../mocks/server';
import { renderApp } from '../../test/utils';

const url = (path: string) => `*/api/v1${path}`;

// 901 is open (locks 11 Dec, requests on, max 2); 902 is locked (its lock date has passed).
const OPEN = '00000000-0000-4000-8000-000000000901';
const LOCKED = '00000000-0000-4000-8000-000000000902';

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-11-27T12:00:00Z'), toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
  server.events.removeAllListeners();
});

async function openEdit(projectId: string) {
  const view = renderApp(`/instructor/projects/${projectId}/edit`, { role: 'instructor' });
  await screen.findByRole('heading', { name: 'Edit settings', level: 1 });
  return view;
}

function recordPatches() {
  const bodies: Schemas['ProjectUpdate'][] = [];
  server.events.on('request:start', ({ request }) => {
    if (request.method === 'PATCH')
      void request
        .clone()
        .json()
        .then((body) => bodies.push(body as Schemas['ProjectUpdate']));
  });
  return bodies;
}

describe('Edit Project', () => {
  it('saves only the changed settings and returns to the project page', async () => {
    const user = userEvent.setup();
    const patches = recordPatches();
    const { router } = await openEdit(OPEN);

    expect(screen.getByLabelText(/Project title/)).toHaveValue('Software Engineering Term Project');
    expect(screen.getByLabelText(/Profile lock date and time/)).toHaveValue('2026-12-11T23:59');

    await user.clear(screen.getByLabelText(/Project title/));
    await user.type(screen.getByLabelText(/Project title/), 'SE Term Project');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Settings saved.')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/instructor/projects/${OPEN}`);
    expect(screen.getByRole('heading', { name: 'SE Term Project', level: 1 })).toBeInTheDocument();
    expect(patches).toEqual([{ title: 'SE Term Project' }]);
  });

  it('moves the lock date to a future date and says students are notified (REQ-38, REQ-39)', async () => {
    const user = userEvent.setup();
    const patches = recordPatches();
    await openEdit(OPEN);
    const lock = screen.getByLabelText(/Profile lock date and time/);
    await user.clear(lock);
    await user.type(lock, '2026-12-15T23:59');
    expect(
      screen.getByText('Students on the class list are notified when the lock date changes.'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByText('Settings saved.');
    expect(patches).toEqual([{ lockAt: '2026-12-15T20:59:00Z' }]);
    expect(db.projectDetails[OPEN].lockAt).toBe('2026-12-15T20:59:00Z');
  });

  it('rejects a lock date in the past and a minimum above the maximum (REQ-36)', async () => {
    const user = userEvent.setup();
    const patches = recordPatches();
    await openEdit(OPEN);
    const lock = screen.getByLabelText(/Profile lock date and time/);
    await user.clear(lock);
    await user.type(lock, '2026-11-20T10:00');
    const min = screen.getByLabelText(/Minimum team size/);
    await user.clear(min);
    await user.type(min, '6');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('The lock date must be in the future.')).toBeInTheDocument();
    expect(
      screen.getAllByText('The minimum team size cannot be larger than the maximum.'),
    ).toHaveLength(2);
    expect(patches).toHaveLength(0);
  });

  it('warns before requests are withdrawn (REQ-40)', async () => {
    const user = userEvent.setup();
    await openEdit(OPEN);
    const max = screen.getByLabelText(/Maximum requests per student/);
    await user.clear(max);
    await user.type(max, '1');
    expect(
      screen.getByText(/Lowering the maximum withdraws the pending requests/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: /Students can send teammate requests/ }));
    expect(screen.getByText(/Turning requests off withdraws every request/)).toBeInTheDocument();
  });

  it('keeps the lock date read-only once it has passed and still saves other settings', async () => {
    const user = userEvent.setup();
    const patches = recordPatches();
    await openEdit(LOCKED);
    const lock = screen.getByLabelText(/Profile lock date and time/);
    expect(lock).toHaveAttribute('readonly');
    expect(
      screen.getByText('The profile lock date has passed, so it can no longer be changed.'),
    ).toBeInTheDocument();

    const max = screen.getByLabelText(/Maximum team size/);
    await user.clear(max);
    await user.type(max, '6');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByText('Settings saved.');
    expect(patches).toEqual([{ maxTeamSize: 6 }]);
  });

  it('says so when nothing has changed', async () => {
    const user = userEvent.setup();
    const patches = recordPatches();
    await openEdit(OPEN);
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Nothing has changed yet.')).toBeInTheDocument();
    expect(patches).toHaveLength(0);
  });

  it('shows the server reason when the lock date passed meanwhile', async () => {
    const user = userEvent.setup();
    server.use(
      http.patch(url('/projects/:projectId'), () =>
        HttpResponse.json({ error: { code: 'LOCK_DATE_PASSED' } }, { status: 409 }),
      ),
    );
    await openEdit(OPEN);
    const lock = screen.getByLabelText(/Profile lock date and time/);
    await user.clear(lock);
    await user.type(lock, '2026-12-15T23:59');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('The settings were not saved')).toBeInTheDocument();
    expect(
      screen.getByText('The profile lock date has passed and can no longer be changed.'),
    ).toBeInTheDocument();
  });

  it('shows server field problems under the matching inputs', async () => {
    const user = userEvent.setup();
    server.use(
      http.patch(url('/projects/:projectId'), () =>
        HttpResponse.json(
          { error: { code: 'VALIDATION_ERROR', fields: { title: 'TOO_LONG' } } },
          { status: 422 },
        ),
      ),
    );
    await openEdit(OPEN);
    await user.type(screen.getByLabelText(/Project title/), '!');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(screen.getByLabelText(/Project title/)).toHaveAttribute('aria-invalid', 'true'),
    );
  });

  it('is not editable once teams are published', async () => {
    renderApp(`/instructor/projects/${LOCKED}/edit`, { role: 'instructor' });
    db.projectDetails[LOCKED].state = 'published';
    expect(
      await screen.findByText('Teams are published, so the settings can no longer be changed.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
  });
});
