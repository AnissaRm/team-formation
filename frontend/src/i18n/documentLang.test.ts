import { afterEach, describe, expect, it } from 'vitest';
import { i18n } from '.';

// Lina's pass, 12 Dec: after a reload in Turkish the page still said lang="en".
describe('<html lang> (USE-1)', () => {
  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('follows the interface language set at start-up', () => {
    expect(document.documentElement.lang).toBe(i18n.language);
  });

  it('follows every change, also one that does not go through setLanguage (e.g. the account)', async () => {
    await i18n.changeLanguage('tr');
    expect(document.documentElement.lang).toBe('tr');
    await i18n.changeLanguage('en');
    expect(document.documentElement.lang).toBe('en');
  });
});
