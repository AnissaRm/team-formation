import { describe, expect, it } from 'vitest';
import { formatDateTime, istanbulInputToUtc, utcToIstanbulInput } from './format';

describe('Istanbul time (D18)', () => {
  it('shows UTC as Istanbul time (UTC+3)', () => {
    const text = formatDateTime('2026-11-20T20:59:00Z', 'en');
    expect(text).toContain('23:59');
    expect(text).toContain('2026');
    expect(text).toContain('20');
  });

  it('shows the same moment in Turkish', () => {
    expect(formatDateTime('2026-11-20T20:59:00Z', 'tr')).toContain('23:59');
  });

  it('crosses midnight correctly', () => {
    expect(formatDateTime('2026-11-20T21:30:00Z', 'en')).toContain('00:30');
    expect(formatDateTime('2026-11-20T21:30:00Z', 'en')).toContain('21');
  });

  it('converts what the person types in Istanbul time to UTC (the contract example)', () => {
    expect(istanbulInputToUtc('2026-11-20T23:59')).toBe('2026-11-20T20:59:00Z');
    expect(istanbulInputToUtc('2026-11-21T00:30')).toBe('2026-11-20T21:30:00Z');
  });

  it('converts UTC to a datetime-local value and back', () => {
    expect(utcToIstanbulInput('2026-11-20T20:59:00Z')).toBe('2026-11-20T23:59');
    const iso = '2026-12-04T20:59:00Z';
    expect(istanbulInputToUtc(utcToIstanbulInput(iso))).toBe(iso);
  });

  it('rejects invalid input', () => {
    expect(() => istanbulInputToUtc('tomorrow')).toThrow(RangeError);
    expect(() => formatDateTime('not a date', 'en')).toThrow(RangeError);
  });
});
