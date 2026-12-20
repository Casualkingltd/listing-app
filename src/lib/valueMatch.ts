import Anthropic from "@anthropic-ai/sdk";
import { db } from "./db";
import { aiKeyInfo } from "./aiKey";
import { extractJson } from "./ai";

// Each marketplace category has its own list of accepted values for a detail (eBay's Size:
// 2XL, 3XL, 5-6 Years...; Amazon's enums). A value typed, uploaded or written by the AI that is
// not on the list (XXL, "Age 5-6", Gray) is changed to the matching accepted value: by rules
// first, then by the AI for anything left, and the choice is kept so it is the same every time.

const norm = (s: string) => s.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, " ").trim();

/** XXL → 2XL, XXXL → 3XL, Extra Large → XL..., and back. */
function sizeForms(v: string): string[] {
  const n = norm(v).replace(/\s+/g, "");
  const out = new Set<string>([n]);
  const xs = n.match(/^(x+)(s|l)$/);
  if (xs) out.add(`${xs[1].length}x${xs[2]}`);
  const num = n.match(/^(\d)x(s|l)$/);
  if (num) out.add(`${"x".repeat(Number(num[1]))}${num[2]}`);
  const words: Record<string, string> = {
    extrasmall: "xs", small: "s", medium: "m", large: "l", extralarge: "xl", extraextralarge: "xxl", xxlarge: "xxl", xxxlarge: "xxxl",
    sml: "s", med: "m", lrg: "l", onesize: "onesize", freesize: "onesize", os: "onesize", universal: "onesize",
  };
  if (words[n]) out.add(words[n]);
  for (const [w, s] of Object.entries(words)) if (s === n) out.add(w);
  for (const f of [...out]) {
    const m = f.match(/^(x+)(s|l)$/);
    if (m) out.add(`${m[1].length}x${m[2]}`);
  }
  return [...out];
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
  const forms = new Set(sizeForms(value));
  const bySize = allowed.find((a) => sizeForms(a).some((f) => forms.has(f)));
  if (bySize) return bySize;
  const age = ageForm(value);
  if (age) {
    const hit = allowed.find((a) => ageForm(a) === age || flat(a) === age);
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
