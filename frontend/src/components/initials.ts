/**
 * Up to two initials for an avatar, Turkish-aware: in TR "ilker yıldız" -> "İY", in EN -> "IY".
 * An email (a teammate without an account yet) uses its local part: "ayla.demir@…" -> "AD".
 * Shared by TeamCard and the My Profile header.
 */
export function initialsOf(name: string, language: string): string {
  const text = name.includes('@') ? name.split('@')[0].replace(/[._-]+/g, ' ') : name;
  return text
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toLocaleUpperCase(language))
    .join('');
}
