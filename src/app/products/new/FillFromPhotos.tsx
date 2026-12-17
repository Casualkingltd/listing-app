"use client";
import { useState } from "react";
import type { Item } from "@/components/PhotoDrop";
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
 * Add product → step 1: one button that reads every photo and screenshot above (the reference-only
 * ones too) and fills the form's boxes from them. Boxes it fills turn green; the seller edits anything.
 */
export function FillFromPhotos({ items }: { items: Item[] }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const run = async () => {
    const form = document.querySelector("form.add-product") as HTMLFormElement | null;
    if (!form) return;
    const pics = items.filter((i) => i.kind !== "made" || i.name.startsWith("gs_main_"));
    const url = (form.querySelector('input[name="source_url"]') as HTMLInputElement | null)?.value.trim() ?? "";
    if (!pics.length && !url) return setMsg({ ok: false, text: "Add the product photos and screenshots above first." });
    const fd = new FormData();
    const files: File[] = [];
    const rooms: string[] = [];
    for (const i of pics.slice(0, 10)) {
      if (i.kind === "file") { fd.append("img", i.file); files.push(i.file); }
      else {
        const name = i.kind === "made" ? i.name : decodeURIComponent(i.url.split("/").pop() ?? "");
        fd.append("img", name);
        rooms.push(name);
      }
    }
    fd.set("url", url);
    setBusy(true);
    setMsg(null);
    try {
      const r = await readFormAction(fd);
      if (!r.ok) return setMsg({ ok: false, text: r.error });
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
      if (varies) window.dispatchEvent(new CustomEvent("lf:read-variations", { detail: { files, rooms } }));
      const missing = [...new Set(d.not_found)].filter(Boolean);
      setMsg({
        ok: true,
        text: `Filled ${filled.length ? [...new Set(filled)].join(", ") : "nothing"} from the pictures (green boxes; change anything).${varies ? " Reading the variations into the table below now." : ""}${missing.length ? ` Not shown in the pictures, so left for you: ${missing.join(", ")}.` : ""}${d.supplier_name && !r.supplierId ? ` The supplier "${d.supplier_name}" is not in your Suppliers yet.` : ""}${d.notes ? ` ${d.notes}` : ""}`,
      });
    } catch (e) {
      if (isStaleAppError(e) && reloadForUpdate()) return;
      setMsg({ ok: false, text: "Could not reach ListFlow. Try again." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="row">
        <button type="button" onClick={run} disabled={busy}>{busy ? "Reading the pictures..." : "✦ Read the pictures and fill the form"}</button>
        <span className="hint">Upload the product photos and screenshots of the label, care label, size chart and supplier page (tick Reference only on screenshots). The AI fills price, cost, material, size, weight, origin, features, care, supplier and variations from them once; you check and edit.</span>
      </div>
      {msg && <p className={msg.ok ? "ok" : "warn"} style={{ margin: 0 }}>{msg.text}</p>}
    </div>
  );
}
