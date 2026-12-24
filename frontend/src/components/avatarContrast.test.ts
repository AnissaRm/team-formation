import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The test DOM does not apply stylesheets, so the colours are read from the CSS files.
const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
const components = read('./components.css');
const tokens = read('./tokens.css');
// Filled avatar = account menu in the top bar (UserMenu). WCAG 1.4.3: text at least 4.5:1.

function block(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`);
  expect(start).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf('}', start));
}

function token(scope: string, name: string): string {
  const match = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`).exec(scope);
  expect(match, name).not.toBeNull();
  return match![1];
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const light = block(tokens, ":root,\n[data-mantine-color-scheme='light']");
const dark = block(tokens, "[data-mantine-color-scheme='dark']");

describe('filled avatar initials', () => {
  it('light: Mantine white on the light primary #44598A is at least 4.5:1', () => {
    expect(token(light, '--color-action-primary').toLowerCase()).toBe('#44598a');
    expect(contrast('#ffffff', token(light, '--color-action-primary'))).toBeGreaterThanOrEqual(4.5);
  });

  it('dark: navy #161D3A on the dark primary #AFC0E3 is at least 4.5:1', () => {
    const rule = block(
      components,
      "[data-mantine-color-scheme='dark']\n  .mantine-Avatar-root[data-variant='filled']\n  .mantine-Avatar-placeholder",
    );
    expect(rule).toContain('color: var(--color-header-bg);');
    expect(token(dark, '--color-header-bg').toLowerCase()).toBe('#161d3a');
    expect(token(dark, '--color-action-primary').toLowerCase()).toBe('#afc0e3');
    expect(
      contrast(token(dark, '--color-header-bg'), token(dark, '--color-action-primary')),
    ).toBeGreaterThanOrEqual(4.5);
    // Before the fix: white on #AFC0E3.
    expect(contrast('#ffffff', '#afc0e3')).toBeLessThan(4.5);
  });
});
