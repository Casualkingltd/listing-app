"use client";
import { useEffect, useMemo, useState } from "react";
import { saveSkuTableAction } from "@/app/product-actions";
import { SubmitButton } from "@/components/SubmitButton";
import { SaveChanges } from "@/components/SaveChanges";
import { SKU_MAX, sizeKey, stepWeights, variantSku } from "@/lib/skuParts";
import { useRef } from "react";

// One table for SKU, EAN, photo, stock and price: the numbers here go to every channel
// (each account's own price markup is added on top when it is listed).

export type SkuTableRow = { id: number; sku: string; ean: string; image: string; qty: string; price: string; options: Record<string, string>; /** Shipping weight in grams (postage only, never in the listing). */ weight?: string; /** Variations only. */ supplier_sku?: string; cost?: string; row?: string };


/** "19.99" sets the price, "+10%" or "-5%" changes it by a percentage, "+2" or "-1.50" adds or takes off pounds, "x1.2" multiplies. */
export function applyPriceFormula(current: string, formula: string): string | null {
  const f = formula.replace(/[£\s]/g, "");
  const cur = Number(current);
  let m: RegExpMatchArray | null;
  let out: number;
  if ((m = f.match(/^([+-])(\d+(?:\.\d+)?)%$/))) {
    if (!Number.isFinite(cur) || current === "") return null;
    out = cur * (1 + (m[1] === "-" ? -1 : 1) * Number(m[2]) / 100);
  } else if ((m = f.match(/^([+-])(\d+(?:\.\d+)?)$/))) {
    if (!Number.isFinite(cur) || current === "") return null;
    out = cur + (m[1] === "-" ? -1 : 1) * Number(m[2]);
  } else if ((m = f.match(/^[x*](\d+(?:\.\d+)?)$/i))) {
    if (!Number.isFinite(cur) || current === "") return null;
    out = cur * Number(m[1]);
  } else if (/^\d+(\.\d+)?$/.test(f)) out = Number(f);
  else return null;
  return Math.max(0, Math.round(out * 100) / 100).toFixed(2);
}

