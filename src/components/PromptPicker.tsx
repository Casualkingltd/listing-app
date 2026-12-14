"use client";
import { useState } from "react";

export type PickerCategory = { id: number; name: string; path: string; depth: number; body: string; summary: string; channels: Record<string, string>; mapped: string };
export type PickerChannel = { key: string; label: string; text: string };

/** One category dropdown: picking a category sets the prompt for every channel at once. */
export function PromptPicker({ categories, category, categoryText, channels }: { categories: PickerCategory[]; category: number | null; categoryText: string; channels: PickerChannel[] }) {
  const [cat, setCat] = useState<string>(category ? String(category) : "");
  const [catText, setCatText] = useState(categoryText);
  const [text, setText] = useState<Record<string, string>>(() => Object.fromEntries(channels.map((c) => [c.key, c.text])));
  const [tab, setTab] = useState(channels[0]?.key ?? "");
  const [open, setOpen] = useState(false);
  const chosen = categories.find((p) => String(p.id) === cat);
  const filled = channels.filter((c) => text[c.key]?.trim()).length;

  function pick(id: string) {
    setCat(id);
    const c = categories.find((p) => String(p.id) === id);
    setCatText(c?.body ?? "");
    setText(Object.fromEntries(channels.map((ch) => [ch.key, c?.channels[ch.key] ?? ""])));
  }

  return (
    <div className="stack">
      <label>
        Product category
        <select name="prompt_category_id" value={cat} onChange={(e) => pick(e.target.value)}>
          <option value="">None</option>
          {categories.filter((p) => p.depth === 0 && !categories.some((k) => k.depth > 0 && k.path.startsWith(`${p.name} › `))).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          {categories.filter((p) => p.depth === 0 && categories.some((k) => k.depth > 0 && k.path.startsWith(`${p.name} › `))).map((top) => (
            <optgroup key={top.id} label={top.name}>
              <option value={top.id}>{top.name} (general)</option>
              {categories.filter((k) => k.depth > 0 && k.path.startsWith(`${top.name} › `)).map((k) => <option key={k.id} value={k.id}>{k.path}</option>)}
            </optgroup>
          ))}
        </select>
        <span className="hint">
          {chosen ? `Prompts for ${filled} of ${channels.length} channels are filled in from ${chosen.path}. ` : "No prompts will be used. "}
          {chosen?.summary ? `${chosen.summary}. ` : ""}
          {chosen ? (chosen.mapped ? `Marketplace categories: ${chosen.mapped}. ` : "No marketplace categories set for it yet, so the AI suggests them. ") : ""}
          <a href={`/prompts${chosen ? `?cat=${chosen.id}` : ""}`}>Add or edit categories</a>
        </span>
      </label>
      {/* The text sent with this product. Hidden until you want to change it for this product only. */}
      <input type="hidden" name="prompt_category_text" value={catText} />
      {channels.map((c) => (
        <span key={c.key} style={{ display: "none" }}>
          <input type="hidden" name={`prompt_${c.key}_id`} value="" />
          <input type="hidden" name={`prompt_${c.key}_text`} value={text[c.key] ?? ""} />
        </span>
      ))}
      <button type="button" className="linklike" style={{ alignSelf: "flex-start", padding: 0 }} onClick={() => setOpen(!open)}>
        {open ? "Hide the prompts" : "See or change the prompts for this product only"}
      </button>
      {open && (
        <div className="stack prompt-peek">
          <label>
            All channels
            <textarea rows={3} value={catText} onChange={(e) => setCatText(e.target.value)} />
          </label>
          <div className="tabs">
            {channels.map((c) => (
              <button key={c.key} type="button" className={tab === c.key ? "active" : ""} onClick={() => setTab(c.key)}>{c.label}{text[c.key]?.trim() ? " ✓" : ""}</button>
            ))}
          </div>
          {channels.map((c) => (
            <label key={c.key} style={{ display: tab === c.key ? "flex" : "none" }}>
              {c.label}
              <textarea rows={4} value={text[c.key] ?? ""} onChange={(e) => setText({ ...text, [c.key]: e.target.value })} />
            </label>
          ))}
          <span className="hint">Changes here are for this product only. The saved category stays as it is.</span>
        </div>
      )}
    </div>
  );
}
