"use client";
import { readFormAction } from "@/app/fill-actions";
import { isStaleAppError, reloadForUpdate } from "@/components/staleApp";

/** Sets a form box the way typing would, so React-controlled boxes (size, weight, supplier) update too. */
function setField(form: HTMLFormElement, name: string, value: string): boolean {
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

const LABELS: Record<string, string> = { b_cost: "cost", b_price: "price", stock_qty: "quantity", b_condition: "condition", b_material: "material", b_size_l: "size", b_weight: "weight", b_target: "target customer", b_origin: "country of origin", b_features: "key features", b_care: "care", supplier_id: "supplier", source_url: "link", notes: "notes for the AI" };

/**
 * Add product → step 2's "Let the AI read them": reads the uploaded screenshots and Photo room picks (never the
 * product photos in step 1) and the link, and fills the form's boxes. Boxes it fills turn green; the seller edits anything.
 * `vars`: the variation table is read too (by the caller), so the message does not ask for it.
 */
export async function fillFormFromScreenshots(files: File[], rooms: string[], vars: boolean): Promise<{ ok: boolean; text: string }> {
  const form = document.querySelector("form.add-product") as HTMLFormElement | null;
  if (!form) return { ok: false, text: "The form is not on this page." };
  const url = (form.querySelector('input[name="source_url"]') as HTMLInputElement | null)?.value.trim() ?? "";
  if (!files.length && !rooms.length && !url) return { ok: false, text: "Upload screenshots or pick them from Photo room first." };
  const fd = new FormData();
  for (const f of files.slice(0, 10)) fd.append("img", f);
  for (const n of rooms.slice(0, Math.max(0, 10 - files.length))) fd.append("img", n);
  fd.set("url", url);
  try {
    const r = await readFormAction(fd);
    if (!r.ok) return { ok: false, text: r.error };
    const d = r.read;
    const filled: string[] = [];
    const put = (name: string, v: string | number | null | undefined) => {
      if (v == null || String(v).trim() === "") return;
      if (setField(form, name, String(v)) && LABELS[name]) filled.push(LABELS[name]);
    };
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
    put("b_features", d.features.length ? d.features.join("\n") : null);
    put("b_care", d.care);
    if (r.supplierId) put("supplier_id", String(r.supplierId));
    if (!url) put("source_url", d.source_url);
    // Parent SKU boxes: the supplier's SKU, and the colour and size when there is only one, if still empty.
    const empty = (n: string) => !(form.querySelector(`input[name="${n}"]`) as HTMLInputElement | null)?.value.trim();
    if (d.supplier_sku && empty("sku_box_2")) put("sku_box_2", d.supplier_sku);
    if (d.colours.length === 1 && empty("sku_box_3")) put("sku_box_3", d.colours[0]);
    if (d.sizes.length === 1 && empty("sku_box_4")) put("sku_box_4", d.sizes[0]);
    // What has no box of its own goes into the notes, so the listing AI uses it (reference-only screenshots are not listing photos).
    const extra = [
      d.product_name && `Product: ${d.product_name}`,
      d.brand && `Brand: ${d.brand}`,
      d.pack_contents && `In the pack: ${d.pack_contents}`,
      d.colours.length && `Colours: ${d.colours.join(", ")}`,
      d.sizes.length && `Sizes: ${d.sizes.join(", ")}`,
      d.size_chart && `Size chart:\n${d.size_chart}`,
      d.other_details && d.other_details,
      d.supplier_name && !r.supplierId && `Supplier on the page: ${d.supplier_name}`,
    ].filter(Boolean).join("\n");
    if (extra) {
      const cur = (form.querySelector('textarea[name="notes"]') as HTMLTextAreaElement | null)?.value.replace(/\n?--- From the photos ---[\s\S]*$/, "").trim() ?? "";
      put("notes", `${cur ? cur + "\n" : ""}--- From the photos ---\n${extra}`);
    }
    // Several colours or sizes: the variation table is read from the same pictures.
    const varies = d.colours.length > 1 || d.sizes.length > 1;
    const missing = [...new Set(d.not_found)].filter(Boolean);
    return {
      ok: true,
      text: `Filled ${filled.length ? [...new Set(filled)].join(", ") : "nothing"} from the pictures (green boxes; change anything).${varies && !vars ? " It shows several colours or sizes: tick Read the variations to fill the table." : ""}${d.supplier_sku ? ` Supplier SKU ${d.supplier_sku}: put in the Parent SKU boxes in step 1.` : ""}${missing.length ? ` Not shown in the pictures, so left for you: ${missing.join(", ")}.` : ""}${d.supplier_name && !r.supplierId ? ` The supplier "${d.supplier_name}" is not in your Suppliers yet.` : ""}${d.notes ? ` ${d.notes}` : ""}`,
    };
  } catch (e) {
    if (isStaleAppError(e) && reloadForUpdate()) return { ok: false, text: "ListFlow was updated. Reloading..." };
    return { ok: false, text: "Could not reach ListFlow. Try again." };
  }
}

/** Add product → step 1: keep the product photos as they are (no picture edits, no Gemini). */
export function KeepOriginal({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="check">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <strong>Keep my original photos as they are</strong>
        <span className="hint">For pictures you made yourself, e.g. in the Gemini app: no sharpening, resizing, white background, colour grid or banner, and no Gemini key used. They go to every channel exactly as uploaded. The photos here are never read by the AI: the form and the variations are filled from the screenshots in step 2.</span>
      </span>
    </label>
  );
}
