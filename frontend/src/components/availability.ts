// D3: the weekly grid is Monday–Sunday, 08:00–22:00, in one-hour slots.
// A slot is day * 24 + hour with Monday = 0, so Monday 08:00 = 8 and Sunday 21:00 = 165.

export const GRID_DAYS = [0, 1, 2, 3, 4, 5, 6] as const;
export const GRID_HOURS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21] as const;

export const slotOf = (day: number, hour: number) => day * 24 + hour;
export const dayOf = (slot: number) => Math.floor(slot / 24);
export const hourOf = (slot: number) => slot % 24;

export function isGridSlot(slot: number): boolean {
  return (
    Number.isInteger(slot) && slot >= 8 && slot <= 165 && hourOf(slot) >= 8 && hourOf(slot) <= 21
  );
}

/** Sorted, without duplicates or slots outside the grid. */
export function normalizeSlots(slots: Iterable<number>): number[] {
  return [...new Set(slots)].filter(isGridSlot).sort((a, b) => a - b);
}
