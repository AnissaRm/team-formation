import { describe, expect, it } from 'vitest';
import { sizeSuggestions, teamSizePossible } from './generation';

describe('generation mock: team-size check (REQ-43, D4)', () => {
  it('knows which class sizes fit a range', () => {
    expect(teamSizePossible(60, 4, 5)).toBe(true);
    expect(teamSizePossible(7, 4, 5)).toBe(false);
    expect(teamSizePossible(8, 4, 5)).toBe(true);
    expect(teamSizePossible(0, 4, 5)).toBe(false);
  });

  it('suggests nearby ranges that work', () => {
    expect(sizeSuggestions(7, 4, 5)).toEqual([
      { min: 3, max: 5 },
      { min: 3, max: 6 },
      { min: 2, max: 5 },
    ]);
  });
});
