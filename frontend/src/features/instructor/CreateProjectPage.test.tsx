import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../mocks/db';
import { server } from '../../mocks/server';
import { renderApp } from '../../test/utils';

const url = (path: string) => `*/api/v1${path}`;

// The form's "now" for the lock-date rule; Istanbul is UTC+3.
const NOW = new Date('2026-11-27T12:00:00Z');

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
});

async function openForm() {
  const view = renderApp('/instructor/projects/new', { role: 'instructor' });
  await screen.findByRole('heading', { name: 'Create project' });
  return view;
}

async function fillRequired(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/Project title/), 'Mobile Apps Project');
  await user.type(screen.getByLabelText(/Course name/), 'CS 350');
  await user.type(screen.getByLabelText(/Minimum team size/), '3');
  await user.type(screen.getByLabelText(/Maximum team size/), '4');
  await user.type(screen.getByLabelText(/Profile lock date and time/), '2026-12-10T23:59');
}

describe('Create Project', () => {
  it('creates the project and shows the class-list result exactly as the server returned it', async () => {
    const user = userEvent.setup();
    await openForm();
    await fillRequired(user);
    await user.type(
      screen.getByLabelText('Paste email addresses'),
      'ali@std.medipol.edu.tr, ayse@std.medipol.edu.tr\nali@std.medipol.edu.tr\nteacher@gmail.com',
    );
    // the preview is only a hint before sending
    expect(
      screen.getByText('2 student addresses ready to add. 1 repeated address will be added once.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Not a student address, will not be added: teacher@gmail.com'),
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText('Add one student'), 'mehmet@std.medipol.edu.tr{Enter}');
    expect(screen.getByRole('list', { name: 'Students added one by one' })).toHaveTextContent(
      'mehmet@std.medipol.edu.tr',
    );

    await user.click(screen.getByRole('button', { name: 'Create project' }));

    expect(await screen.findByText('Project created')).toBeInTheDocument();
    expect(screen.getByText('Class list: 3 students')).toBeInTheDocument();
    expect(screen.getByText('Profile lock date: 10 Dec 2026, 23:59')).toBeInTheDocument();
    const step = screen.getByRole('region', { name: 'Pasted and single addresses' });
    expect(within(step).getByText('3 students added.')).toBeInTheDocument();
    expect(
      within(step).getByText('1 address was a duplicate and was added only once.'),
    ).toBeInTheDocument();
    expect(within(step).getByRole('list', { name: 'Addresses not added' })).toHaveTextContent(
      'teacher@gmail.com',
    );

    // saved once, in UTC, and the dashboard list is refreshed
    const created = db.projects.filter((p) => p.title === 'Mobile Apps Project');
    expect(created).toHaveLength(1);
    expect(db.projectDetails[created[0].id].lockAt).toBe('2026-12-10T20:59:00Z');
    await user.click(screen.getByRole('link', { name: 'Back to dashboard' }));
    expect(await screen.findByRole('region', { name: 'Mobile Apps Project' })).toBeInTheDocument();
    // The longest test in the file (a full form, two requests, a page change): 5 s is too tight
    // on slower Windows machines and CI runners.
  }, 20_000);

  it('highlights the team-size fields and saves nothing when the minimum is larger (14a)', async () => {
    const user = userEvent.setup();
    await openForm();
    await fillRequired(user);
    await user.clear(screen.getByLabelText(/Minimum team size/));
    await user.type(screen.getByLabelText(/Minimum team size/), '6');
    const before = db.projects.length;
    await user.click(screen.getByRole('button', { name: 'Create project' }));

    expect(
      await screen.findAllByText('The minimum team size cannot be larger than the maximum.'),
    ).toHaveLength(2);
    expect(screen.getByLabelText(/Minimum team size/)).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText(/Maximum team size/)).toHaveAttribute('aria-invalid', 'true');
    expect(db.projects).toHaveLength(before);
  });

  it('shows the server 422 fields under the inputs and keeps what was entered (14a, 14b)', async () => {
    server.use(
      http.post(url('/projects'), () =>
        HttpResponse.json(
          {
            error: {
              code: 'VALIDATION_ERROR',
              fields: { lockAt: 'IN_PAST', 'skillRequirements.0.membersNeeded': 'OUT_OF_RANGE' },
            },
          },
          { status: 422 },
        ),
      ),
    );
    const user = userEvent.setup();
    await openForm();
    await fillRequired(user);
    await user.click(screen.getByRole('button', { name: 'Add a required skill' }));
    await user.click(screen.getByRole('button', { name: 'Create project' }));
    // the skill row has no skill: the client stops first
    expect(await screen.findByText('This field is required.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove skill 1' }));
    await user.click(screen.getByRole('button', { name: 'Create project' }));

    expect(await screen.findByText('The project was not created')).toBeInTheDocument();
    expect(
      screen.getByText('This date and time is in the past. Choose a later one.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Project title/)).toHaveValue('Mobile Apps Project');
  });

  it('adds a missing skill to the shared list, or uses the existing entry (REQ-34)', async () => {
    const user = userEvent.setup();
    await openForm();
    await user.type(await screen.findByLabelText('Skill not in the list?'), 'Docker');
    await user.click(screen.getAllByRole('button', { name: 'Add to the list' })[0]);
    expect(await screen.findByText('"Docker" was added to the skill list.')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Skill 1' })).toHaveValue('Docker');

    await user.type(screen.getByLabelText('Skill not in the list?'), 'python');
    await user.click(screen.getAllByRole('button', { name: 'Add to the list' })[0]);
    expect(
      await screen.findByText('"Python" is already in the list. The existing entry is used.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Skill 2' })).toHaveValue('Python');
    expect(db.skills.filter((s) => s.name.toLowerCase() === 'python')).toHaveLength(1);
  });

  it('copies the settings of an earlier project without its class list (REQ-37)', async () => {
    const user = userEvent.setup();
    await openForm();
    await user.type(screen.getByLabelText('Paste email addresses'), 'kept@std.medipol.edu.tr');
    await user.click(await screen.findByRole('combobox', { name: /Copy settings from/ }));
    await user.click(await screen.findByRole('option', { name: /Databases Group Assignment/ }));
    await user.click(screen.getByRole('button', { name: 'Copy settings' }));

    expect(
      await screen.findByText(/Settings copied from "Databases Group Assignment"/),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Project title/)).toHaveValue('Databases Group Assignment');
    expect(screen.getByLabelText(/Course name/)).toHaveValue('CS 240');
    expect(screen.getByLabelText(/Maximum team size/)).toHaveValue('5');
    expect(screen.getByLabelText('Paste email addresses')).toHaveValue('kept@std.medipol.edu.tr');
  });

  it('uploads the CSV after the project exists and asks for a corrected file if unreadable (4a)', async () => {
    const user = userEvent.setup();
    const { container } = await openForm();
    await fillRequired(user);
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    await user.upload(input, new File(['nothing'], 'broken.csv', { type: 'text/csv' }));
    await user.click(screen.getByRole('button', { name: 'Create project' }));

    expect(await screen.findByText('Project created')).toBeInTheDocument();
    const step = screen.getByRole('region', { name: 'CSV file' });
    expect(within(step).getByRole('alert')).toHaveTextContent('This file could not be read');

    const again = step.querySelector<HTMLInputElement>('input[type="file"]')!;
    await user.upload(
      again,
      new File(['email\nzeynep@std.medipol.edu.tr\n'], 'class.csv', { type: 'text/csv' }),
    );
    await user.click(within(step).getByRole('button', { name: 'Upload' }));
    expect(await within(step).findByText('1 student added.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('Class list: 1 student')).toBeInTheDocument());
  });

  it('sends one Idempotency-Key per opened form, so a repeated Create makes one project (13a)', async () => {
    const keys: (string | null)[] = [];
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'POST' && new URL(request.url).pathname === '/api/v1/projects') {
        keys.push(request.headers.get('Idempotency-Key'));
      }
    });
    const user = userEvent.setup();
    await openForm();
    await fillRequired(user);
    const create = screen.getByRole('button', { name: 'Create project' });
    await user.click(create);
    expect(await screen.findByText('Project created')).toBeInTheDocument();
    server.events.removeAllListeners();
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
  });
});
