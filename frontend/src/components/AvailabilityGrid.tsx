import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { currentLanguage, type AppLanguage } from '../i18n';
import { GRID_DAYS, GRID_HOURS, dayOf, hourOf, normalizeSlots, slotOf } from './availability';
import { slotsToRanges } from './slotRanges';

const LOCALES: Record<AppLanguage, string> = { en: 'en-GB', tr: 'tr-TR' };
// 23 Nov 2026 is a Monday: day 0 of the grid.
const dayName = (day: number, style: 'short' | 'long', language: AppLanguage) =>
  new Intl.DateTimeFormat(LOCALES[language], { weekday: style, timeZone: 'UTC' }).format(
    new Date(Date.UTC(2026, 10, 23 + day, 12)),
  );
const time = (hour: number) => `${String(hour).padStart(2, '0')}:00`;

export interface AvailabilityGridProps {
  /** Selected slots (day * 24 + hour, Monday = 0; D3). */
  value: readonly number[];
  onChange?: (slots: number[]) => void;
  /** Read-only: shows the slots, nothing can be changed (e.g. a teammate's shared hours). */
  readOnly?: boolean;
  /** Read-only only: hours to mark as shared (e.g. the hours the whole team is free). */
  highlight?: readonly number[];
  /** Accessible name of the grid, already translated. */
  label: string;
  /** Id of a text about the grid, e.g. its error, read after the name. */
  describedBy?: string;
  /** The hour total under the grid, already translated, e.g. (11) => "11 h". */
  totalLabel: (hours: number) => string;
}

/**
 * The weekly availability grid. Click or drag to toggle hours; with the keyboard, arrows move and
 * Space or Enter toggles. Dragging from a free hour adds, dragging from a chosen hour removes.
 */
export function AvailabilityGrid({
  value,
  onChange,
  readOnly,
  highlight,
  label,
  describedBy,
  totalLabel,
}: AvailabilityGridProps) {
  const { t } = useTranslation();
  const language = currentLanguage();
  const summaryId = useId();
  const selected = new Set(value);
  const shared = new Set(readOnly ? normalizeSlots(highlight ?? []) : []);
  const [focus, setFocus] = useState(() => value[0] ?? slotOf(0, 8));
  const cells = useRef(new Map<number, HTMLButtonElement>());
  const drag = useRef<{ mode: 'add' | 'remove'; slots: Set<number> } | null>(null);

  useEffect(() => {
    const stop = () => {
      drag.current = null;
    };
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    return () => {
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
  }, []);

  const apply = (slot: number) => {
    if (!drag.current) return;
    if (drag.current.mode === 'add') drag.current.slots.add(slot);
    else drag.current.slots.delete(slot);
    onChange?.(normalizeSlots(drag.current.slots));
  };

  const onPointerDown = (slot: number) => (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    // Touch keeps the pointer on the first cell; release it so the next cells get pointerenter.
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    drag.current = { mode: selected.has(slot) ? 'remove' : 'add', slots: new Set(value) };
    setFocus(slot);
    apply(slot);
  };

  const toggle = (slot: number) => {
    const next = new Set(value);
    if (next.has(slot)) next.delete(slot);
    else next.add(slot);
    onChange?.(normalizeSlots(next));
  };

  const onKeyDown = (slot: number) => (event: KeyboardEvent<HTMLButtonElement>) => {
    const day = dayOf(slot);
    const hour = hourOf(slot);
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [Math.max(0, day - 1), hour],
      ArrowRight: [Math.min(6, day + 1), hour],
      ArrowUp: [day, Math.max(8, hour - 1)],
      ArrowDown: [day, Math.min(21, hour + 1)],
    };
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      toggle(slot);
    } else if (moves[event.key]) {
      event.preventDefault();
      const target = slotOf(...moves[event.key]);
      setFocus(target);
      cells.current.get(target)?.focus();
    }
  };

  return (
    <div className="ek-grid-wrap">
      <div
        className="ek-grid"
        role="grid"
        aria-label={label}
        aria-readonly={readOnly || undefined}
        aria-describedby={readOnly ? summaryId : describedBy}
        data-readonly={readOnly || undefined}
      >
        <div role="row" className="ek-grid-row">
          <span className="ek-grid-corner" aria-hidden="true" />
          {GRID_DAYS.map((day) => (
            <span
              key={day}
              role="columnheader"
              className="ek-grid-day"
              aria-label={dayName(day, 'long', language)}
            >
              {dayName(day, 'short', language)}
            </span>
          ))}
        </div>
        {GRID_HOURS.map((hour) => (
          <div role="row" className="ek-grid-row" key={hour}>
            <span role="rowheader" className="ek-grid-hour">
              {time(hour)}
            </span>
            {GRID_DAYS.map((day) => {
              const slot = slotOf(day, hour);
              const on = selected.has(slot);
              const isShared = shared.has(slot);
              const name = `${dayName(day, 'long', language)} ${time(hour)}`;
              return (
                <span
                  key={day}
                  role="gridcell"
                  aria-label={name}
                  aria-selected={on}
                  className="ek-grid-cell"
                  data-on={on || undefined}
                  data-shared={isShared || undefined}
                >
                  {readOnly ? (
                    <span className="ek-grid-mark" />
                  ) : (
                    <button
                      type="button"
                      className="ek-grid-mark"
                      aria-label={name}
                      aria-pressed={on}
                      data-slot={slot}
                      tabIndex={slot === focus ? 0 : -1}
                      ref={(el) => {
                        if (el) cells.current.set(slot, el);
                        else cells.current.delete(slot);
                      }}
                      onPointerDown={onPointerDown(slot)}
                      onPointerEnter={() => apply(slot)}
                      onKeyDown={onKeyDown(slot)}
                      onFocus={() => setFocus(slot)}
                    />
                  )}
                </span>
              );
            })}
          </div>
        ))}
      </div>
      <p className="ek-grid-total" aria-live={readOnly ? undefined : 'polite'}>
        {totalLabel(value.length)}
      </p>
      {readOnly && (
        <p id={summaryId} className="ek-sr-only">
          {gridSummary(value, shared, language, t)}
        </p>
      )}
    </div>
  );
}

/** "Mon 10–12, Wed 14–15" (short day names, whole hours; D3 slots are one hour long). */
function shortRanges(slots: readonly number[], language: AppLanguage): string {
  return slotsToRanges(normalizeSlots(slots), language)
    .map((r) => `${dayName(r.day, 'short', language)} ${r.startHour}–${r.endHour}`)
    .join(', ');
}

/** The screen-reader summary of a read-only grid, e.g. "Free 6 h a week: Mon 10–12, Wed 14–18." */
function gridSummary(
  value: readonly number[],
  shared: ReadonlySet<number>,
  language: AppLanguage,
  t: TFunction,
): string {
  const slots = normalizeSlots(value);
  const free = slots.length
    ? t('components.grid.summary', { count: slots.length, ranges: shortRanges(slots, language) })
    : t('components.grid.summaryNone');
  if (!shared.size) return free;
  const sharedSlots = [...shared];
  return `${free} ${t('components.grid.summaryShared', {
    count: sharedSlots.length,
    ranges: shortRanges(sharedSlots, language),
  })}`;
}
