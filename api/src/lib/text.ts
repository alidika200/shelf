/** Trims and collapses runs of whitespace: "  Ursula  K. Le Guin " -> "Ursula K. Le Guin". */
export function normaliseName(name: string): string {
  return name.normalize('NFC').trim().replace(/\s+/g, ' ');
}

/**
 * The value authors are deduplicated on. Two spellings that differ only in
 * case or spacing produce the same key and therefore the same author row.
 */
export function nameKey(name: string): string {
  return normaliseName(name).toLowerCase();
}

/** Turns "" and whitespace-only strings into null; a cleared form field means "no value". */
export function emptyToNull(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/**
 * Builds the `to_tsquery('simple', ...)` text for a search box entry: every
 * word must be present and the last one may be incomplete, so results appear
 * while the user is still typing ("harry pot" -> "harry & pot:*").
 *
 * Only letters and digits survive, which also removes every character that has
 * meaning in tsquery syntax, so user input cannot produce a malformed query.
 * Returns null when the input contains nothing searchable.
 */
export function toPrefixTsQuery(input: string): string | null {
  const words = input.toLowerCase().match(/[\p{L}\p{N}]+/gu);
  if (!words) return null;
  return words.map((word, index) => (index === words.length - 1 ? `${word}:*` : word)).join(' & ');
}
