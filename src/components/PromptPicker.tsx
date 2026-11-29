"use client";
import { useState } from "react";

export type PickerPrompt = { id: number; name: string; body: string; summary: string };
export type PickerChannel = { key: string; label: string; prompts: PickerPrompt[]; selected: number | null; text: string };

/** The master category prompt plus one prompt per channel, each picked from saved prompts and editable for this product. */
export function PromptPicker({ categories, category, categoryText, channels }: { categories: PickerPrompt[]; category: number | null; categoryText: string; channels: PickerChannel[] }) {
  const [cat, setCat] = useState<string>(category ? String(category) : "");
  const [catText, setCatText] = useState(categoryText);
  const [tab, setTab] = useState(channels[0]?.key ?? "");
  const [sel, setSel] = useState<Record<string, string>>(() => Object.fromEntries(channels.map((c) => [c.key, c.selected ? String(c.selected) : ""])));
  const [text, setText] = useState<Record<string, string>>(() => Object.fromEntries(channels.map((c) => [c.key, c.text])));
  const catPrompt = categories.find((p) => String(p.id) === cat);
  return (
    <div className="stack">
      <div className="grid2">
        <label>
          Category prompt (applies to every channel)
          <select
            name="prompt_category_id"
            value={cat}
            onChange={(e) => {
              setCat(e.target.value);
              setCatText(categories.find((p) => String(p.id) === e.target.value)?.body ?? "");
            }}
          >
            <option value="">None</option>
            {categories.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <span className="hint">{catPrompt?.summary || " "} <a href="/prompts?tab=category">Add or edit categories</a></span>
        </label>
        <label>
          Category instructions for this product
          <textarea name="prompt_category_text" rows={3} value={catText} onChange={(e) => setCatText(e.target.value)} />
        </label>
      </div>
      <div className="tabs">
        {channels.map((c) => (
          <button key={c.key} type="button" className={tab === c.key ? "active" : ""} onClick={() => setTab(c.key)}>{c.label}</button>
        ))}
      </div>
      {channels.map((c) => {
        const chosen = c.prompts.find((p) => String(p.id) === sel[c.key]);
        return (
          <div key={c.key} className="stack" style={{ display: tab === c.key ? "flex" : "none" }}>
            <label>
              Saved {c.label} prompt
              <select
                name={`prompt_${c.key}_id`}
                value={sel[c.key]}
                onChange={(e) => {
                  setSel({ ...sel, [c.key]: e.target.value });
                  setText({ ...text, [c.key]: c.prompts.find((p) => String(p.id) === e.target.value)?.body ?? "" });
                }}
              >
                <option value="">None</option>
                {c.prompts.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <span className="hint">{chosen?.summary || " "} <a href={`/prompts?tab=${c.key}`}>Manage {c.label} prompts</a></span>
            </label>
            <label>
              {c.label} instructions for this product
              <textarea name={`prompt_${c.key}_text`} rows={4} value={text[c.key]} onChange={(e) => setText({ ...text, [c.key]: e.target.value })} />
              <span className="hint">Changes here are for this product only. The saved prompt stays as it is.</span>
            </label>
          </div>
        );
      })}
    </div>
  );
}
