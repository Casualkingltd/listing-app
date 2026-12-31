// How many come in one order ("12 pairs", "Pack of 6"), read from a title. A pack must only be compared
// with packs of the same size: a pack of 3 always looks cheaper than a pack of 12.

const UNIT = "(?:pairs?|prs?|packs?|pk|pcs|pieces)";

/** Sizes such as "UK 6-11" are not counts. A range of packs ("3-12 pairs") is kept. */
const withoutSizes = (s: string) => s.replace(new RegExp(`\\b\\d+(?:\\.\\d+)?\\s*[-–]\\s*\\d+(?:\\.\\d+)?\\b(?!\\s*${UNIT}\\b)`, "gi"), " | ");

function counts(title: string): number[] {
  const t = withoutSizes(title);
  const found = [
    ...t.matchAll(new RegExp(`\\b(\\d{1,3})\\s*(?:x\\s*)?${UNIT}\\b`, "gi")),
    ...t.matchAll(/\b(?:packs?|sets?|box) of (\d{1,3})\b/gi),
  ];
  return found.map((m) => Number(m[1])).filter((n) => n > 0);
}

/** The size of the whole order: "12 Pairs (4 Packs of 3)" is 12. Null when the title gives none, or only one. */
export function packOf(title: string): { count: number; words: string } | null {
  const count = Math.max(0, ...counts(title));
  if (count < 2) return null;
  return { count, words: new RegExp(`\\b${count}\\s*(?:pairs?|prs?)\\b`, "i").test(title) ? `${count} pairs` : `pack of ${count}` };
}

/** A listing for this pack size only. One that offers several ("3 6 12 Pairs") shows the price of its smallest, so it is left out. */
export function samePack(title: string, count: number): boolean {
  if (packOf(title)?.count !== count) return false;
  return !new RegExp(`\\b\\d{1,3}\\s*(?:[,/&+-]|–|or|to|\\s)\\s*\\d{1,3}\\s*${UNIT}\\b`, "i").test(withoutSizes(title));
}
