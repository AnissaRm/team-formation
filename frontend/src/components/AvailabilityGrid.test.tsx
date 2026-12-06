import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { AvailabilityGrid } from './AvailabilityGrid';
import { isGridSlot, normalizeSlots, slotOf } from './availability';
import { setLanguage } from '../i18n';
import { renderUi } from '../test/renderUi';

const total = (hours: number) => `${hours} h`;

/** The grid with its own state, as a page would hold it. */
function Editable({ initial = [], spy }: { initial?: number[]; spy?: (slots: number[]) => void }) {
  const [slots, setSlots] = useState<number[]>(initial);
  return (
    <AvailabilityGrid
      label="When you're free"
      value={slots}
      onChange={(next) => {
        setSlots(next);
        spy?.(next);
      }}
      totalLabel={total}
    />
  );
}

const cell = (name: string) => screen.getByRole('button', { name });

describe('slots (D3: slot = day * 24 + hour, Monday = 0)', () => {
  it('maps days and hours to the contract values 8–165', () => {
    expect(slotOf(0, 8)).toBe(8); // Monday 08:00
    expect(slotOf(2, 14)).toBe(62); // Wednesday 14:00
    expect(slotOf(6, 21)).toBe(165); // Sunday 21:00
    expect([7, 22, 166].map(isGridSlot)).toEqual([false, false, false]);
    expect(normalizeSlots([62, 8, 62, 7])).toEqual([8, 62]);
  });
});

