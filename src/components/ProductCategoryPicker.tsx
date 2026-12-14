"use client";
import { useState } from "react";

type Cat = { id: number; path: string; depth: number; parent_id: number | null; mapped: string };

/** The product's category (Men › T-shirts). Separate from the AI prompt. */
export function ProductCategoryPicker({ categories, selected }: { categories: Cat[]; selected: number | null }) {
  const [v, setV] = useState(selected ? String(selected) : "");
  const chosen = categories.find((c) => String(c.id) === v);
  const tops = categories.filter((c) => c.depth === 0);
  const kids = (id: number) => categories.filter((c) => c.parent_id === id);
  return (
    <label>
      Product category
      <select name="product_category_id" value={v} onChange={(e) => setV(e.target.value)}>
        <option value="">None</option>
        {tops.filter((t) => !kids(t.id).length).map((t) => <option key={t.id} value={t.id}>{t.path}</option>)}
        {tops.filter((t) => kids(t.id).length).map((t) => (
          <optgroup key={t.id} label={t.path}>
            <option value={t.id}>{t.path} (general)</option>
            {kids(t.id).map((k) => <option key={k.id} value={k.id}>{k.path}</option>)}
          </optgroup>
        ))}
      </select>
      <span className="hint">
        {!categories.length
          ? "You have no categories yet. "
          : chosen
            ? chosen.mapped
              ? `Marketplace categories: ${chosen.mapped}. `
              : "No marketplace categories set for it yet, so the AI suggests them. "
            : "No category: the AI suggests each marketplace's category. "}
        <a href={`/categories${chosen ? `?cat=${chosen.id}` : ""}`}>Add or edit categories</a>
      </span>
    </label>
  );
}
