import { db } from "./db";
import { CHANNELS } from "./channels";
import { channelMapSummary } from "./categories";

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
export type Prompt = { id: number; kind: "channel" | "category"; channel: string | null; name: string; body: string; defaults: PromptDefaults; required: string[]; updated_at: string; parent_id?: number | null };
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

export function savePrompt(p: { id?: number | null; kind: "channel" | "category"; channel?: string | null; name: string; body: string; defaults: PromptDefaults; required: string[]; parentId?: number | null }) {
  const defaults = JSON.stringify(Object.fromEntries(Object.entries(p.defaults).filter(([, v]) => v)));
  const required = JSON.stringify(p.required.filter(Boolean));
  const parent = p.kind === "category" ? p.parentId ?? null : null;
  if (p.id) {
    db().prepare(`UPDATE prompts SET name = ?, body = ?, defaults = ?, required = ?, parent_id = ?, updated_at = datetime('now') WHERE id = ?`).run(p.name, p.body, defaults, required, parent, p.id);
    return p.id;
  }
  return Number(
    db().prepare(`INSERT INTO prompts (kind, channel, name, body, defaults, required, parent_id) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(p.kind, p.kind === "channel" ? p.channel : null, p.name, p.body, defaults, required, parent).lastInsertRowid,
  );
}

export function deletePrompt(id: number) {
  // Sub-categories go with their parent.
  const kids = db().prepare(`SELECT id FROM prompts WHERE parent_id = ?`).all(id) as { id: number }[];
  for (const k of kids) deletePrompt(k.id);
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

export type TreeCategory = Prompt & { depth: number; path: string; parentName: string | null };

/** Categories with General first, then each top category A to Z followed by its sub-categories A to Z. */
export function listCategories(): TreeCategory[] {
  const gid = ensureGeneral();
  const all = listPrompts("category");
  const byParent = new Map<number | null, Prompt[]>();
  const ids = new Set(all.map((p) => p.id));
  for (const p of all) {
    const k = p.parent_id && ids.has(p.parent_id) ? p.parent_id : null;
    byParent.set(k, [...(byParent.get(k) ?? []), p]);
  }
  const out: TreeCategory[] = [];
  const walk = (parent: Prompt | null, depth: number, path: string) => {
    for (const p of byParent.get(parent?.id ?? null) ?? []) {
      if (out.some((o) => o.id === p.id)) continue;
      const full = path ? `${path} › ${p.name}` : p.name;
      out.push({ ...p, depth, path: full, parentName: parent?.name ?? null });
      if (depth < 2) walk(p, depth + 1, full);
    }
  };
  walk(null, 0, "");
  return [...out.filter((p) => p.id === gid), ...out.filter((p) => p.id !== gid)];
}

/** A category and the ones above it, top first (Men, then T-shirts). */
export function categoryLine(id: number | null | undefined): Prompt[] {
  const line: Prompt[] = [];
  let p = getPrompt(id);
  while (p && line.length < 4) {
    line.unshift(p);
    p = p.parent_id ? getPrompt(p.parent_id) : null;
  }
  return line;
}

/** Channel prompts for a sub-category: the parent's text first, then its own. */
export function inheritedTexts(id: number | null | undefined): { body: string; channels: Record<string, string> } {
  const line = categoryLine(id);
  const join = (xs: string[]) => xs.map((x) => x.trim()).filter(Boolean).join("\n");
  const channels: Record<string, string> = {};
  const perLevel = line.map((p) => categoryTexts(p.id));
  for (const c of listingChannels()) {
    const t = join(perLevel.map((t) => t[c.key] ?? ""));
    if (t) channels[c.key] = t;
  }
  return { body: join(line.map((p) => p.body)), channels };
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

export function describeForAi(choice: PromptChoice | null) {
  if (!choice) return { categoryText: "", perChannel: {} as Record<string, string> };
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
  const line = choice.category ? categoryLine(choice.category.id) : [];
  // A sub-category takes its parent's default settings unless it sets its own.
  const merged: Prompt | null = line.length ? { ...line[line.length - 1], defaults: Object.assign({}, ...line.map((p) => p.defaults)), required: [...new Set(line.flatMap((p) => p.required))] } : null;
  const where = line.length ? `Product category: ${line.map((p) => p.name).join(" > ")}` : "";
  const cat = choice.category ? [where, fmt(merged, choice.category.text)].filter(Boolean).join("\n") : "";
  const perChannel = Object.fromEntries(Object.entries(choice.channels).map(([k, v]) => [k, fmt(getPrompt(v.id), v.text)]).filter(([, t]) => t));
  return { categoryText: cat, perChannel };
}

/** Details the chosen category prompt says must be filled, for highlighting on the product page. */
export function requiredFor(choice: PromptChoice | null): string[] {
  if (!choice) return [];
  const ids = [...categoryLine(choice.category?.id).map((p) => p.id), ...Object.values(choice.channels).map((c) => c.id)];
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
  const texts = inheritedTexts(cat?.id).channels;
  const maps = channelMapSummary();
  return {
    categories: categories.map((p) => {
      const t = inheritedTexts(p.id);
      return { id: p.id, name: p.name, path: p.path, depth: p.depth, body: t.body, summary: summarise(p), channels: t.channels, mapped: maps[p.id] ?? "" };
    }),
    category: cat?.id ?? null,
    categoryText: choice?.category?.text ?? (cat ? inheritedTexts(cat.id).body : ""),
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
