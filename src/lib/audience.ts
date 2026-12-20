// Who a product is for (Men, Women, Boys...), read from words like a category path, a prompt name,
// "Who is it for" or eBay's Department. Used to catch a men's product put in a women's category,
// which the marketplaces refuse (eBay: Department "Men" has no match).

export type Audience = "men" | "women" | "boys" | "girls" | "kids" | "baby" | "unisex";

const WORDS: [RegExp, Audience][] = [
  [/\b(men|mens|men's|man|male|gents?|gentlemen)\b/, "men"],
  [/\b(women|womens|women's|woman|ladies|ladys|lady|female|womenswear)\b/, "women"],
  [/\b(boys?|boy's|boys')\b/, "boys"],
  [/\b(girls?|girl's|girls')\b/, "girls"],
  [/\b(kids?|children|childrens|children's|child|junior|teens?)\b/, "kids"],
  [/\b(baby|babies|infants?|newborn|toddlers?)\b/, "baby"],
  [/\bunisex\b/, "unisex"],
];

/** The groups of people named in a text, e.g. "Men > Trousers" → ["men"]. */
export function audiencesIn(text: string): Audience[] {
  const t = text.toLowerCase().replace(/[’`]/g, "'");
  return WORDS.filter(([re]) => re.test(t)).map(([, a]) => a);
}

/** Whether two groups can be the same product: Unisex fits anyone, Kids fits Boys, Girls and Baby. */
function fits(a: Audience, b: Audience) {
  if (a === b || a === "unisex" || b === "unisex") return true;
  const young = new Set<Audience>(["kids", "boys", "girls", "baby"]);
  return (a === "kids" && young.has(b)) || (b === "kids" && young.has(a));
}

const NAME: Record<Audience, string> = { men: "Men", women: "Women", boys: "Boys", girls: "Girls", kids: "Kids", baby: "Baby", unisex: "Unisex" };

/** A plain warning when two of the parts name people that cannot be the same product, else null. */
export function audienceClash(parts: { what: string; text: string }[]): string | null {
  const read = parts.map((p) => ({ ...p, who: audiencesIn(p.text) })).filter((p) => p.who.length);
  for (let i = 0; i < read.length; i++) {
    for (let j = i + 1; j < read.length; j++) {
      const a = read[i];
      const b = read[j];
      if (a.who.some((x) => b.who.some((y) => fits(x, y)))) continue;
      return `The ${a.what} is for ${a.who.map((x) => NAME[x]).join("/")} but the ${b.what} says ${b.who.map((x) => NAME[x]).join("/")}. Marketplaces refuse a listing whose Department does not fit its category, so pick the one that matches.`;
    }
  }
  return null;
}

/** Whether a value (e.g. Department "Men") fits a group from a list (e.g. "Women"), by who they are for. */
export function sameAudience(value: string, option: string): boolean {
  const a = audiencesIn(value);
  const b = audiencesIn(option);
  return a.length > 0 && b.length > 0 && a.some((x) => b.includes(x));
}
