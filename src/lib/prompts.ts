import { db } from "./db";
import { CHANNELS } from "./channels";
import { STARTER_PROMPTS } from "./starterPrompts";

// Saved AI instructions. Channel prompts apply to one channel's listing;
// category prompts (the "master" prompt) apply to every channel.

export const PROMPT_DEFAULTS = [
  { key: "main_photo", label: "Main photo", options: [["", "No preference"], ["hero", "Hero image allowed (lifestyle or designed)"], ["white", "Plain white background only"]] },
  { key: "brand", label: "Brand" },
  { key: "condition", label: "Condition", hint: "e.g. New" },
  { key: "title_include", label: "Title must include", hint: "Words to always put in the title" },
  { key: "avoid_words", label: "Words to avoid" },
  { key: "tone", label: "Tone of writing", hint: "e.g. friendly, technical, premium" },
] as const;

export type PromptDefaults = Partial<Record<(typeof PROMPT_DEFAULTS)[number]["key"], string>>;
export type Prompt = { id: number; kind: "channel" | "category"; channel: string | null; name: string; body: string; defaults: PromptDefaults; required: string[]; updated_at: string };
type Row = Omit<Prompt, "defaults" | "required"> & { defaults: string | null; required: string | null };

const hydrate = (r: Row): Prompt => ({ ...r, defaults: r.defaults ? JSON.parse(r.defaults) : {}, required: r.required ? JSON.parse(r.required) : [] });

export function listPrompts(kind: "channel" | "category", channel?: string): Prompt[] {
  const rows = (kind === "category"
    ? db().prepare(`SELECT * FROM prompts WHERE kind = 'category' ORDER BY name COLLATE NOCASE`).all()
    : db().prepare(`SELECT * FROM prompts WHERE kind = 'channel' AND channel = ? ORDER BY id`).all(channel)) as Row[];
  return rows.map(hydrate);
}

export function getPrompt(id: number | null | undefined): Prompt | null {
  if (!id) return null;
  const r = db().prepare(`SELECT * FROM prompts WHERE id = ?`).get(id) as Row | undefined;
  return r ? hydrate(r) : null;
}

export function savePrompt(p: { id?: number | null; kind: "channel" | "category"; channel?: string | null; name: string; body: string; defaults: PromptDefaults; required: string[] }) {
  const defaults = JSON.stringify(Object.fromEntries(Object.entries(p.defaults).filter(([, v]) => v)));
  const required = JSON.stringify(p.required.filter(Boolean));
  if (p.id) {
    db().prepare(`UPDATE prompts SET name = ?, body = ?, defaults = ?, required = ?, updated_at = datetime('now') WHERE id = ?`).run(p.name, p.body, defaults, required, p.id);
    return p.id;
  }
  return Number(
    db().prepare(`INSERT INTO prompts (kind, channel, name, body, defaults, required) VALUES (?, ?, ?, ?, ?, ?)`).run(p.kind, p.kind === "channel" ? p.channel : null, p.name, p.body, defaults, required).lastInsertRowid,
  );
}

export function deletePrompt(id: number) {
  db().prepare(`DELETE FROM category_prompts WHERE category_id = ?`).run(id);
  db().prepare(`DELETE FROM prompts WHERE id = ?`).run(id);
}

// ---------- Categories: one set of prompts, one box per channel ----------

/** Makes sure "General" exists. The first time, it takes each channel's saved prompt so nothing is lost. */
export function ensureGeneral(): number {
  const g = db().prepare(`SELECT id FROM prompts WHERE kind = 'category' AND name = 'General' COLLATE NOCASE`).get() as { id: number } | undefined;
  if (g) return g.id;
  const id = savePrompt({ kind: "category", name: "General", body: "", defaults: {}, required: [] });
  const texts: Record<string, string> = {};
  for (const c of listingChannels()) {
    const ps = listPrompts("channel", c.key);
    const p = ps.find((x) => x.id === lastPromptId(c.key)) ?? ps[0];
    if (p?.body) texts[c.key] = p.body;
  }
  saveCategoryTexts(id, texts);
  return id;
}

/** Categories with General first, then A to Z. */
export function listCategories(): Prompt[] {
  const gid = ensureGeneral();
  const all = listPrompts("category");
  return [...all.filter((p) => p.id === gid), ...all.filter((p) => p.id !== gid)];
}

