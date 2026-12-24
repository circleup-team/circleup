const COLOURS = ['#c4513f', '#b8651b', '#7a5cc9', '#3a8a3e', '#1f8296', '#2f74c0', '#bd4c7e'] as const;

/** 0 to 6: the same person or group always gets the same colour. */
export function colourIndex(id: string): number {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash % COLOURS.length;
}

export function avatarColour(id: string): string {
  return COLOURS[colourIndex(id)]!;
}

/** "Goa Trip 2026" gives "G2", "Ravi" gives "R", "Asha Menon (You)" gives "AM". */
export function initials(name: string): string {
  const words = name.replace(/\(You\)\s*$/, '').trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0]!, words[words.length - 1]!] : [words[0] ?? '?'];
  return letters.map((word) => Array.from(word)[0]).join('').toUpperCase();
}
