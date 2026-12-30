import Anthropic from "@anthropic-ai/sdk";
import { db } from "./db";
import { aiKeyInfo } from "./aiKey";
import { extractJson } from "./ai";

// Each marketplace category has its own list of accepted values for a detail (eBay's Size:
// 2XL, 3XL, 5-6 Years...; Amazon's enums). A value typed, uploaded or written by the AI that is
// not on the list (XXL, "Age 5-6", Gray) is changed to the matching accepted value: by rules
// first, then by the AI for anything left, and the choice is kept so it is the same every time.

const norm = (s: string) => s.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, " ").trim();

/**
 * One key for every way of writing a letter size: XXL, 2XL, 2X-Large, XX-Large, Extra Extra Large and xx_l
 * are all "l2"; 4XL, XXXXL, 4X-Large and 4x_l are "l4"; L is "l0", XS is "s1". Null for other values.
 */
export function sizeKey(v: string): string | null {
  let n = norm(v).replace(/\s+/g, "");
  if (/^(onesize|freesize|os|universal)$/.test(n)) return "onesize";
  n = n.replace(/^(sml)$/, "s").replace(/^med$/, "m").replace(/^lrg$/, "l");
  n = n.replace(/extra/g, "x").replace(/large$/, "l").replace(/small$/, "s").replace(/^medium$/, "m");
  if (n === "m") return "m";
  const num = n.match(/^(\d{1,2})x(l|s)$/);
  if (num) return `${num[2]}${Number(num[1])}`;
  const xs = n.match(/^(x*)(l|s)$/);
  if (xs) return `${xs[2]}${xs[1].length}`;
  return null;
}
/** Plus sizes written without the L (4X, 5X): the same as 4XL, 5XL, but only when nothing else matches. */
function plusKey(v: string): string | null {
  const m = norm(v).replace(/\s+/g, "").match(/^(\d{1,2})x$/);
  return m && Number(m[1]) > 0 ? `l${Number(m[1])}` : null;
}
/** Whether two values are the same letter size written another way (4XL and 4x_l, or 4XL and 4X). */
export function sameSize(a: string, b: string): boolean {
  const ka = sizeKey(a) ?? plusKey(a);
  return !!ka && ka === (sizeKey(b) ?? plusKey(b));
}

/** A size that covers two letter sizes, with or without its measurement: "S/M (58-59cm)" is S to M, "L-XL" is L to XL. Null for other values. */
export function sizePair(v: string): [string, string] | null {
  const m = v.replace(/\([^)]*\)/g, " ").trim().match(/^(.+?)\s*(?:\/|-|–|\bto\b)\s*(.+)$/i);
  if (!m) return null;
  // X-Large and 2X-Large are one size with a hyphen in it.
  if (sizeKey(v.replace(/\([^)]*\)/g, " "))) return null;
  const [a, b] = [sizeKey(m[1]), sizeKey(m[2])];
  return a && b && a !== b && a !== "onesize" && b !== "onesize" ? [m[1].trim(), m[2].trim()] : null;
}

/** "Age 5-6", "5-6Y", "5 - 6 yrs", "5/6 years" → "5-6years"; "12 months" → "12months". */
function ageForm(v: string): string | null {
  const n = norm(v).replace(/^age /, "");
  const m = n.match(/^(\d{1,2})\s*(?:to|-|\/|\s)\s*(\d{1,2})\s*(y|yr|yrs|year|years)?$/) ?? n.match(/^(\d{1,2})(?:\s*)(y|yr|yrs|year|years)$/);
  if (m && m[2] && /^\d/.test(m[2])) return `${Number(m[1])}-${Number(m[2])}years`;
  if (m) return `${Number(m[1])}years`;
  const mo = n.match(/^(\d{1,2})\s*(?:-|to)?\s*(\d{1,2})?\s*(m|mth|mths|month|months)$/);
  if (mo) return mo[2] ? `${Number(mo[1])}-${Number(mo[2])}months` : `${Number(mo[1])}months`;
  return null;
}

/** Shoe and other number sizes: "UK 6", "6 UK" and "6" are all "6"; "UK 6.5" is "6.5". Null for other values (EU 39, 6-7). */
function ukNumber(v: string): string | null {
  const m = v.trim().match(/^(?:uk\s*)?(\d{1,2}(?:\.5)?)(?:\s*uk)?$/i);
  return m ? String(Number(m[1])) : null;
}

const COLOUR_SYNONYMS: Record<string, string[]> = {
  grey: ["gray", "charcoal", "grey marl", "heather grey"],
  navy: ["navy blue", "dark blue"],
  beige: ["cream", "stone", "sand", "camel", "tan"],
  pink: ["fuchsia", "rose", "baby pink"],
  multicoloured: ["multicolour", "multicolor", "multi", "mixed"],
  white: ["off white", "ivory"],
  purple: ["lilac", "violet", "mauve"],
  green: ["khaki", "olive", "mint"],
  red: ["burgundy", "maroon", "wine"],
  blue: ["sky blue", "royal blue", "light blue"],
};