export function categoryTexts(categoryId: number | null | undefined): Record<string, string> {
  if (!categoryId) return {};
  const rows = db().prepare(`SELECT channel, body FROM category_prompts WHERE category_id = ?`).all(categoryId) as { channel: string; body: string }[];
  return Object.fromEntries(rows.map((r) => [r.channel, r.body]));
}

export function saveCategoryTexts(categoryId: number, texts: Record<string, string>) {
  const up = db().prepare(`INSERT INTO category_prompts (category_id, channel, body) VALUES (?, ?, ?) ON CONFLICT(category_id, channel) DO UPDATE SET body = excluded.body`);
  db().transaction(() => {
    for (const [k, v] of Object.entries(texts)) up.run(categoryId, k, v);
  })();
}

// ---------- Channels you add yourself ----------

export type CustomChannel = { key: string; label: string; title_limit: number | null };

export function listCustomChannels(): CustomChannel[] {
  return db().prepare(`SELECT key, label, title_limit FROM custom_channels ORDER BY label COLLATE NOCASE`).all() as CustomChannel[];
}

export function addCustomChannel(label: string, titleLimit: number | null) {
  const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 30);
  if (!slug) throw new Error("Give the channel a name.");
  const key = `c_${slug}`;
  db().prepare(`INSERT INTO custom_channels (key, label, title_limit) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET label = excluded.label, title_limit = excluded.title_limit`).run(key, label.trim(), titleLimit);
  if (!listPrompts("channel", key).length) savePrompt({ kind: "channel", channel: key, name: `Standard ${label.trim()}`, body: "", defaults: {}, required: [] });
  return key;
}

export function deleteCustomChannel(key: string) {
  db().prepare(`DELETE FROM custom_channels WHERE key = ?`).run(key);
  db().prepare(`DELETE FROM prompts WHERE kind = 'channel' AND channel = ?`).run(key);
}

/** Every channel a listing is written for: the built-in ones, then yours. */
export function listingChannels(): { key: string; label: string; custom: boolean; titleLimit?: number | null }[] {
  return [...CHANNELS.map((c) => ({ key: c.key as string, label: c.label as string, custom: false })), ...listCustomChannels().map((c) => ({ key: c.key, label: c.label, custom: true, titleLimit: c.title_limit }))];
}

// ---------- Which prompt was used last ----------

export function lastPromptId(slot: string): number | null {
  const r = db().prepare(`SELECT value FROM settings WHERE key = ?`).get(`last_prompt:${slot}`) as { value: string } | undefined;
  return r ? Number(r.value) || null : null;
}
export function setLastPromptId(slot: string, id: number | null) {
  db().prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(`last_prompt:${slot}`, String(id ?? ""));
}

/** The prompt choice saved on a product: which saved prompts, plus the text as used for that product. */
export type PromptChoice = { category?: { id: number | null; text: string }; channels: Record<string, { id: number | null; text: string }> };

export function describeForAi(choice: PromptChoice | null, productCategory?: string) {
  const where = productCategory ? `Product category: ${productCategory}` : "";
  if (!choice) return { categoryText: where, perChannel: {} as Record<string, string> };
  const fmt = (p: Prompt | null, text: string) => {
    const parts = [text.trim()];
    const d = p?.defaults ?? {};
    for (const f of PROMPT_DEFAULTS) {
      const v = d[f.key];
      if (!v) continue;
      if (f.key === "main_photo") parts.push(v === "hero" ? "Main photo: a hero image (lifestyle or designed) is allowed as the first photo." : "Main photo: must be the product on a plain white background.");
      else parts.push(`${f.label}: ${v}`);
    }
    if (p?.required.length) parts.push(`These details must be filled in (if unknown, add them to master.needs_checking): ${p.required.join(", ")}.`);
    return parts.filter(Boolean).join("\n");
  };
  const cat = [where, choice.category ? fmt(getPrompt(choice.category.id), choice.category.text) : ""].filter(Boolean).join("\n");
  const perChannel = Object.fromEntries(Object.entries(choice.channels).map(([k, v]) => [k, fmt(getPrompt(v.id), v.text)]).filter(([, t]) => t));
  return { categoryText: cat, perChannel };
}

