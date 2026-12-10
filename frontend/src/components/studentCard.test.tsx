import { screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import type { components } from '../api/schema';
import { setLanguage } from '../i18n';
import { renderUi } from '../test/renderUi';
import { Button, StatusBadge, StudentCard } from '.';
import { ComponentGallery } from './dev/ComponentGallery';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const kerem: components['schemas']['StudentCard'] = {
  studentId: id(1),
  fullName: 'Kerem Demo',
  skills: [
    { skillId: id(11), name: 'Python', level: 'advanced' },
    { skillId: id(12), name: 'SQL', level: 'beginner' },
  ],
  roles: [
    { id: id(21), name: 'Back-End Developer' },
    { id: id(22), name: 'Tester' },
  ],
  sharedHours: 3,
  sharedSlots: [9, 10, 61], // Monday 09:00–11:00, Wednesday 13:00–14:00
};

describe('StudentCard (REQ-17, SEC-3)', () => {
  it('REQ-17: name, initials, skills with levels, preferred roles and shared free hours', () => {
    renderUi(<StudentCard student={kerem} />);
    const card = screen.getByRole('region', { name: 'Kerem Demo' });
    expect(within(card).getByRole('heading', { name: 'Kerem Demo' })).toBeInTheDocument();
    expect(within(card).getByText('KD')).toBeInTheDocument();
    expect(within(card).getByText('Python · Advanced')).toBeInTheDocument();
    expect(within(card).getByText('SQL · Beginner')).toBeInTheDocument();
    expect(within(card).getByText('Back-End Developer, Tester')).toBeInTheDocument();
    expect(within(card).getByText('3 shared hours a week')).toBeInTheDocument();
    expect(within(card).getByText('Monday 09:00–11:00')).toBeInTheDocument();
    expect(within(card).getByText('Wednesday 13:00–14:00')).toBeInTheDocument();
    expect(card.querySelector('footer')).toBeNull(); // no actions, no footer
  });

  it('no shared free hour: says so instead of an empty list', () => {
    renderUi(<StudentCard student={{ ...kerem, sharedHours: 0, sharedSlots: [] }} />);
    expect(screen.getByText('0 shared hours a week')).toBeInTheDocument();
    expect(screen.getByText('No free hour in common yet.')).toBeInTheDocument();
  });

  it('SEC-3, REQ-20: email, experience and link counts in the input render nothing extra', () => {
    const extra = {
      ...kerem,
      email: 'kerem.demo@std.medipol.edu.tr',
      hasExperience: true,
      workingPreferences: 'Evenings only',
      linksUsed: 2,
      maxLinks: 2,
    } as components['schemas']['StudentCard'];
    const plain = renderUi(<StudentCard student={kerem} />);
    const expected = plain.container.innerHTML;
    plain.unmount();
    const { container } = renderUi(<StudentCard student={extra} />);
    expect(container.innerHTML).toBe(expected);
    expect(screen.queryByText(/kerem\.demo@/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Evenings only/)).not.toBeInTheDocument();
  });

  it('the status slot sits in the header and the actions slot in the footer', () => {
    renderUi(
      <StudentCard
        student={kerem}
        status={<StatusBadge kind="info" label="Pending" />}
        actions={<Button>Accept</Button>}
      />,
    );
    const card = screen.getByRole('region', { name: 'Kerem Demo' });
    expect(within(card.querySelector('header')!).getByText('Pending')).toBeInTheDocument();
    expect(
      within(card.querySelector('footer')!).getByRole('button', { name: 'Accept' }),
    ).toBeInTheDocument();
  });

  it('USE-1: Turkish labels, levels, hours and day names; Turkish-aware initials', async () => {
    await setLanguage('tr');
    renderUi(<StudentCard student={{ ...kerem, fullName: 'ilker yıldız' }} />);
    expect(screen.getByText('İY')).toBeInTheDocument();
    expect(screen.getByText('Beceriler')).toBeInTheDocument();
    expect(screen.getByText('Python · İleri')).toBeInTheDocument();
    expect(screen.getByText('Tercih ettiği roller')).toBeInTheDocument();
    expect(screen.getByText('Haftada 3 ortak saat')).toBeInTheDocument();
    expect(screen.getByText('Pazartesi 09:00–11:00')).toBeInTheDocument();
  });

  it('the component gallery shows both StudentCard samples', () => {
    renderUi(
      <MemoryRouter>
        <ComponentGallery />
      </MemoryRouter>,
    );
    expect(screen.getByRole('region', { name: 'Malek Demo' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Samar Demo' })).toBeInTheDocument();
  });
});
