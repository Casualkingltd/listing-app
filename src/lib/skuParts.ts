// Pure helpers (no database) so the product page table and the server build SKUs the same way.

const COLOURS: Record<string, string> = {
  black: "BLK", grey: "GRY", gray: "GRY", white: "WHT", navy: "NVY", blue: "BLU", red: "RED", green: "GRN", pink: "PNK",
  purple: "PUR", yellow: "YEL", orange: "ORG", brown: "BRN", beige: "BGE", cream: "CRM", khaki: "KHK", charcoal: "CHR",
  burgundy: "BRG", maroon: "MRN", "light grey": "LGRY", "dark grey": "DGRY", "light blue": "LBLU", "sky blue": "SBLU", multi: "MIX", multicolour: "MIX",
  silver: "SLV", gold: "GLD", mustard: "MUS", olive: "OLV", teal: "TEL", mint: "MNT", coral: "CRL", lilac: "LLC", stone: "STN", camel: "CML",
  tan: "TAN", wine: "WNE", rust: "RST", sand: "SND", denim: "DNM", nude: "NUD", ivory: "IVR", turquoise: "TRQ", lemon: "LEM", peach: "PCH",
  mocha: "MCH", taupe: "TPE", lavender: "LAV", "royal blue": "RBLU", "dark blue": "DBLU", "bottle green": "BGRN", "dark green": "DGRN",
  "light pink": "LPNK", "baby pink": "BPNK", "hot pink": "HPNK", "baby blue": "BBLU", "grey marl": "GMRL", "off white": "OWHT",
};
const CODES = new Set(Object.values(COLOURS));

const SIZES: Record<string, string> = {
  "extra small": "XS", "x-small": "XS", "x small": "XS", xsmall: "XS", small: "S", medium: "M", large: "L",
  "extra large": "XL", "x-large": "XL", "x large": "XL", xlarge: "XL", "xx-large": "XXL", "xx large": "XXL", xxlarge: "XXL", "2x-large": "2XL",
  "xxx-large": "3XL", "xxx large": "3XL", "3x-large": "3XL", "one size": "OS", "free size": "OS",
};

// Short codes for common product words; other words are shortened by rule (Fleece → FLC).
const WORDS: Record<string, string> = {
  jogger: "JOG", joggers: "JOG", trousers: "TRS", trouser: "TRS", hoodie: "HOOD", hoodies: "HOOD", sweatshirt: "SWT", sweatshirts: "SWT",
  tshirt: "TEE", tee: "TEE", leggings: "LEG", shorts: "SHO", jacket: "JKT", jackets: "JKT", dress: "DRS", dresses: "DRS", socks: "SCK",
  fleece: "FLC", pyjamas: "PJS", pajamas: "PJS", womens: "WMN", women: "WMN", ladies: "LDS", mens: "MEN", kids: "KID", girls: "GRL",
  boys: "BOY", baby: "BBY", plain: "PLN", cuffed: "CUF", tracksuit: "TRK", bottoms: "BTM", jumper: "JMP", cardigan: "CRD", shirt: "SHT",
  vest: "VST", coat: "COT", skirt: "SKT", pack: "PK", set: "SET",
};

/** One word in short form: Joggers → JOG, Fleece → FLC, Cuffed → CUF. Words with numbers stay as they are. */
export function shortWord(word: string): string {
  const w = word.trim();
  if (!w || /\d/.test(w)) return w;
  const known = WORDS[w.toLowerCase()];
  if (known) return known;
  const up = w.toUpperCase().replace(/[^A-Z]/g, "");
  if (up.length <= 3) return up;
  let out = up[0];
  for (const ch of up.slice(1)) if (!"AEIOU".includes(ch) && ch !== out[out.length - 1]) out += ch;
  return (out.length >= 3 ? out : up).slice(0, 3);
}

/** A colour in short form: Black → BLK, Heather Grey → HGRY, Mustard → MUS. */
function colourCode(v: string): string {
  const key = v.toLowerCase().replace(/[^a-z ]+/g, " ").replace(/\s+/g, " ").trim();
  if (COLOURS[key]) return COLOURS[key];
  const words = key.split(" ").filter(Boolean);
  if (!words.length) return "";
  if (words.length === 1) return shortWord(words[0]);
  const last = words[words.length - 1];
  return (words.slice(0, -1).map((x) => x[0]).join("") + (COLOURS[last] ?? shortWord(last))).toUpperCase();
}