/** The accepted value that is the same thing, by rules only, or null. */
export function matchByRules(value: string, allowed: string[], loose = true): string | null {
  if (!value.trim() || !allowed.length) return null;
  const exact = allowed.find((a) => a === value) ?? allowed.find((a) => norm(a) === norm(value));
  if (exact) return exact;
  const flat = (a: string) => norm(a).replace(/\s+/g, "");
  const key = sizeKey(value) ?? plusKey(value);
  if (key) {
    const bySize = allowed.find((a) => sizeKey(a) === key) ?? allowed.find((a) => plusKey(a) === key);
    if (bySize) return bySize;
  }
  const age = ageForm(value);
  if (age) {
    const hit = allowed.find((a) => ageForm(a) === age || flat(a) === age);
    if (hit) return hit;
  }
  const uk = ukNumber(value);
  if (uk) {
    const hit = allowed.find((a) => ukNumber(a) === uk);
    if (hit) return hit;
  }
  if (!loose) return null;
  // Colours: one word of the other ("Navy" ↔ "Navy Blue"), then common synonyms.
  const nv = norm(value);
  const word = allowed.find((a) => norm(a).split(" ").includes(nv) || nv.split(" ").includes(norm(a)));
  if (word && nv.length > 2) return word;
  for (const [base, alts] of Object.entries(COLOUR_SYNONYMS)) {
    if (nv === base || alts.includes(nv)) {
      const hit = allowed.find((a) => norm(a) === base) ?? allowed.find((a) => alts.includes(norm(a)));
      if (hit) return hit;
    }
  }
  return null;
}

function remembered(channel: string, category: string, aspect: string, value: string): string | null {
  const r = db().prepare(`SELECT mapped FROM value_maps WHERE channel = ? AND category = ? AND aspect = ? AND value = ?`).get(channel, category, aspect, value) as { mapped: string } | undefined;
  return r?.mapped ?? null;
}
/** Keeps the accepted value for a value, so it is used every time from now on. */
export function remember(channel: string, category: string, aspect: string, value: string, mapped: string) {
  db()
    .prepare(`INSERT INTO value_maps (channel, category, aspect, value, mapped) VALUES (?, ?, ?, ?, ?) ON CONFLICT(channel, category, aspect, value) DO UPDATE SET mapped = excluded.mapped`)
    .run(channel, category, aspect, value, mapped);
}

/** Asks the AI to pick the accepted value for each value that rules could not match. */
async function aiMatch(aspect: string, values: string[], allowed: string[]): Promise<Record<string, string>> {
  const { key } = aiKeyInfo();
  if (!key) return {};
  const client = new Anthropic({ apiKey: key });
  const r = await client.beta.messages.create({
    model: process.env.AI_MODEL || "claude-opus-5-5",
    max_tokens: 2000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low" },
    messages: [
      {
        role: "user",
        content: `A UK marketplace accepts only these values for "${aspect}":\n${allowed.slice(0, 600).join(" | ")}\n\nFor each value below, pick the accepted value that means the same (e.g. XXL → 2XL, "Age 5-6" → "5-6 Years", Gray → Grey). If none means the same, use null. Reply with one JSON object only: {"value": "accepted value or null"}.\n${values.map((v) => `- ${v}`).join("\n")}`,
      },
    ],
  });
  const out = extractJson(r.content.map((b) => (b.type === "text" ? b.text : "")).join("")) as Record<string, string | null> | undefined;
  const ok: Record<string, string> = {};
  for (const [v, m] of Object.entries(out ?? {})) if (m && allowed.includes(m)) ok[v] = m;
  return ok;
}

/** Changes each value to one the marketplace accepts, where it has a list. Unmatched values are returned as they are.
 *  strict: only listed values are accepted (colour look-alikes and the AI are used too); otherwise only
 *  the same value written another way (XXL/2XL, Age 5-6 / 5-6 Years) is changed. */
export async function toAccepted(channel: string, category: string, aspect: string, values: string[], allowed: string[], strict = true): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const left: string[] = [];
  for (const v of [...new Set(values)]) {
    const hit = (allowed.includes(v) ? v : null) ?? remembered(channel, category, aspect, v) ?? matchByRules(v, allowed, strict);
    if (hit && allowed.includes(hit)) out[v] = hit;
    else left.push(v);
  }
  if (strict && left.length && allowed.length) {
    try {
      const got = await aiMatch(aspect, left, allowed);
      for (const [v, m] of Object.entries(got)) out[v] = m;
    } catch (e) {
      console.error(`Matching ${aspect} values for ${channel}:`, e instanceof Error ? e.message : e);
    }
  }
  for (const v of values) {
    if (out[v] && out[v] !== v) remember(channel, category, aspect, v, out[v]);
    out[v] ??= v;
  }
  return out;
}
