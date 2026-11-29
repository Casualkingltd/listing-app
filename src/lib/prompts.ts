import { db } from "./db";
import { CHANNELS } from "./channels";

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
  db().prepare(`DELETE FROM prompts WHERE id = ?`).run(id);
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
  const cat = choice.category ? fmt(getPrompt(choice.category.id), choice.category.text) : "";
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

/** Everything the PromptPicker needs, starting from a product's saved choice or the last prompts used. */
export function pickerProps(choice: PromptChoice | null) {
  const toPick = (p: Prompt) => ({ id: p.id, name: p.name, body: p.body, summary: summarise(p) });
  const categories = listPrompts("category");
  const catId = choice ? choice.category?.id ?? null : lastPromptId("category");
  const catPrompt = categories.find((c) => c.id === catId) ?? null;
  return {
    categories: categories.map(toPick),
    category: catPrompt?.id ?? null,
    categoryText: choice?.category?.text ?? catPrompt?.body ?? "",
    channels: listingChannels().map((c) => {
      const prompts = listPrompts("channel", c.key);
      const saved = choice?.channels[c.key];
      const id = saved ? saved.id : lastPromptId(c.key) ?? prompts[0]?.id ?? null;
      const p = prompts.find((x) => x.id === id) ?? null;
      return { key: c.key, label: c.label, prompts: prompts.map(toPick), selected: p?.id ?? null, text: saved?.text ?? p?.body ?? "" };
    }),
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
