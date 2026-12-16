import { db } from "./db";
import { categoryLine, getChannelMap } from "./categories";
import type { ChannelField } from "./connectors/common";
import { amazonRequiredFields } from "./connectors/amazon";
import { ebayRequiredAspects } from "./connectors/ebay";
import { tiktokRequiredAttributes } from "./connectors/tiktok";

// Required details of each marketplace category (Amazon's Fabric Type and Country of Origin,
// eBay's required item specifics, TikTok's required attributes), asked for on Add product.
// The values typed are kept per marketplace category and offered again for the next product
// in it, until they are changed.

export const FIELD_CHANNELS = [
  { key: "amazon", label: "Amazon" },
  { key: "ebay", label: "eBay" },
  { key: "tiktok", label: "TikTok Shop" },
] as const;

export type FieldGroup = {
  channel: string;
  label: string;
  /** The marketplace's own category (Amazon product type, eBay or TikTok category number). */
  category: string | null;
  fields: (ChannelField & { value: string })[];
  /** Why no fields can be shown (no category set, not connected...). */
  note?: string;
};

/** The marketplace category a ListFlow category is linked to (its own, else the one above it). */
export function marketplaceCategory(categoryId: number | null | undefined, channel: string): string | null {
  for (const c of [...categoryLine(categoryId)].reverse()) {
    const m = getChannelMap(c.id)[channel];
    if (m?.value) return m.value;
  }
  return null;
}

export function rememberedValues(channel: string, category: string): Record<string, string> {
  const rows = db().prepare(`SELECT field, value FROM channel_field_defaults WHERE channel = ? AND category = ?`).all(channel, category) as { field: string; value: string }[];
  return Object.fromEntries(rows.map((r) => [r.field, r.value]));
}

/** Required details for the chosen category on the marketplaces of the picked accounts. */
export async function channelFieldGroups(categoryId: number | null, accountIds: number[], current: Record<string, Record<string, string>> = {}): Promise<FieldGroup[]> {
  if (!accountIds.length) return [];
  const accs = db()
    .prepare(`SELECT id, channel, connected, active FROM accounts WHERE id IN (${accountIds.map(() => "?").join(",")})`)
    .all(...accountIds) as { id: number; channel: string; connected: number; active: number }[];
  const out: FieldGroup[] = [];
  for (const ch of FIELD_CHANNELS) {
    const mine = accs.filter((a) => a.channel === ch.key);
    if (!mine.length) continue;
    const g: FieldGroup = { channel: ch.key, label: ch.label, category: null, fields: [] };
    out.push(g);
    if (!categoryId) {
      g.note = `Pick the product category above to see what ${ch.label} requires.`;
      continue;
    }
    const cat = marketplaceCategory(categoryId, ch.key);
    if (!cat) {
      g.note = `This category has no ${ch.label} category linked yet, so the AI fills ${ch.label}'s details. Link one on the Categories page to type them here.`;
      continue;
    }
    g.category = cat;
    const live =
      mine.find((a) => a.connected && a.active) ??
      (db().prepare(`SELECT id, channel, connected, active FROM accounts WHERE channel = ? AND connected = 1 AND active = 1 ORDER BY id LIMIT 1`).get(ch.key) as (typeof mine)[number] | undefined);
    if (!live) {
      g.note = `Connect a ${ch.label} account to see what its category requires.`;
      continue;
    }
    try {
      const fields =
        ch.key === "amazon" ? await amazonRequiredFields(live.id, cat)
        : ch.key === "ebay" ? (/^\d+$/.test(cat) ? await ebayRequiredAspects(live.id, cat) : [])
        : /^\d+$/.test(cat) ? await tiktokRequiredAttributes(live.id, cat) : [];
      const saved = { ...rememberedValues(ch.key, cat), ...(current[ch.key] ?? {}) };
      g.fields = fields.map((f) => ({ ...f, value: saved[f.key] ?? "" }));
      if (!fields.length) g.note = `${ch.label} requires nothing extra in this category.`;
    } catch (e) {
      g.note = `Could not read ${ch.label}'s requirements: ${e instanceof Error ? e.message : e}`;
    }
  }
  return out;
}

/** Reads the cf__channel__field boxes and the cf_cat__channel categories from a form. */
export function readChannelFields(f: FormData): { values: Record<string, Record<string, string>>; categories: Record<string, string> } {
  const values: Record<string, Record<string, string>> = {};
  const categories: Record<string, string> = {};
  for (const [k, v] of f.entries()) {
    if (typeof v !== "string") continue;
    const m = /^cf__([a-z]+)__(.+)$/.exec(k);
    if (m && v.trim()) (values[m[1]] ??= {})[m[2]] = v.trim();
    const c = /^cf_cat__([a-z]+)$/.exec(k);
    if (c && v.trim()) categories[c[1]] = v.trim();
  }
  return { values, categories };
}

/** Saves the typed details on the product, and (unless switched off) keeps them for the next product in the same marketplace category. */
export function saveChannelFields(productId: number, f: FormData) {
  const { values, categories } = readChannelFields(f);
  db().prepare(`UPDATE products SET channel_fields = ? WHERE id = ?`).run(Object.keys(values).length ? JSON.stringify(values) : null, productId);
  if (f.has("cf_present") && !f.get("cf_remember")) return;
  const up = db().prepare(
    `INSERT INTO channel_field_defaults (channel, category, field, value) VALUES (?, ?, ?, ?)
     ON CONFLICT(channel, category, field) DO UPDATE SET value = excluded.value`,
  );
  db().transaction(() => {
    for (const [ch, m] of Object.entries(values)) {
      const cat = categories[ch];
      if (cat) for (const [k, v] of Object.entries(m)) up.run(ch, cat, k, v);
    }
  })();
}

export function productChannelFields(raw: string | null | undefined): Record<string, Record<string, string>> {
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}
