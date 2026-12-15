import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import {
  AppHeader,
  Button,
  ButtonLink,
  Card,
  CardFooter,
  CardHeader,
  CardSection,
  PasswordField,
  StatusBadge,
  TextField,
} from '.';
import { renderUi } from '../test/renderUi';

describe('Button', () => {
  it('runs its action and marks its kind', async () => {
    const onClick = vi.fn();
    renderUi(
      <Button kind="secondary" onClick={onClick}>
        Save
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button).toHaveAttribute('data-kind', 'secondary');
    await userEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('is disabled while loading, so a command is not sent twice (REL-2)', async () => {
    const onClick = vi.fn();
    renderUi(
      <Button loading onClick={onClick}>
        Save
      </Button>,
    );
    const button = screen.getByRole('button');
    expect(button).toBeDisabled();
    await userEvent.click(button).catch(() => {});
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe('ButtonLink', () => {
  it('is a link with the primary look by default, and navigates', async () => {
    renderUi(
      <MemoryRouter>
        <Routes>
          <Route
            path="/"
            element={<ButtonLink to="/student/profile">Go to my profile</ButtonLink>}
          />
          <Route path="/student/profile" element={<p>My profile page</p>} />
        </Routes>
      </MemoryRouter>,
    );
    const link = screen.getByRole('link', { name: 'Go to my profile' });
    expect(link).toHaveAttribute('href', '/student/profile');
    expect(link).toHaveAttribute('data-kind', 'primary');
    expect(link).toHaveClass('ek-btn');
    await userEvent.click(link);
    expect(screen.getByText('My profile page')).toBeInTheDocument();
  });

  it('takes the other kinds too', () => {
    renderUi(
      <MemoryRouter>
        <ButtonLink to="/x" kind="secondary">
          Back
        </ButtonLink>
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: 'Back' })).toHaveAttribute('data-kind', 'secondary');
  });
});

describe('Fields', () => {
  it('links the label, hint and error to the input', () => {
    renderUi(
      <TextField
        label="University email"
        hint="Use your Medipol email."
        error="Enter a valid email."
      />,
    );
    const input = screen.getByLabelText('University email');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Use your Medipol email.')).toBeInTheDocument();
    expect(screen.getByText('Enter a valid email.')).toBeInTheDocument();
  });

  it('shows the password hint from D7', () => {
    renderUi(<PasswordField label="Password" hint="Use at least 8 characters." />);
    expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'password');
    expect(screen.getByText('Use at least 8 characters.')).toBeInTheDocument();
  });

  it('USE-3: an error is announced (alert) and describes its input', () => {
    renderUi(<TextField label="University email" error="Enter a valid email." />);
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a valid email.');
    expect(screen.getByLabelText('University email')).toHaveAccessibleDescription(
      'Enter a valid email.',
    );
  });

  it('USE-3: the password eye has a name and works by keyboard', async () => {
    const user = userEvent.setup();
    renderUi(<PasswordField label="Password" />);
    const eye = screen.getByRole('button', { name: 'Show password', pressed: false });
    await user.tab(); // the input
    await user.tab();
    expect(eye).toHaveFocus();
    await user.keyboard(' ');
    expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'text');
    expect(screen.getByRole('button', { name: 'Show password', pressed: true })).toBe(eye);
  });
});

describe('Card', () => {
  it('renders header, labelled sections and footer actions', () => {
    renderUi(
      <Card label="Team Formation Project">
        <CardHeader eyebrow="Software Engineering" title="Team Formation Project" />
        <CardSection label="Profile lock">24 Nov 2026, 23:59</CardSection>
        <CardFooter>
          <Button>Open project</Button>
        </CardFooter>
      </Card>,
    );
    expect(screen.getByRole('region', { name: 'Team Formation Project' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Team Formation Project' })).toBeInTheDocument();
    expect(screen.getByText('Software Engineering')).toBeInTheDocument();
    expect(screen.getByText('Profile lock')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open project' })).toBeInTheDocument();
  });
});

describe('StatusBadge', () => {
  it('shows the label with an icon, never colour alone', () => {
    const { container } = renderUi(<StatusBadge kind="caution" label="Weak" />);
    const badge = screen.getByText('Weak');
    expect(badge).toHaveAttribute('data-kind', 'caution');
    expect(container.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  });

  it('can swap the icon and keep the colour of its kind (Pending: neutral with a clock)', () => {
    const { container } = renderUi(<StatusBadge kind="neutral" label="Pending" icon="clock" />);
    expect(screen.getByText('Pending')).toHaveAttribute('data-kind', 'neutral');
    const neutral = renderUi(<StatusBadge kind="neutral" label="Expired" />).container;
    const path = (c: HTMLElement) => c.querySelector('path')?.getAttribute('d');
    expect(path(container)).not.toBe(path(neutral));
  });
});

describe('AppHeader', () => {
  it('shows the app name and the actions, with no page links', () => {
    renderUi(<AppHeader appName="Ekip" actions={<button type="button">EN</button>} />);
    const header = screen.getByRole('banner');
    expect(header).toHaveTextContent('Ekip');
    expect(screen.getByRole('button', { name: 'EN' })).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
  });
});