export function SkuTable({
  productId,
  approved,
  hasVariants,
  main,
  rows: initial,
  optionNames,
  images,
  aiSku,
  eanDefault,
  mainCost = "",
  accountPrices = [],
}: {
  productId: number;
  approved: boolean;
  hasVariants: boolean;
  main: { id: number; sku: string; ean: string };
  rows: SkuTableRow[];
  optionNames: string[];
  images: string[];
  aiSku: string | null;
  eanDefault: string;
  /** The main product's cost, shown in empty variation cost boxes. */
  mainCost?: string;
  /** What each SKU sells for on each ticked account (the price picked in Price and profit, a target margin, or the markup). */
  accountPrices?: { label: string; channel: string; rows: Record<number, { price: number | null; how: "target" | "picked" | "markup" }> }[];
}) {
  const [mainSku, setMainSku] = useState(main.sku);
  const [mainEan, setMainEan] = useState(main.ean);
  const [rows, setRows] = useState(initial);
  const [deleted, setDeleted] = useState<number[]>([]);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [dialog, setDialog] = useState<null | "price" | "qty" | "sku" | "ean" | "weight">(null);
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  const [ends99, setEnds99] = useState(false);
  const approveRef = useRef<HTMLInputElement>(null);
  // Rows whose photo is being picked. The photo picked here is also the one on purchase orders.
  const [photoFor, setPhotoFor] = useState<number[] | null>(null);

  const shown = rows.filter((r) => !deleted.includes(r.id));
  const allSel = shown.length > 0 && shown.every((r) => sel.has(r.id));
  const targets = () => (sel.size ? shown.filter((r) => sel.has(r.id)) : shown);
  const set = (id: number, k: keyof SkuTableRow, v: string) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, [k]: v } : r)));
  const hasColour = (o: Record<string, string>) => Object.keys(o).some((k) => /colou?r/i.test(k));
  // A weight typed on one row goes to every colour of the same size.
  const setWeight = (id: number, v: string) =>
    setRows((rs) => {
      const row = rs.find((r) => r.id === id);
      if (!row) return rs;
      const same = hasColour(row.options) && Object.keys(row.options).length > 1 ? sizeKey(row.options) : null;
      return rs.map((r) => (r.id === id || (same !== null && hasColour(r.options) && sizeKey(r.options) === same) ? { ...r, weight: v } : r));
    });

  function renameMain(next: string) {
    const prev = mainSku;
    setMainSku(next);
    if (hasVariants)
      setRows((rs) => rs.map((r) => (r.sku === variantSku(prev, r.options, optionNames) ? { ...r, sku: variantSku(next, r.options, optionNames) } : r.sku.startsWith(prev + "-") ? { ...r, sku: next + r.sku.slice(prev.length) } : r)));
    else setRows((rs) => rs.map((r) => ({ ...r, sku: next })));
  }

  function skuFor(base: string, r: SkuTableRow) {
    if (!hasVariants) return base;
    return variantSku(base, r.options, optionNames);
  }

  function apply() {
    const t = new Set(targets().map((r) => r.id));
    const v = value.trim();
    if (dialog === "price") {
      if (!/^([+-]\d+(\.\d+)?%?|[x*]\d+(\.\d+)?|\d+(\.\d+)?)$/i.test(v.replace(/[£\s]/g, ""))) return setNote("Type a price like 19.99, or a change like +10%, -5%, +2 or x1.2.");
      let bad = 0;
      const next = rows.map((r) => {
        if (!t.has(r.id)) return r;
        let p = applyPriceFormula(r.price, v);
        if (p == null) {
          bad++;
          return r;
        }
        if (ends99) p = (Math.max(1, Math.round(Number(p))) - 0.01).toFixed(2);
        return { ...r, price: p };
      });
      setRows(next);
      setNote(bad ? `${bad} row(s) had no price to change.` : "");
    } else if (dialog === "qty") {
      if (!/^\d+$/.test(v)) return setNote("Type a whole number, e.g. 5.");
      setRows((rs) => rs.map((r) => (t.has(r.id) ? { ...r, qty: v } : r)));
      setNote("");
    } else if (dialog === "sku") {
      if (!v) return setNote("Type the start of the SKU, e.g. SW-Hoodie-BLK.");
      if (hasVariants && t.size === shown.length) setMainSku(v);
      setRows((rs) => rs.map((r) => (t.has(r.id) ? { ...r, sku: skuFor(v, r) } : r)));
      if (!hasVariants) setMainSku(v);
      setNote("");
    } else if (dialog === "weight") {
      // "250" sets the weight; "+10%" keeps the first size and makes each bigger size 10% heavier than the one before.
      const step = v.replace(/\s/g, "").match(/^\+(\d+(?:\.\d+)?)%$/);
      if (step) {
        const list = shown.filter((r) => t.has(r.id));
        const base = Number(list[0]?.weight);
        if (!(base > 0)) return setNote("Type the first size's weight first, then +10%.");
        const w = stepWeights(list.map((r) => r.options), base, Number(step[1]));
        const byId = new Map(list.map((r, i) => [r.id, w[i]]));
        setRows((rs) => rs.map((r) => (byId.has(r.id) ? { ...r, weight: byId.get(r.id)! } : r)));
      } else if (/^\d+(\.\d+)?$/.test(v)) setRows((rs) => rs.map((r) => (t.has(r.id) ? { ...r, weight: v } : r)));
      else return setNote("Type a weight in grams like 250, or +10% to make each bigger size 10% heavier.");
      setNote("");
    } else if (dialog === "ean") {
      setRows((rs) => rs.map((r) => (t.has(r.id) ? { ...r, ean: v } : r)));
      setNote("");
    }
    setDialog(null);
    setValue("");
  }

  const colourKey = (o: Record<string, string>) => Object.entries(o).find(([n]) => /colou?r/i.test(n))?.[1] ?? null;
  /** Clicking one row's photo: the ticked rows if that row is ticked, else every row of the same colour, else just that row. */
  function openPhotos(r?: SkuTableRow) {
    let ids: number[];
    if (!r || (sel.size && sel.has(r.id))) ids = targets().map((x) => x.id);
    else {
      const c = colourKey(r.options);
      ids = c ? shown.filter((x) => colourKey(x.options) === c).map((x) => x.id) : [r.id];
    }
    setDialog(null);
    setNote("");
    setPhotoFor(ids);
  }
  function pickPhoto(name: string) {
    if (!photoFor) return;
    const t = new Set(photoFor);
    setRows((rs) => rs.map((r) => (t.has(r.id) ? { ...r, image: name } : r)));
    setPhotoFor(null);
  }
  const photoRows = photoFor ? shown.filter((r) => photoFor.includes(r.id)) : [];
  const photoColours = [...new Set(photoRows.map((r) => colourKey(r.options)).filter(Boolean))];

  function useAi() {
    if (!aiSku) return;
    setMainSku(aiSku);
    setRows((rs) => rs.map((r) => ({ ...r, sku: skuFor(aiSku, r) })));
  }

  function deleteSelected() {
    if (!hasVariants) return setNote("A product without variations cannot be deleted here. Use Delete product at the bottom of the page.");
    const ids = targets().map((r) => r.id);
    if (!sel.size) return setNote("Tick the variations to delete first.");
    if (ids.length === shown.length) return setNote("Keep at least one variation.");
    setDeleted((d) => [...d, ...ids]);
    setSel(new Set());
    setNote(`${ids.length} variation(s) will be deleted when you save.`);
  }

  const payload = useMemo(() => {
    const out = shown.map((r) => ({ id: r.id, sku: r.sku, ean: r.ean, image: r.image, qty: r.qty, price: r.price, ...(hasVariants ? { weight: r.weight ?? "", supplier_sku: r.supplier_sku ?? "", cost: r.cost ?? "", row: r.row ?? "" } : {}) }));
    if (hasVariants) out.unshift({ id: main.id, sku: mainSku, ean: mainEan, image: "", qty: "", price: "" });
    return JSON.stringify(out);
  }, [shown, hasVariants, main.id, mainSku, mainEan]);

  // What the table held when the page opened: the Save button lights up once anything differs.
  const [saved] = useState(payload);
  const dirty = payload !== saved || deleted.length > 0;
  // Tell Price and profit on each account the (lowest) price as it is typed, so it follows before saving.
  useEffect(() => {
    const prices = shown.map((r) => Number(r.price)).filter((n) => Number.isFinite(n) && n > 0);
    window.dispatchEvent(new CustomEvent("lf:base-price", { detail: { price: prices.length ? Math.min(...prices) : null, dirty } }));
  }, [shown, dirty]);

  const label = { price: "Enter price", qty: "Enter quantity", sku: "Enter SKU", ean: "Enter EAN", weight: "Enter weight (g)" } as const;

  return (
    <form action={saveSkuTableAction} className="stack">
      <input type="hidden" name="id" value={productId} />
      <input type="hidden" name="rows" value={payload} />
      <input type="hidden" name="delete" value={JSON.stringify(deleted)} />
      <input type="hidden" name="approve" defaultValue="" ref={approveRef} />

      {hasVariants && (
        <div className="grid2">
          <label>
            Main SKU (the listing)
            <input value={mainSku} onChange={(e) => renameMain(e.target.value)} className={mainSku.length > SKU_MAX ? "bad" : ""} />
            {mainSku.length > SKU_MAX && <span className="warn" style={{ margin: 0 }}>{mainSku.length} characters: Evri allows {SKU_MAX}.</span>}
            {aiSku && aiSku !== mainSku && <span className="hint">AI suggests <strong>{aiSku}</strong> <button type="button" className="linklike" onClick={useAi}>Use it</button></span>}
          </label>
          <label>
            EAN for the listing
            <input value={mainEan} onChange={(e) => setMainEan(e.target.value)} list="ean-options" placeholder={eanDefault} />
          </label>
        </div>
      )}
      {!hasVariants && aiSku && aiSku !== shown[0]?.sku && (
        <p className="hint" style={{ margin: 0 }}>AI suggests <strong>{aiSku}</strong> <button type="button" className="linklike" onClick={useAi}>Use it</button></p>
      )}

      <div className="row sku-bulk">
        <button type="button" className="secondary" onClick={() => { setPhotoFor(null); setDialog("price"); setValue(""); setNote(""); }}>Enter price</button>
        <button type="button" className="secondary" onClick={() => { setPhotoFor(null); setDialog("qty"); setValue(""); setNote(""); }}>Enter quantity</button>
        <button type="button" className="secondary" onClick={() => { setPhotoFor(null); setDialog("sku"); setValue(mainSku); setNote(""); }}>Enter SKU</button>
        <button type="button" className="secondary" onClick={() => { setPhotoFor(null); setDialog("ean"); setValue(eanDefault); setNote(""); }}>Enter EAN</button>
        {hasVariants && <button type="button" className="secondary" onClick={() => { setPhotoFor(null); setDialog("weight"); setValue(""); setNote(""); }}>Enter weight</button>}
        <button type="button" className="secondary" onClick={() => openPhotos()}>Choose photo</button>
        {hasVariants && <button type="button" className="danger-outline" onClick={deleteSelected}>Delete</button>}
        <span className="hint">{sel.size ? `${sel.size} ticked` : "Nothing ticked: buttons change every row"}</span>
      </div>

      {dialog && (
        <div className="sku-dialog">
          <strong>{label[dialog]}</strong> <span className="hint">for {sel.size ? `${sel.size} ticked row(s)` : `all ${shown.length} row(s)`}</span>
          <div className="row">
            <input autoFocus value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), apply())} list={dialog === "ean" ? "ean-options" : undefined}
              placeholder={dialog === "price" ? "19.99  or  +10%  or  -5%  or  +2" : dialog === "qty" ? "e.g. 5" : dialog === "sku" ? "e.g. SW-Hoodie-BLK" : dialog === "weight" ? "250  or  +10%" : ""} style={{ maxWidth: 320 }} />
            <button type="button" onClick={apply}>Apply</button>
            <button type="button" className="secondary" onClick={() => setDialog(null)}>Cancel</button>
          </div>
          {dialog === "price" && (
            <>
              <label className="row" style={{ flexDirection: "row", fontWeight: 400 }}>
                <input type="checkbox" checked={ends99} onChange={(e) => setEnds99(e.target.checked)} style={{ width: "auto" }} /> Round to end in .99
              </label>
              <span className="hint">A number sets the price. +10% or -5% changes it by a percentage, +2 or -1.50 adds or takes off pounds, and x1.2 multiplies.</span>
            </>
          )}
          {dialog === "weight" && <span className="hint">A number sets the weight in grams. +10% keeps the first size&apos;s weight and makes each bigger size 10% heavier than the one before, the same for every colour.</span>}
          {dialog === "sku" && hasVariants && <span className="hint">Each row gets this, then its {optionNames.join(" and ").toLowerCase()}, e.g. {skuFor(value || mainSku, shown[0] ?? initial[0])}.</span>}
        </div>
      )}
      {photoFor && (
        <div className="sku-dialog">
          <div>
            <strong>Choose the photo</strong>{" "}
            <span className="hint">
              for {photoRows.length === 1 ? photoRows[0].sku : `${photoRows.length} rows`}
              {photoColours.length === 1 && photoRows.length > 1 ? ` (every ${photoColours[0]} row)` : ""}. This photo shows here and goes to the supplier on purchase orders. For a colour with variation photos it becomes that colour\u2019s main photo when you save, so every SKU of that colour gets it.
            </span>
          </div>
          {images.length ? (
            <div className="sku-photo-grid">
              {images.map((name) => {
                const now = photoRows.length > 0 && photoRows.every((r) => (r.image || images[0]) === name);
                return (
                  <button type="button" key={name} className={`sku-photo-choice${now ? " now" : ""}`} onClick={() => pickPhoto(name)} title={now ? "The photo now" : "Use this photo"}>
                    <img src={`/files/${name}`} alt="" />
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="hint" style={{ margin: 0 }}>This product has no photos yet. Add them in the Photos section.</p>
          )}
          <div className="row">
            <button type="button" className="secondary" onClick={() => setPhotoFor(null)}>Cancel</button>
            <span className="hint">Press Save below to keep it.</span>
          </div>
        </div>
      )}
      {note && <p className="warn" style={{ margin: 0 }}>{note}</p>}

      <datalist id="ean-options"><option value="Does not apply" /></datalist>
      <div className="table-scroll">
        <table className="sku-table">
          <thead>
            <tr>
              <th style={{ width: 32 }}><input type="checkbox" checked={allSel} onChange={() => setSel(allSel ? new Set() : new Set(shown.map((r) => r.id)))} /></th>
              {hasVariants && <th>Actions</th>}
              <th>Photo</th>
              <th>SKU</th>
              <th>EAN</th>
              {optionNames.map((n) => <th key={n}>{n}</th>)}
              <th>Quantity</th>
              <th title="Your base price. An account with a price picked in Price and profit, or a target margin, uses that instead (next columns).">Price (£)</th>
              {accountPrices.map((a) => <th key={a.label} className="acc-price" title={`What each SKU sells for on ${a.label}`}>{a.label} (£)</th>)}
              {hasVariants && <th title="Shipping weight with packaging, for postage and shipping compliance. It is not written into the listing.">Weight (g)</th>}
              {hasVariants && <th title="The supplier's code for this variation, shown on purchase orders">Supplier code</th>}
              {hasVariants && <th title="What you pay the supplier. Empty: the main product's cost">Cost (£)</th>}
              {hasVariants && <th title="Where it is kept in the stockroom, for the pick list">Row</th>}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id} className={sel.has(r.id) ? "selected" : ""}>
                <td><input type="checkbox" checked={sel.has(r.id)} onChange={() => setSel((s) => { const n = new Set(s); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); return n; })} /></td>
                {hasVariants && <td><button type="button" className="linklike" onClick={() => { if (shown.length > 1) setDeleted((d) => [...d, r.id]); else setNote("Keep at least one variation."); }}>Delete</button></td>}
                <td>
                  <button type="button" className="sku-photo sku-photo-btn" onClick={() => openPhotos(r)} title="Click to choose the photo for this SKU (also used on purchase orders)">
                    {(r.image || images[0]) ? <img src={`/files/${r.image || images[0]}`} alt="" /> : <div className="preview-noimg">No photo</div>}
                    <span className="sku-photo-change">Change</span>
                  </button>
                </td>
                <td>
                  <input value={r.sku} onChange={(e) => (hasVariants ? set(r.id, "sku", e.target.value) : renameMain(e.target.value))} className={r.sku.length > SKU_MAX ? "bad" : ""} style={{ minWidth: 200 }} />
                  {r.sku.length > SKU_MAX && <div className="hint" style={{ color: "#b42318" }}>{r.sku.length} characters: Evri allows {SKU_MAX}</div>}
                </td>
                <td><input value={r.ean} onChange={(e) => set(r.id, "ean", e.target.value)} list="ean-options" placeholder={eanDefault} style={{ minWidth: 150 }} /></td>
                {optionNames.map((n) => <td key={n}>{r.options[n] ?? ""}</td>)}
                <td><input value={r.qty} onChange={(e) => set(r.id, "qty", e.target.value)} inputMode="numeric" style={{ width: 70 }} /></td>
                <td><input value={r.price} onChange={(e) => set(r.id, "price", e.target.value)} inputMode="decimal" style={{ width: 90 }} /></td>
                {accountPrices.map((a) => {
                  const x = a.rows[r.id];
                  return (
                    <td key={a.label} className="acc-price">
                      {x?.price != null ? <strong>{x.price.toFixed(2)}</strong> : <span className="muted">-</span>}
                      <div className="hint">{x?.how === "picked" ? "picked" : x?.how === "target" ? "target margin" : "price + markup"}</div>
                    </td>
                  );
                })}
                {hasVariants && <td><input value={r.weight ?? ""} onChange={(e) => setWeight(r.id, e.target.value)} inputMode="decimal" style={{ width: 70 }} placeholder="g" /></td>}
                {hasVariants && <td><input value={r.supplier_sku ?? ""} onChange={(e) => set(r.id, "supplier_sku", e.target.value)} style={{ width: 110 }} /></td>}
                {hasVariants && <td><input value={r.cost ?? ""} onChange={(e) => set(r.id, "cost", e.target.value)} inputMode="decimal" style={{ width: 70 }} placeholder={mainCost} /></td>}
                {hasVariants && <td><input value={r.row ?? ""} onChange={(e) => set(r.id, "row", e.target.value)} style={{ width: 80 }} placeholder="e.g. Row 4" /></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="hint" style={{ margin: 0 }}>
        Click a photo to choose the one for that SKU: it is the photo the supplier sees on purchase orders. Quantity here is used on every channel. Each account column shows the price that SKU goes to that account at: the price you picked in Price and profit (AI price, cheaper or dearer end), a target margin, or your base Price plus the account&apos;s markup.{hasVariants && " Weight (g) is each variation\u2019s shipping weight with packaging (type it once for a size and every colour of that size gets it), used for postage labels and the channels\u2019 shipping fields only, never written into the listing."} Amazon listings use your GTIN exemption brand, so they need no EAN. Other channels get &quot;{eanDefault}&quot; when the EAN is empty.
      </p>
      <div className="row">
        {!approved && <span onClickCapture={() => approveRef.current && (approveRef.current.value = "1")}><SubmitButton pending="Saving...">Save and approve SKUs</SubmitButton></span>}
        <SaveChanges dirty={dirty} onClickCapture={() => approveRef.current && (approveRef.current.value = "")} />
        {dirty && <span className="hint">Changes not saved yet. Prices on each account below follow them once saved.</span>}
      </div>
    </form>
  );
}
