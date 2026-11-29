/**
 * Up to two initials for an avatar, Turkish-aware: in TR "ilker yıldız" -> "İY", in EN -> "IY".
 * Shared by TeamCard and the My Profile header.
 */
export function initialsOf(name: string, language: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toLocaleUpperCase(language))
    .join('');
}
