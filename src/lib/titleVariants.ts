import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { db } from "./db";
import { aiKeyInfo } from "./aiKey";
import { getSettings } from "./settings";
import { LIMITS, listingKeyFor, marketplaceLabel, shapeOf } from "./channels";

// A slightly different title for each selling account of the same marketplace,
// so two eBay (or Amazon...) accounts never show the very same title for one product.
// The first account on a marketplace keeps the channel listing's title; each other
// account gets its own AI rewording, kept and reused until the listing's title changes.

const MODEL = process.env.AI_MODEL || "claude-opus-5-5";

/** On unless switched off in Settings → Miscellaneous → Listing defaults. */
export function varyTitlesOn() {
  return getSettings().vary_titles !== "0";
}

/** A title within the limit, cut at a whole word and without half a phrase at its end ("... EN ISO", "... Top with"). */
export function cutTitle(title: string, max: number): string {
  if ([...title].length <= max) return title;
  // Cut inside a word: the part word goes. Cut exactly between two words: the last one is whole and stays.
  const chars = [...title];
  let t = chars.slice(0, max).join("");
  if (!/\s/.test(chars[max])) t = t.replace(/\s+\S*$/, "");
  for (let was = ""; was !== t; ) {
    was = t;
    t = t.replace(/[\s,;:&+\/|(-]+$/, "").replace(/\s+(EN(\s+ISO)?|ISO|BS|class|size|sizes|with|for|and|in|to|of|the|a|by)$/i, "");
  }
  return t;
}

/** Characters a channel allows in a title. Your own channels use their own limit when set. */
export function titleMax(listingKey: string): number {
  if (listingKey.startsWith("c_")) {
    const c = db().prepare(`SELECT title_limit FROM custom_channels WHERE key = ?`).get(listingKey) as { title_limit: number | null } | undefined;
    if (c?.title_limit) return c.title_limit;
  }
  return LIMITS[shapeOf(listingKey)]?.title?.[0] ?? 200;
}

const len = (s: string) => [...s].length;
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** The title kept for this product on this account, if it was made from the listing's current title. */
export function storedTitle(productId: number, accountId: number, baseTitle: string): string | null {
  if (!varyTitlesOn()) return null;
  const r = db().prepare(`SELECT base_title, title FROM title_variants WHERE product_id = ? AND account_id = ?`).get(productId, accountId) as { base_title: string; title: string } | undefined;
  return r && r.base_title === baseTitle ? r.title : null;
}

/** Forgets this product's account titles, so new ones are written next time. */
export function clearTitleVariants(productId: number) {
  db().prepare(`DELETE FROM title_variants WHERE product_id = ?`).run(productId);
}

type Row = { account_id: number; channel: string; name: string; overrides: string | null; defaults: string | null };

/**
 * Makes sure every account this product goes to has its own title.
 * Safe to call often: it only asks the AI for accounts that have no title for the
 * listing's current wording. Failures are logged and the listing title is used.
 */
export async function ensureTitleVariants(productId: number, onlyListingKey?: string): Promise<void> {
  if (!varyTitlesOn()) return;
  const rows = db()
    .prepare(
      `SELECT t.account_id, a.channel, a.name, t.overrides, a.defaults FROM listing_targets t JOIN accounts a ON a.id = t.account_id
       WHERE t.product_id = ? ORDER BY a.id`,
    )
    .all(productId) as Row[];
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    const k = listingKeyFor(r.channel);
    if (onlyListingKey && k !== onlyListingKey) continue;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  // Each marketplace is asked at the same time.
  await Promise.all([...groups].map(([key, accs]) => fillGroup(productId, key, accs)));
}

async function fillGroup(productId: number, key: string, accs: Row[]) {
  {
    if (accs.length < 2) return;
    const l = db().prepare(`SELECT data FROM listings WHERE product_id = ? AND channel = ?`).get(productId, key) as { data: string } | undefined;
    if (!l) return;
    const base = String((JSON.parse(l.data) as { title?: unknown }).title ?? "").trim();
    if (!base) return;
    // The first account keeps the listing title. An account with its own typed title needs none.
    const need = accs.slice(1).filter((a) => {
      const o = a.overrides ? (JSON.parse(a.overrides) as { title?: string }) : {};
      return !o.title?.trim() && storedTitle(productId, a.account_id, base) == null;
    });
    if (!need.length) return;
    const taken = [base, ...accs.slice(1).map((a) => storedTitle(productId, a.account_id, base)).filter((t): t is string => !!t)];
    // Room left once the account's "Title starts with / ends with" words are added.
    const room = (a: Row) => {
      const d = a.defaults ? (JSON.parse(a.defaults) as { title_prefix?: string; title_suffix?: string }) : {};
      const extra = [d.title_prefix, d.title_suffix].filter(Boolean).map((s) => len(s!) + 1).reduce((x, y) => x + y, 0);
      return Math.max(20, titleMax(key) - extra);
    };
    const max = Math.min(...need.map(room));
    try {
      const made = await writeVariants(base, need.length, max, taken, marketplaceLabel(key));
      const save = db().prepare(
        `INSERT INTO title_variants (product_id, account_id, base_title, title) VALUES (?, ?, ?, ?)
         ON CONFLICT(product_id, account_id) DO UPDATE SET base_title = excluded.base_title, title = excluded.title, created_at = datetime('now')`,
      );
      need.forEach((a, i) => {
        if (made[i]) save.run(productId, a.account_id, base, made[i]);
      });
    } catch (e) {
      console.error(`Account titles for product ${productId} (${key}):`, e instanceof Error ? e.message : e);
    }
  }
}

const VariantsSchema = z.object({ titles: z.array(z.string()) });

/** Asks the AI for `n` rewordings of a title, each different from the others and from `taken`. */
async function writeVariants(base: string, n: number, max: number, taken: string[], channelLabel: string): Promise<string[]> {
  const { key } = aiKeyInfo();
  if (!key) throw new Error("No AI key");
  const client = new Anthropic({ apiKey: key });
  const prompt = [
    `This ${channelLabel} title is used for the same product on several selling accounts of one UK seller. Write ${n} new version(s), one for each other account, so no two accounts show the same title.`,
    `Original title:\n${base}`,
    taken.length > 1 ? `Titles already in use (do not repeat them):\n${taken.join("\n")}` : null,
    `Rules:
- Keep each one close to the original: same product, same facts, same main search words. Only change word order, swap in a common synonym, or move or rephrase one feature.
- Never add a fact, size, colour, quantity, brand or claim that is not in the original, and never drop the product type.
- Each title at most ${max} characters. Follow ${channelLabel}'s title rules: no ALL CAPS words, no promotional words (free, sale, best, cheap), no symbols like !!! or ***, no emojis.
- Every title must be clearly different from the original and from each other, not just a change of punctuation or capital letters.
- UK English.`,
  ]
    .filter(Boolean)
    .join("\n\n");
  const response = await client.beta.messages.parse({
    model: MODEL,
    max_tokens: 4000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low", format: betaZodOutputFormat(VariantsSchema) },
    messages: [{ role: "user", content: prompt }],
  });
  if (response.stop_reason !== "end_turn" || !response.parsed_output) throw new Error(`AI answer not usable (${response.stop_reason})`);
  return pickVariants(response.parsed_output.titles, n, max, taken);
}

/** Keeps the AI's titles that fit and are really different; trims any that run over at a word break. */
export function pickVariants(titles: string[], n: number, max: number, taken: string[]): string[] {
  const seen = new Set(taken.map(norm));
  // Too short to be the same product title (taken[0] is the listing title).
  const min = Math.min(20, Math.floor(len(taken[0] ?? "") / 2));
  const out: string[] = [];
  for (const raw of titles) {
    let t = raw.replace(/\s+/g, " ").trim();
    t = cutTitle(t, max);
    const k = norm(t);
    if (!t || !k || len(t) < min || seen.has(k)) continue;
    seen.add(k);
    out.push(t);
    if (out.length === n) break;
  }
  return out;
}
