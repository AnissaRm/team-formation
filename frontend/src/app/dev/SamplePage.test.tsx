import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from '../../mocks/server';
import { renderApp } from '../../test/utils';

const url = (path: string) => `*/api/v1${path}`;

describe('SamplePage (the pattern for every screen)', () => {
  it('lists the shared skills', async () => {
    renderApp('/dev/sample', { role: 'student' });
    expect(await screen.findByText('Python')).toBeInTheDocument();
    expect(screen.getByText(/shown in Istanbul time: 20 Nov 2026, 23:59/)).toBeInTheDocument();
  });

  it('shows the empty state with what to do next', async () => {
    server.use(http.get(url('/skills'), () => HttpResponse.json([])));
    renderApp('/dev/sample', { role: 'instructor' });
    expect(
      await screen.findByText('There are no skills yet. Add the first one below.'),
    ).toBeInTheDocument();
  });

  it('shows the error state and retries', async () => {
    server.use(http.get(url('/skills'), () => HttpResponse.error()));
    renderApp('/dev/sample', { role: 'student' });
    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(
      screen.getByText('Cannot reach the server. Check your connection and try again.'),
    ).toBeInTheDocument();
    server.resetHandlers();
    await userEvent.click(retry);
    expect(await screen.findByText('Python')).toBeInTheDocument();
  });

  it('shows a toast with retry for an unexpected server error', async () => {
    server.use(http.get(url('/skills'), () => new HttpResponse(null, { status: 500 })));
    renderApp('/dev/sample', { role: 'student' });
    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
  });

  it('validates the form before calling the server', async () => {
    renderApp('/dev/sample', { role: 'instructor' });
    await screen.findByText('Python');
    await userEvent.click(screen.getByRole('button', { name: 'Add skill' }));
    expect(await screen.findByText('Enter a skill name.')).toBeInTheDocument();
  });

  it('adds a skill and shows what the server now has', async () => {
    renderApp('/dev/sample', { role: 'instructor' });
    await screen.findByText('Python');
    await userEvent.type(screen.getByLabelText('Skill name'), 'Rust');
    await userEvent.click(screen.getByRole('button', { name: 'Add skill' }));
    expect(await screen.findByText('“Rust” was added to the shared list.')).toBeInTheDocument();
    expect(
      await screen.findByText('Rust', { selector: '.mantine-Badge-label' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Skill name')).toHaveValue('');
  });

  it('says so when the name already exists (ignoring case) and shows the existing entry', async () => {
    renderApp('/dev/sample', { role: 'instructor' });
    await screen.findByText('Python');
    await userEvent.type(screen.getByLabelText('Skill name'), 'python');
    await userEvent.click(screen.getByRole('button', { name: 'Add skill' }));
    expect(
      await screen.findByText('“Python” already exists, so the existing entry is shown.'),
    ).toBeInTheDocument();
  });

  it('explains that only instructors can add skills when a student tries (403)', async () => {
    renderApp('/dev/sample', { role: 'student' });
    await screen.findByText('Python');
    await userEvent.type(screen.getByLabelText('Skill name'), 'Rust');
    await userEvent.click(screen.getByRole('button', { name: 'Add skill' }));
    expect(await screen.findByText('Only instructors can add skills.')).toBeInTheDocument();
  });

  it('shows the 422 field problem under the input', async () => {
    server.use(
      http.post(url('/skills'), () =>
        HttpResponse.json(
          { error: { code: 'VALIDATION_ERROR', fields: { name: 'invalid' } } },
          { status: 422 },
        ),
      ),
    );
    renderApp('/dev/sample', { role: 'instructor' });
    await screen.findByText('Python');
    await userEvent.type(screen.getByLabelText('Skill name'), 'X');
    await userEvent.click(screen.getByRole('button', { name: 'Add skill' }));
    expect(await screen.findByText('This value is not valid.')).toBeInTheDocument();
  });

  it('disables the button while the request is running (REL-2)', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.post(url('/skills'), async () => {
        await gate;
        return HttpResponse.json(
          { id: '00000000-0000-4000-8000-000000000999', name: 'Slow' },
          { status: 201 },
        );
      }),
    );
    renderApp('/dev/sample', { role: 'instructor' });
    await screen.findByText('Python');
    await userEvent.type(screen.getByLabelText('Skill name'), 'Slow');
    const button = screen.getByRole('button', { name: 'Add skill' });
    await userEvent.click(button);
    await waitFor(() => expect(button).toBeDisabled());
    release();
    await waitFor(() => expect(button).toBeEnabled());
  });
});
