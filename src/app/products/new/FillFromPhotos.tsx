"use client";
import type { FormRead } from "@/lib/formReader";
import { SUPPLIER_BRAND_LABEL } from "@/lib/supplierBrand";

/** Sets a form box the way typing would, so React-controlled boxes (size, weight, supplier) update too. */
export function setField(form: HTMLFormElement, name: string, value: string): boolean {
  const el = form.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(`[name="${name}"]`);
  if (!el) return false;
  if (el instanceof HTMLSelectElement) {
    const opt = [...el.options].find((o) => o.value === value || o.text.toLowerCase() === value.toLowerCase());
    if (!opt) return false;
    value = opt.value;
  }
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  el.classList.add("ai-filled");
  return true;
}

const LABELS: Record<string, string> = { b_cost: "cost", b_price: "price", stock_qty: "quantity", b_condition: "condition", b_material: "material", b_size_l: "size", b_weight: "weight", b_target: "who it is for", b_origin: "country of origin", b_features: "key features", b_care: "care", supplier_id: "supplier", source_url: "link", notes: "notes for the AI" };

/**
 * Add product → box 2's "Read everything with AI": fills the form's boxes from the one AI read. Boxes it fills turn
 * green; the seller edits anything. Key features are added to what is already typed. Gives back what it filled.
 */
export function applyFormRead(form: HTMLFormElement, d: FormRead, supplierId: number | null): { filled: string[]; text: string } {
  const filled: string[] = [];
  const put = (name: string, v: string | number | null | undefined) => {
    if (v == null || String(v).trim() === "") return;
    if (setField(form, name, String(v)) && LABELS[name]) filled.push(LABELS[name]);
  };
  const url = (form.querySelector('input[name="source_url"]') as HTMLInputElement | null)?.value.trim() ?? "";
  put("b_cost", d.cost_gbp != null ? d.cost_gbp.toFixed(2) : null);
  put("b_price", d.price_gbp != null ? d.price_gbp.toFixed(2) : null);
  put("stock_qty", d.quantity);
  put("b_condition", d.condition);
  put("b_material", d.material);
  if (d.size && (d.size.l || d.size.w || d.size.h)) {
    put("b_size_unit", d.size.unit);
    put("b_size_l", d.size.l); put("b_size_w", d.size.w); put("b_size_h", d.size.h);
  }
  if (d.weight?.value) { put("b_weight_unit", d.weight.unit); put("b_weight", d.weight.value); }
  put("b_target", d.target);
  put("b_origin", d.origin);
  // The AI's list already merges what was typed (and drops lines from another product), each fact once: it replaces the box.
  if (d.features.length) {
    const seen = new Set<string>();
    const list = d.features.filter((x) => { const k = x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); if (!k || seen.has(k)) return false; seen.add(k); return true; });
    put("b_features", list.join("\n"));
  }
  put("b_care", d.care);
  if (supplierId) put("supplier_id", String(supplierId));
  if (!url) put("source_url", d.source_url);
  // Parent SKU: the supplier's SKU for this product replaces whatever was there (it may be from the last product).
  // None shown: the box is emptied so an old SKU is never used; the SKU is then made in short form from the product's words.
  if (d.supplier_sku) put("supplier_sku", d.supplier_sku);
  else {
    const box = form.querySelector<HTMLInputElement>('input[name="supplier_sku"]');
    if (box?.value.trim()) { setField(form, "supplier_sku", ""); box.classList.remove("ai-filled"); }
  }
  // What has no box of its own goes into the notes, so the listing AI uses it (reference-only screenshots are not listing photos).
  const extra = [
    d.product_name && `Product: ${d.product_name}`,
    d.brand && `Brand: ${d.brand}`,
    d.supplier_brand && `${SUPPLIER_BRAND_LABEL}: ${d.supplier_brand}`,
    d.pack_contents && `In the pack: ${d.pack_contents}`,
    d.colours.length && `Colours: ${d.colours.join(", ")}`,
    d.sizes.length && `Sizes: ${d.sizes.join(", ")}`,
    d.size_chart && `Size chart:\n${d.size_chart}`,
    d.other_details && d.other_details,
    d.supplier_name && !supplierId && `Supplier on the page: ${d.supplier_name}`,
  ].filter(Boolean).join("\n");
  if (extra) {
    const cur = (form.querySelector('textarea[name="notes"]') as HTMLTextAreaElement | null)?.value.replace(/\n?--- From the photos ---[\s\S]*$/, "").trim() ?? "";
    put("notes", `${cur ? cur + "\n" : ""}--- From the photos ---\n${extra}`);
  }
  const missing = [...new Set(d.not_found)].filter(Boolean);
  return {
    filled: [...new Set(filled)],
    text: `${d.supplier_brand ? ` The supplier's brand "${d.supplier_brand}" is kept out of the listing. To use it, change its line in the notes to "Brand: ${d.supplier_brand}".` : ""}${d.supplier_sku ? ` Supplier SKU ${d.supplier_sku} is in the Parent SKU box above the variation table.` : ""}${missing.length ? ` Not shown, so left for you: ${missing.join(", ")}.` : ""}${d.supplier_name && !supplierId ? ` The supplier "${d.supplier_name}" is not in your Suppliers yet.` : ""}${d.notes ? ` ${d.notes}` : ""}`,
  };
}

/** Add product → step 1: keep the product photos as they are (no picture edits, no Gemini). */
export function KeepOriginal({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="check">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <strong>Keep my original photos as they are</strong>
        <span className="hint">For pictures you made yourself, e.g. in the Gemini app: no sharpening, resizing, white background, colour grid or banner, and no Gemini key used. They go to every channel exactly as uploaded. The AI only looks at them when you press Read everything with AI in box 2, to pick the category and fill the form.</span>
      </span>
    </label>
  );
}