describe('AvailabilityGrid', () => {
  it('shows 7 days × 14 hours from 08:00 to 21:00, each cell named by day and hour', () => {
    renderUi(<Editable />);
    expect(screen.getByRole('gridcell', { name: 'Thursday 13:00' })).toBeInTheDocument();
    expect(screen.getAllByRole('button')).toHaveLength(98);
    expect(screen.getByRole('columnheader', { name: 'Monday' })).toBeInTheDocument();
    expect(cell('Sunday 21:00')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Monday 22:00' })).not.toBeInTheDocument();
  });

  it('a click toggles one hour on and off and the total follows', async () => {
    const spy = vi.fn();
    renderUi(<Editable spy={spy} />);
    await userEvent.click(cell('Wednesday 14:00'));
    expect(spy).toHaveBeenLastCalledWith([62]);
    expect(cell('Wednesday 14:00')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('1 h')).toBeInTheDocument();
    await userEvent.click(cell('Wednesday 14:00'));
    expect(spy).toHaveBeenLastCalledWith([]);
    expect(screen.getByText('0 h')).toBeInTheDocument();
  });

  it('dragging from a free hour adds every hour passed over', async () => {
    const spy = vi.fn();
    renderUi(<Editable spy={spy} />);
    const user = userEvent.setup();
    await user.pointer([
      { keys: '[MouseLeft>]', target: cell('Monday 09:00') },
      { target: cell('Monday 10:00') },
      { target: cell('Monday 11:00') },
      { keys: '[/MouseLeft]' },
    ]);
    expect(spy).toHaveBeenLastCalledWith([9, 10, 11]);
    expect(screen.getByText('3 h')).toBeInTheDocument();
  });

  it('dragging from a chosen hour removes the hours passed over', async () => {
    const spy = vi.fn();
    renderUi(<Editable initial={[9, 10, 11]} spy={spy} />);
    const user = userEvent.setup();
    await user.pointer([
      { keys: '[MouseLeft>]', target: cell('Monday 09:00') },
      { target: cell('Monday 10:00') },
      { keys: '[/MouseLeft]' },
    ]);
    expect(spy).toHaveBeenLastCalledWith([11]);
  });

  it('keyboard: arrows move between hours, Space and Enter toggle', async () => {
    const spy = vi.fn();
    renderUi(<Editable spy={spy} />);
    const user = userEvent.setup();
    await user.tab();
    expect(cell('Monday 08:00')).toHaveFocus();
    await user.keyboard('{ArrowRight}{ArrowDown}');
    expect(cell('Tuesday 09:00')).toHaveFocus();
    await user.keyboard(' ');
    expect(spy).toHaveBeenLastCalledWith([slotOf(1, 9)]);
    await user.keyboard('{Enter}');
    expect(spy).toHaveBeenLastCalledWith([]);
  });

  it('read-only: shows the hours and the total, with nothing to click', () => {
    renderUi(<AvailabilityGrid label="Shared hours" value={[8, 62]} readOnly totalLabel={total} />);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.getByRole('grid', { name: 'Shared hours' })).toHaveAttribute(
      'aria-readonly',
      'true',
    );
    expect(screen.getAllByRole('gridcell', { selected: true })).toHaveLength(2);
    expect(screen.getByText('2 h')).toBeInTheDocument();
  });

  it('read-only: each hour is announced by name and state, so shared hours are not empty cells', () => {
    renderUi(<AvailabilityGrid label="Shared hours" value={[62]} readOnly totalLabel={total} />);
    expect(screen.getByRole('gridcell', { name: 'Wednesday 14:00' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('gridcell', { name: 'Monday 09:00' })).toHaveAttribute(
      'aria-selected',
      'false',
    );
  });

  describe('read-only mode (REQ-49: shared hours)', () => {
    // Monday 10:00–12:00 and Wednesday 14:00–18:00: 6 hours.
    const SLOTS = [10, 11, 62, 63, 64, 65];

    it('renders the given slots and nothing else as free', () => {
      renderUi(<AvailabilityGrid label="Shared hours" value={SLOTS} readOnly totalLabel={total} />);
      const free = screen.getAllByRole('gridcell', { selected: true });
      expect(free.map((c) => c.getAttribute('aria-label'))).toEqual([
        'Monday 10:00',
        'Monday 11:00',
        'Wednesday 14:00',
        'Wednesday 15:00',
        'Wednesday 16:00',
        'Wednesday 17:00',
      ]);
      expect(screen.getByText('6 h')).toBeInTheDocument();
    });

    it('a click or a drag changes nothing and no cell takes focus', async () => {
      const spy = vi.fn();
      renderUi(
        <AvailabilityGrid
          label="Shared hours"
          value={SLOTS}
          onChange={spy}
          readOnly
          totalLabel={total}
        />,
      );
      const user = userEvent.setup();
      const off = screen.getByRole('gridcell', { name: 'Tuesday 09:00' });
      const on = screen.getByRole('gridcell', { name: 'Monday 10:00' });
      await user.click(off);
      await user.click(on);
      await user.pointer([
        { keys: '[MouseLeft>]', target: off },
        { target: on },
        { keys: '[/MouseLeft]' },
      ]);
      await user.tab();
      expect(spy).not.toHaveBeenCalled();
      expect(off).toHaveAttribute('aria-selected', 'false');
      expect(on).toHaveAttribute('aria-selected', 'true');
      expect(screen.queryAllByRole('button')).toHaveLength(0);
      expect(document.body).toHaveFocus();
    });

    it('marks the highlighted hours as shared and names them in the summary', () => {
      renderUi(
        <AvailabilityGrid
          label="Shared hours"
          value={SLOTS}
          highlight={[11, 62]}
          readOnly
          totalLabel={total}
        />,
      );
      const marked = document.querySelectorAll('[role="gridcell"][data-shared]');
      expect([...marked].map((c) => c.getAttribute('aria-label'))).toEqual([
        'Monday 11:00',
        'Wednesday 14:00',
      ]);
      expect(screen.getByRole('grid', { name: 'Shared hours' })).toHaveAccessibleDescription(
        'Free 6 h a week: Mon 10–12, Wed 14–18. Shared free hours, 2 h: Mon 11–12, Wed 14–15.',
      );
    });

    it('the editable grid ignores highlight and has no summary', () => {
      renderUi(<Editable initial={[10]} />);
      expect(document.querySelector('[data-shared]')).toBeNull();
      expect(screen.getByRole('grid')).not.toHaveAttribute('aria-describedby');
    });

    it('summary for screen readers in English, also when nothing is free', () => {
      const { unmount } = renderUi(
        <AvailabilityGrid label="Shared hours" value={SLOTS} readOnly totalLabel={total} />,
      );
      expect(screen.getByRole('grid')).toHaveAccessibleDescription(
        'Free 6 h a week: Mon 10–12, Wed 14–18.',
      );
      unmount();
      renderUi(<AvailabilityGrid label="Shared hours" value={[]} readOnly totalLabel={total} />);
      expect(screen.getByRole('grid')).toHaveAccessibleDescription('No free hours marked.');
    });

    it('summary for screen readers in Turkish (D17)', async () => {
      await setLanguage('tr');
      renderUi(
        <AvailabilityGrid
          label="Ortak saatler"
          value={SLOTS}
          highlight={[11]}
          readOnly
          totalLabel={total}
        />,
      );
      expect(screen.getByRole('grid')).toHaveAccessibleDescription(
        'Haftada 6 saat boş: Pzt 10–12, Çar 14–18. Ortak boş saatler, 1 saat: Pzt 11–12.',
      );
      expect(screen.getByRole('gridcell', { name: 'Pazartesi 10:00' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
    });
  });
});
