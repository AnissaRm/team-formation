import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  AppHeader,
  Button,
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