/** One option value as it appears in a SKU: Black → BLK, "5-6 Years" → 5-6, Small → S. */
export function skuPart(value: string, optionName = ""): string {
  const v = value.trim();
  if (/colou?r/i.test(optionName) || COLOURS[v.toLowerCase()]) {
    const c = /colou?r/i.test(optionName) ? colourCode(v) : COLOURS[v.toLowerCase()];
    if (c) return c;
  }
  const size = SIZES[v.toLowerCase().replace(/\s+/g, " ")];
  if (size) return size;
  return v.replace(/\s*(years?|yrs?|months?|mths?)\b\s*/gi, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

/** Evri takes at most 20 characters in a reference, so every SKU is kept to 20. */
export const SKU_MAX = 20;

/**
 * Shortens a SKU to fit: the longest word (never the shop code in front) loses letters first,
 * so SW-Hoodies-Sweatshirt-BLK-XXL becomes SW-Hoodi-Sweat-BLK-XXL rather than losing the size.
 */
export function fitSku(sku: string, max = SKU_MAX): string {
  if (sku.length <= max) return sku;
  const parts = sku.split("-");
  while (parts.join("-").length > max) {
    let at = -1;
    for (let i = parts.length > 1 ? 1 : 0; i < parts.length; i++) if (parts[i].length > 3 && (at < 0 || parts[i].length > parts[at].length)) at = i;
    if (at < 0) break;
    parts[at] = parts[at].slice(0, -1);
  }
  return parts.join("-").slice(0, max).replace(/-$/, "");
}

/** Drops repeated words (case ignored), keeping the first: AY-Cuffed-Joggers-Cuffed → AY-Cuffed-Joggers. */
export function dedupeSku(sku: string): string {
  const seen = new Set<string>();
  return sku.split("-").filter((p) => {
    const k = p.toUpperCase();
    if (!p || seen.has(k)) return false;
    seen.add(k);
    return true;
  }).join("-");
}

/** The main SKU in short form, shop code kept: AY-Fleece-Cuffed-Joggers → AY-FLC-CUF-JOG. */
export function shortSku(sku: string): string {
  const parts = dedupeSku(sku).split("-");
  return dedupeSku([parts[0], ...parts.slice(1).map(shortWord)].join("-"));
}

/**
 * Makes the part of a variation SKU before the options fit in `room` characters. The shop code in front
 * is kept; long words go to short form first (Fleece → FLC), then middle words are left out.
 */
function fitBase(base: string, room: number): string {
  const parts = dedupeSku(base).split("-");
  const len = () => parts.join("-").length;
  while (len() > room) {
    let at = -1;
    for (let i = 1; i < parts.length; i++) if (parts[i].length > 3 && !/\d/.test(parts[i]) && shortWord(parts[i]).length < parts[i].length && (at < 0 || parts[i].length > parts[at].length)) at = i;
    if (at < 0) break;
    parts[at] = shortWord(parts[at]);
  }
  // Still too long: leave out words from the middle, keeping the first and the last (the product, e.g. JOG).
  while (len() > room && parts.length > 2) parts.splice(parts.length > 3 ? parts.length - 2 : 1, 1);
  return dedupeSku(parts.join("-"));
}

/** Base words that repeat an option (a colour, a size) are left out: AY-Grey-Joggers + Grey → AY-Joggers. */
function baseWithoutOptions(base: string, tail: string[], options: Record<string, string>, names: string[]): string {
  const hasColour = names.some((n) => /colou?r/i.test(n));
  const drop = new Set<string>(tail.flatMap((t) => [t.toUpperCase(), ...t.toUpperCase().split("-")]));
  for (const n of names) for (const w of String(options[n] ?? "").split(/[^A-Za-z0-9]+/)) if (w) drop.add(w.toUpperCase());
  const parts = base.split("-");
  return [parts[0], ...parts.slice(1).filter((p) => !drop.has(p.toUpperCase()) && !(hasColour && CODES.has(p.toUpperCase())))].join("-");
}

const tailOf = (options: Record<string, string>, names: string[]) => names.map((n) => skuPart(options[n] ?? "", n)).filter(Boolean);

/** Base SKU + each option, short and with no word twice: AY-Fleece-Cuffed-Joggers + {Colour: Grey, Size: S} → AY-FLC-CUF-JOG-GRY-S. */
export function variantSku(base: string, options: Record<string, string>, names = Object.keys(options), max = SKU_MAX): string {
  const tail = tailOf(options, names);
  const t = tail.join("-");
  const b = fitBase(baseWithoutOptions(base, tail, options, names), t ? max - t.length - 1 : max);
  return fitSku([b, t].filter(Boolean).join("-"), max);
}

/**
 * SKUs for all the variations of one product at once: the same short base on every row (sized for the
 * longest options), and every SKU different (-2, -3 added if two would be the same).
 */
export function variantSkus(base: string, list: Record<string, string>[], names: string[], taken: string[] = [], max = SKU_MAX): string[] {
  const tails = list.map((o) => tailOf(o, names));
  const longest = Math.max(0, ...tails.map((t) => t.join("-").length));
  const room = longest ? max - longest - 1 : max;
  const used = new Set(taken.map((s) => s.toUpperCase()));
  return list.map((o, k) => {
    const t = tails[k].join("-");
    const want = fitSku([fitBase(baseWithoutOptions(base, tails[k], o, names), room), t].filter(Boolean).join("-"), max);
    let sku = want;
    for (let i = 2; used.has(sku.toUpperCase()); i++) sku = `${fitSku(want, max - String(i).length - 1)}-${i}`;
    used.add(sku.toUpperCase());
    return sku;
  });
}

/** The options other than colour (the size): one size weighs the same in every colour. */
export const sizeKey = (o: Record<string, string>) => JSON.stringify(Object.entries(o).filter(([k]) => !/colou?r/i.test(k)).map(([k, v]) => [k.toLowerCase(), v.trim().toLowerCase()]).sort());

/**
 * Weights that grow with the size: the first size keeps `base`, each bigger size weighs `pct`% more than the
 * one before (S 200 g, +10%: M 220 g, L 242 g). Sizes go in the order they appear; every colour of a size gets
 * the same weight. Returns one weight (grams, as text) per item.
 */
export function stepWeights(options: Record<string, string>[], base: number, pct: number): string[] {
  const order: string[] = [];
  for (const o of options) if (!order.includes(sizeKey(o))) order.push(sizeKey(o));
  return options.map((o) => String(Math.round(base * Math.pow(1 + pct / 100, order.indexOf(sizeKey(o))))));
}