/** Details the chosen category prompt says must be filled, for highlighting on the product page. */
export function requiredFor(choice: PromptChoice | null): string[] {
  if (!choice) return [];
  const ids = [choice.category?.id, ...Object.values(choice.channels).map((c) => c.id)];
  return [...new Set(ids.flatMap((id) => getPrompt(id)?.required ?? []))];
}

const summarise = (p: Prompt) =>
  [p.defaults.main_photo === "hero" ? "Hero main photo" : p.defaults.main_photo === "white" ? "White background main photo" : "", p.defaults.brand ? `Brand ${p.defaults.brand}` : "", p.defaults.condition ?? "", p.required.length ? `Must fill: ${p.required.join(", ")}` : ""]
    .filter(Boolean)
    .join(" · ");

/** Everything the PromptPicker needs, starting from a product's saved choice or the last category used. */
export function pickerProps(choice: PromptChoice | null) {
  const categories = listCategories();
  const chans = listingChannels();
  const wanted = choice ? choice.category?.id ?? null : lastPromptId("category");
  const cat = categories.find((c) => c.id === wanted) ?? (choice ? null : categories[0]) ?? null;
  const texts = categoryTexts(cat?.id);
  return {
    categories: categories.map((p) => ({ id: p.id, name: p.name, body: p.body, summary: summarise(p), channels: categoryTexts(p.id) })),
    category: cat?.id ?? null,
    categoryText: choice?.category?.text ?? cat?.body ?? "",
    channels: chans.map((c) => ({ key: c.key, label: c.label, text: choice?.channels[c.key]?.text ?? texts[c.key] ?? "" })),
  };
}

/** Reads the PromptPicker fields from a form, and remembers the choice for next time. */
export function readPromptChoice(f: FormData): PromptChoice | null {
  if (!f.has("prompt_category_text") && !f.has("prompt_category_id")) return null;
  const id = (k: string) => Number(f.get(k)) || null;
  const text = (k: string) => String(f.get(k) ?? "");
  const choice: PromptChoice = { category: { id: id("prompt_category_id"), text: text("prompt_category_text") }, channels: {} };
  setLastPromptId("category", choice.category!.id);
  for (const c of listingChannels()) {
    if (!f.has(`prompt_${c.key}_text`)) continue;
    choice.channels[c.key] = { id: id(`prompt_${c.key}_id`), text: text(`prompt_${c.key}_text`) };
    setLastPromptId(c.key, choice.channels[c.key].id);
  }
  return choice;
}

// ---------- Ready-made prompts ----------

/**
 * Adds the ready-made prompts that are missing. A prompt you already have with the same name is left alone,
 * unless replace is set. Without replace, General only gets its empty boxes filled.
 */
export function installStarterPrompts(replace: boolean) {
  const gid = ensureGeneral();
  const out = { added: [] as string[], replaced: [] as string[], kept: [] as string[], generalFilled: 0 };
  db().transaction(() => {
    for (const s of STARTER_PROMPTS) {
      const isGeneral = s.name.toLowerCase() === "general";
      const row = db().prepare(`SELECT id FROM prompts WHERE kind = 'category' AND name = ? COLLATE NOCASE`).get(s.name) as { id: number } | undefined;
      const existing = getPrompt(isGeneral ? gid : row?.id);
      if (isGeneral && existing && !replace) {
        const texts = categoryTexts(existing.id);
        const fill: Record<string, string> = {};
        for (const [k, v] of Object.entries(s.channels)) if (!texts[k]?.trim()) fill[k] = v;
        if (!existing.body.trim() || existing.body.trim() === "No special rules for this category.") {
          savePrompt({ ...existing, body: s.body });
          out.generalFilled++;
        }
        saveCategoryTexts(existing.id, fill);
        out.generalFilled += Object.keys(fill).length;
        continue;
      }
      if (existing && !replace) {
        out.kept.push(s.name);
        continue;
      }
      const id = savePrompt({ id: existing?.id, kind: "category", name: existing?.name ?? s.name, body: s.body, defaults: s.defaults, required: s.required });
      saveCategoryTexts(id, s.channels);
      (existing ? out.replaced : out.added).push(s.name);
    }
  })();
  return out;
}
