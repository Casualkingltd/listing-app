"use client";
import type { RoomGroup } from "@/components/PhotoDrop";
import { useEffect, useMemo, useState, useTransition } from "react";
import { VARIATION_TYPES, toGrams } from "@/lib/basics";
import { boxMainSku, boxVariantSkus, shortSku, sizeKey, stepWeights, variantSkus } from "@/lib/skuParts";
import { applyPriceFormula } from "@/app/products/[id]/SkuTable";
import { readVariationsAction } from "@/app/variation-actions";
import { wasFormSent } from "@/components/FormMemory";
import { fillFormFromScreenshots } from "./FillFromPhotos";

type Row = { key: string; options: Record<string, string>; supplier_sku: string; sku: string; cost: string; price: string; qty: string; touched: boolean; priceSet?: boolean; costSet?: boolean; image?: string; /** Shipping weight in grams (postage and shipping compliance only, never in the listing). */ weight?: string; weightSet?: boolean };
const colourOf = (o: Record<string, string>) => Object.entries(o).find(([k]) => /colou?r/i.test(k))?.[1] ?? "";

const NAMES: Record<string, string[]> = { size: ["Size"], colour: ["Colour"], size_colour: ["Colour", "Size"], pack: ["Pack size"], style: ["Style"], material: ["Material"] };
const split = (s: string) => s.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
const clean = (s: string) => s.trim().replace(/[^A-Za-z0-9-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");

/** Variations are finished here, before anything else: typed in, or read by the AI from the link or a screenshot. */
export function VariationBuilder({ code, supplierId, sellPrice, costPrice = "", defaultQty = "10", room = [], weight, skuBox }: { /** The Parent SKU box, shown just above the table. */ skuBox?: React.ReactNode; code: string; supplierId: string; sellPrice: string; costPrice?: string; defaultQty?: string; room?: (RoomGroup & { supplier_id?: number | null })[]; /** The product's weight (Product basics / Shipping & compliance): each variation starts with it. */ weight?: { value: string; unit: string } }) {
  const weightG = weight?.value ? String(toGrams(weight.value, weight.unit) ?? "") : "";
  const [type, setType] = useState("");
  const [vals, setVals] = useState<Record<string, string>>({});
  const [otherName, setOtherName] = useState("");
  const [names, setNames] = useState<string[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  // Picture for each colour (file names), found by the AI in the screenshots.
  const [colourImgs, setColourImgs] = useState<Record<string, string>>({});
  const imgFor = (o: Record<string, string>, map = colourImgs) => {
    const c = colourOf(o).toLowerCase();
    return c ? Object.entries(map).find(([k]) => k.toLowerCase() === c)?.[1] : undefined;
  };
  const [base, setBase] = useState("");
  // The five SKU boxes in step 1, once applied: each row's SKU is made from them.
  const [boxes, setBoxes] = useState<string[] | null>(null);
  const [shots, setShots] = useState<File[]>([]);
  // Screenshots picked from Photo room: the supplier's folders come first.
  const [roomPicks, setRoomPicks] = useState<string[]>([]);
  const [roomOpen, setRoomOpen] = useState(false);
  const folders = [...room].sort((a, b) => Number(String(b.supplier_id ?? "") === supplierId) - Number(String(a.supplier_id ?? "") === supplierId));
  const [folderId, setFolderId] = useState<number | null>(null);
  const folder = folders.find((g) => g.id === folderId) ?? folders[0];
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  // What "Read with AI" does with the screenshots: fill the form, read the variations, or both (remembered).
  const [fillForm, setFillForm] = useState(true);
  const [readVars, setReadVars] = useState(true);
  const [filling, setFilling] = useState(false);
  const [fillMsg, setFillMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    try {
      const o = JSON.parse(localStorage.getItem("lf:read-opts") || "null");
      if (o) { setFillForm(o.fill !== false); setReadVars(o.vars !== false); }
    } catch {}
  }, []);
  const saveOpts = (fill: boolean, vars: boolean) => {
    setFillForm(fill);
    setReadVars(vars);
    try { localStorage.setItem("lf:read-opts", JSON.stringify({ fill, vars })); } catch {}
  };
  const readAll = async () => {
    if (!fillForm && !readVars) return setFillMsg({ ok: false, text: "Tick Fill the form, Read the variations, or both." });
    const url = (document.querySelector("form.add-product input[name=source_url]") as HTMLInputElement | null)?.value.trim();
    if (!shots.length && !roomPicks.length && !url) return setFillMsg({ ok: false, text: "Upload screenshots or pick them from Photo room first (or paste the supplier link above)." });
    setFillMsg(null);
    setMsg(null);
    if (readVars) readWithAi();
    if (fillForm) {
      setFilling(true);
      setFillMsg(await fillFormFromScreenshots(shots, roomPicks, readVars));
      setFilling(false);
    }
  };
  const [bulkPrice, setBulkPrice] = useState("");
  const [bulkQty, setBulkQty] = useState("");
  const [bulkWeight, setBulkWeight] = useState("");
  const [stepPct, setStepPct] = useState("");
  // Keep the table when leaving the page and coming back (cleared once the product is created).
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    try {
      if (!wasFormSent("addproduct")) {
        const s = JSON.parse(localStorage.getItem("form:addproduct:variations") || "null");
        if (s) {
          setType(s.type ?? "");
          setVals(s.vals ?? {});
          setOtherName(s.otherName ?? "");
          setNames(s.names ?? []);
          setRows(s.rows ?? []);
          setBase(s.base ?? "");
          setColourImgs(s.colourImgs ?? {});
          setBoxes(s.boxes ?? null);
        }
      }
    } catch {}
    setLoaded(true);
  }, []);
  useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem("form:addproduct:variations", JSON.stringify({ type, vals, otherName, names, rows, base, colourImgs, boxes }));
    } catch {}
  }, [loaded, type, vals, otherName, names, rows, base, colourImgs, boxes]);
  // Prices follow the selling price above until changed on a row.
  useEffect(() => {
    setRows((rs) => rs.map((r) => (r.priceSet ? r : { ...r, price: sellPrice })));
  }, [sellPrice]);
  // Costs follow the cost price above in the same way (the supplier's own price per variation, when read, is kept).
  useEffect(() => {
    setRows((rs) => rs.map((r) => (r.costSet ? r : { ...r, cost: costPrice })));
  }, [costPrice]);
  // Weights follow the product's weight in the same way, until changed on a row (a bigger size or a set weighs more).
  useEffect(() => {
    if (!loaded) return;
    setRows((rs) => rs.map((r) => (r.weightSet ? r : { ...r, weight: weightG })));
  }, [weightG, loaded]);

  const baseMain = base ? (code && !base.toUpperCase().startsWith(code.toUpperCase() + "-") ? `${code}-${clean(base)}` : clean(base)) : "";
  const main = boxes ? boxMainSku(boxes, names) : baseMain;
  // Variation SKU = main SKU + short colour code + size (AY-FLC-JOG-GRY-S): short, no word twice, every one different.
  // The supplier's SKU stays in its own column; it is not added to your SKU, so words are not repeated.
  // Rows whose SKU was changed by hand are kept as typed.
  // With the five SKU boxes applied, each row is boxes 1-2, its own colour and size, then box 5 (the design).
  const withSkus = <T extends { options: Record<string, string>; sku: string; touched: boolean }>(rs: T[], ns: string[], m: string, bx: string[] | null = boxes): T[] => {
    if (!m && !bx) return rs.map((r) => (r.touched ? r : { ...r, sku: "" }));
    const free = rs.filter((r) => !r.touched);
    const taken = rs.filter((r) => r.touched).map((r) => r.sku);
    const skus = bx ? boxVariantSkus(bx, free.map((r) => r.options), ns, taken) : variantSkus(m, free.map((r) => r.options), ns, taken);
    let k = 0;
    return rs.map((r) => (r.touched ? r : { ...r, sku: skus[k++] }));
  };

  function rebuild(nextMain: string) {
    setRows((rs) => withSkus(rs, names, nextMain, null));
  }

  // The Colours / Sizes boxes show what is in the table.
  const fieldFor = (n: string) => (/colou?r/i.test(n) ? "Colour" : /size/i.test(n) ? "Size" : n);
  function fillFields(ns: string[], list: { options: Record<string, string> }[]) {
    const next: Record<string, string> = { ...vals };
    for (const n of ns) {
      const seen = new Map<string, string>();
      for (const r of list) {
        const v = (r.options[n] ?? "").trim();
        if (v && !seen.has(v.toLowerCase())) seen.set(v.toLowerCase(), v);
      }
      if (seen.size) next[fieldFor(n)] = [...seen.values()].join(", ");
    }
    setVals(next);
  }

  function makeTable() {
    const ns = type === "other" ? [otherName.trim() || "Option"] : NAMES[type] ?? [];
    const lists = ns.map((n) => split(vals[n] ?? ""));
    if (!ns.length || lists.some((l) => !l.length)) return setMsg({ ok: false, text: "Type the values first, e.g. S, M, L." });
    let combos: Record<string, string>[] = [{}];
    ns.forEach((n, i) => (combos = combos.flatMap((c) => lists[i].map((v) => ({ ...c, [n]: v })))));
    if (combos.length > 100) return setMsg({ ok: false, text: "That makes more than 100 variations. Use fewer values." });
    setNames(ns);
    setRows(withSkus(combos.map((o, k) => ({ key: `m${k}-${Date.now()}`, options: o, supplier_sku: "", sku: "", cost: costPrice, price: sellPrice, qty: defaultQty, weight: weightG, touched: false, image: imgFor(o) })), ns, main));
    setMsg({ ok: true, text: `${combos.length} variation(s). Check the SKUs, prices and quantities below.` });
  }

  // Step 1's Parent SKU boxes: Apply makes every row's SKU from them (null: back to the AI's main SKU).
  useEffect(() => {
    const h = (e: Event) => {
      const bx = (e as CustomEvent<{ boxes: string[] | null }>).detail.boxes;
      setBoxes(bx);
      setRows((rs) => withSkus(rs.map((r) => ({ ...r, touched: false })), names, bx ? boxMainSku(bx, names) : baseMain, bx));
    };
    window.addEventListener("lf:apply-sku", h);
    return () => window.removeEventListener("lf:apply-sku", h);
  });

  function readWithAi(extra?: { files: File[]; rooms: string[] }) {
    const form = document.querySelector("form") as HTMLFormElement | null;
    const fd = new FormData();
    const url = (form?.querySelector("input[name=source_url]") as HTMLInputElement | null)?.value ?? "";
    fd.set("url", url);
    fd.set("supplier_id", supplierId);
    const page = (form?.querySelector("input[name=page_file]") as HTMLInputElement | null)?.files?.[0];
    if (page) fd.set("page_file", page);
    const files = extra ? [...shots, ...extra.files] : shots;
    const rooms = extra ? [...roomPicks, ...extra.rooms] : roomPicks;
    files.slice(0, 8).forEach((s) => fd.append("var_images", s));
    rooms.slice(0, Math.max(0, 8 - files.length)).forEach((n) => fd.append("room_files", n));
    if (!url && !page && !files.length && !rooms.length) return setMsg({ ok: false, text: "Paste the supplier link above or upload a screenshot of the page first." });
    setMsg(null);
    start(async () => {
      const r = await readVariationsAction(fd);
      if (!r.ok) return setMsg({ ok: false, text: r.error });
      const ns = r.read.options.map((o) => o.name);
      const words = clean(r.read.product_words);
      // Suggested main SKU in short form: AY + Fleece-Cuffed-Joggers → AY-FLC-CUF-JOG.
      const m = words ? (r.code ? shortSku(`${r.code}-${words}`) : shortSku(`X-${words}`).slice(2)) : "";
      const b = r.code && m.toUpperCase().startsWith(r.code.toUpperCase() + "-") ? m.slice(r.code.length + 1) : m;
      setBase(b);
      setNames(ns);
      const mm = boxes ? boxMainSku(boxes, ns) : m;
      const lower = ns.map((n) => n.toLowerCase());
      const t = lower.some((n) => /colou?r/.test(n)) ? (lower.some((n) => n.includes("size")) ? "size_colour" : "colour") : lower.some((n) => n.includes("size")) ? "size" : ns.length ? "other" : "";
      setType(t);
      if (t === "other") setOtherName(ns[0]);
      const list = r.read.variants.length
        ? r.read.variants.map((v, k) => {
            const o = Object.fromEntries(v.values.map((x) => [x.name, x.value]));
            return { key: `a${k}`, options: o, supplier_sku: v.supplier_sku ?? "", sku: "", cost: v.price_gbp != null ? v.price_gbp.toFixed(2) : costPrice, costSet: v.price_gbp != null, price: sellPrice, qty: defaultQty, weight: weightG, touched: false, image: imgFor(o, r.colourImages ?? {}) };
          })
        : [];
      setColourImgs(r.colourImages ?? {});
      setRows(withSkus(list, ns, mm));
      fillFields(ns, list);
      const pics = Object.keys(r.colourImages ?? {}).length;
      setMsg({ ok: true, text: `${pics ? `${pics} colour picture(s) found. ` : ""}Found ${list.length} variation(s)${ns.length ? ` (${ns.join(", ")})` : ""}. ${r.read.notes ? r.read.notes + " " : ""}${r.warning ?? ""}Check them below.` });
    });
  }

  // A weight typed on one row goes to every colour of the same size.
  const setWeight = (key: string, v: string) =>
    setRows((rs) => {
      const row = rs.find((r) => r.key === key);
      if (!row) return rs;
      const same = colourOf(row.options) && Object.keys(row.options).length > 1 ? sizeKey(row.options) : null;
      return rs.map((r) => (r.key === key || (same !== null && colourOf(r.options) && sizeKey(r.options) === same) ? { ...r, weight: v, weightSet: v.trim() !== "" } : r));
    });
  const set = (key: string, k: keyof Row, v: string) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, [k]: v, ...(k === "sku" ? { touched: true } : {}), ...(k === "price" ? { priceSet: true } : {}), ...(k === "cost" ? { costSet: v.trim() !== "" } : {}), ...(k === "weight" ? { weightSet: v.trim() !== "" } : {}) } : r)));
  // A cost left empty is saved as the cost price above, never blank.
  // A weight left empty is saved as the product's weight.
  const payload = useMemo(() => JSON.stringify(rows.map(({ options, supplier_sku, sku, cost, price, qty, image, weight: w }) => ({ options, supplier_sku, sku, cost: cost.trim() || costPrice, price, qty: qty.trim() || defaultQty, weight: (w ?? "").trim() || weightG, image: image ?? "" }))), [rows, costPrice, defaultQty, weightG]);
  const dupes = new Set(rows.map((r) => r.sku).filter((s, i, a) => s && a.indexOf(s) !== i));

  return (
    <fieldset className="box">
      <legend>Variation (finish this first)</legend>
      <input type="hidden" name="var_rows" value={rows.length ? payload : ""} />
      <input type="hidden" name="var_base" value={main} />
      <input type="hidden" name="var_type" value={type} />

      <div className="var-ai stack">
        <strong>Let the AI read the screenshots</strong>
        <span className="hint">Upload screenshots of the supplier&apos;s page, label, care label or size chart, or pick them from Photo room. The AI reads them (and the link above) once. Your product photos in step 1 are not read.</span>
        <div className="row" style={{ gap: 16 }}>
          <label className="check">
            <input type="checkbox" checked={fillForm} onChange={(e) => saveOpts(e.target.checked, readVars)} />
            <span><strong>Fill the form</strong><span className="hint">Price, cost, material, size, weight, origin, features, care, supplier and the supplier&apos;s SKU.</span></span>
          </label>
          <label className="check">
            <input type="checkbox" checked={readVars} onChange={(e) => saveOpts(fillForm, e.target.checked)} />
            <span><strong>Read the variations</strong><span className="hint">Colours, sizes, and the supplier&apos;s SKU and price for each, into the table below.</span></span>
          </label>
        </div>
        <div className="row">
          <label className="button secondary" style={{ cursor: "pointer" }}>
            Upload screenshots
            <input type="file" accept="image/*" multiple style={{ display: "none" }} onChange={(e) => { setShots([...shots, ...(e.target.files ? [...e.target.files] : [])]); e.target.value = ""; }} />
          </label>
          {room.length > 0 && (
            <button type="button" className="secondary" onClick={() => setRoomOpen(!roomOpen)}>{roomOpen ? "Close Photo room" : "From Photo room"}</button>
          )}
          {roomPicks.length > 0 && <span className="badge">{roomPicks.length} from Photo room <button type="button" className="linklike" onClick={() => setRoomPicks([])}>×</button></span>}
          {shots.map((s, i) => (
            <span key={i} className="badge">{s.name} <button type="button" className="linklike" onClick={() => setShots(shots.filter((_, k) => k !== i))}>×</button></span>
          ))}
          <button type="button" onClick={readAll} disabled={pending || filling || (!fillForm && !readVars)}>{pending || filling ? "Reading..." : "✦ Read with AI"}</button>
        </div>
        {roomOpen && folder && (
          <div className="var-room stack">
            <select value={folder.id} onChange={(e) => setFolderId(Number(e.target.value))} style={{ maxWidth: 360 }}>
              {folders.map((g) => <option key={g.id} value={g.id}>{g.name} ({g.photos.length})</option>)}
            </select>
            <div className="var-room-grid">
              {folder.photos.map((p) => {
                const on = roomPicks.includes(p.file);
                return (
                  <button type="button" key={p.id} className={`var-room-pic ${on ? "sel" : ""}`} onClick={() => setRoomPicks(on ? roomPicks.filter((x) => x !== p.file) : [...roomPicks, p.file])} title={on ? "Picked" : "Pick this screenshot"}>
                    <img src={`/files/${p.file}`} alt="" loading="lazy" />
                    {on && <span className="var-room-tick">✓</span>}
                  </button>
                );
              })}
            </div>
            <span className="hint">Tick the screenshots that show the colours, sizes, SKUs, prices, label or size chart, then press Read with AI.</span>
          </div>
        )}
      </div>

      <label>
        Or type them: does it come in options?
        <select value={type} onChange={(e) => setType(e.target.value)}>
          {VARIATION_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </label>
      {type === "other" && <label>Option name<input value={otherName} onChange={(e) => setOtherName(e.target.value)} placeholder="e.g. Scent" /></label>}
      {type && (
        <div className="grid2">
          {(type === "other" ? [otherName.trim() || "Option"] : NAMES[type] ?? []).map((n) => (
            <label key={n}>
              {n === "Size" ? "Sizes" : n === "Colour" ? "Colours" : `${n} values`}
              <input value={vals[n] ?? ""} onChange={(e) => setVals({ ...vals, [n]: e.target.value })} placeholder={n === "Size" ? "e.g. 5-6 Years, 7-8 Years or S, M, L" : n === "Colour" ? "e.g. Black, Grey" : "Separate with commas"} />
            </label>
          ))}
        </div>
      )}
      {type && <div><button type="button" className="secondary" onClick={makeTable}>{rows.length ? "Make the table again" : "Make the table"}</button></div>}
      {fillMsg && <p className={fillMsg.ok ? "ok" : "warn"} style={{ margin: 0 }}>{fillMsg.text}</p>}
      {msg && <p className={msg.ok ? "ok" : "warn"} style={{ margin: 0 }}>{msg.text}</p>}
      {skuBox}

      {rows.length > 0 && (
        <>
          <div className="grid2">
            <label>
              Main SKU (the listing)
              <input value={main || base} onChange={(e) => { const v = e.target.value; setBase(v); setBoxes(null); const m = v ? (code && !v.toUpperCase().startsWith(code.toUpperCase() + "-") ? `${code}-${clean(v)}` : clean(v)) : ""; rebuild(m); }} placeholder={code ? `${code}-Hoodie` : "e.g. Hoodie"} />
              <span className="hint">{boxes ? "Made from the Parent SKU above (shop code + supplier SKU); each row adds its own colour and size. Type here to make your own instead." : <>{code ? `Starts with ${code}-, the supplier's shop code.` : "Pick the supplier above to add its shop code."} Each SKU below follows it unless you change it.</>}</span>
            </label>
            <div className="row" style={{ alignItems: "flex-end" }}>
              <label style={{ flex: 1 }}>All prices<input value={bulkPrice} onChange={(e) => setBulkPrice(e.target.value)} placeholder="19.99 or +10%" /></label>
              <button type="button" className="secondary" onClick={() => setRows((rs) => rs.map((r) => ({ ...r, price: applyPriceFormula(r.price, bulkPrice) ?? r.price, priceSet: true })))}>Apply</button>
              <label style={{ flex: 1 }}>All quantities<input value={bulkQty} onChange={(e) => setBulkQty(e.target.value)} placeholder={`e.g. ${defaultQty}`} /></label>
              <button type="button" className="secondary" onClick={() => /^\d+$/.test(bulkQty) && setRows((rs) => rs.map((r) => ({ ...r, qty: bulkQty })))}>Apply</button>
              <label style={{ flex: 1 }}>All weights (g)<input value={bulkWeight} onChange={(e) => setBulkWeight(e.target.value)} inputMode="decimal" placeholder={weightG ? `e.g. ${weightG}` : "e.g. 350"} /></label>
              <button type="button" className="secondary" onClick={() => /^\d+(\.\d+)?$/.test(bulkWeight) && setRows((rs) => rs.map((r) => ({ ...r, weight: bulkWeight, weightSet: true })))}>Apply</button>
            </div>
          </div>
          <div className="row" style={{ alignItems: "flex-end" }}>
            <label style={{ maxWidth: 260 }}>
              Each bigger size weighs more by (%)
              <input value={stepPct} onChange={(e) => setStepPct(e.target.value)} inputMode="decimal" placeholder="e.g. 10" />
            </label>
            <button
              type="button"
              className="secondary"
              onClick={() => {
                const pct = Number(stepPct.replace("%", ""));
                const base = Number((rows[0]?.weight ?? "").trim() || weightG);
                if (!Number.isFinite(pct) || !stepPct.trim()) return setMsg({ ok: false, text: "Type the percentage, e.g. 10." });
                if (!(base > 0)) return setMsg({ ok: false, text: "Type the weight of the first size first." });
                const w = stepWeights(rows.map((r) => r.options), base, pct);
                setRows((rs) => rs.map((r, i) => ({ ...r, weight: w[i], weightSet: true })));
                setMsg({ ok: true, text: `Weights set: the first size ${base} g, each bigger size ${pct}% more, the same for every colour.` });
              }}
            >
              Apply
            </button>
            <span className="hint">Starts from the first size&apos;s weight. S 200 g with 10% gives M 220 g, L 242 g.</span>
          </div>
          <div className="table-scroll">
            <table className="sku-table">
              <thead><tr><th>Image</th>{names.map((n) => <th key={n}>{n}</th>)}<th>Supplier SKU</th><th>Your SKU</th><th>Cost (£)</th><th>Price (£)</th><th>Quantity</th><th title="Shipping weight with packaging, for postage and shipping compliance. It is not written into the listing.">Weight (g)</th><th></th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key}>
                    <td className="var-img">
                      {r.image ? (
                        <span className="var-img-box">
                          <img src={`/files/${r.image}`} alt="" />
                          <button type="button" className="linklike" title="Remove this picture" onClick={() => setRows((rs) => rs.map((x) => (x.key === r.key ? { ...x, image: undefined } : x)))}>×</button>
                        </span>
                      ) : <span className="muted">-</span>}
                    </td>
                    {names.map((n) => <td key={n}><input value={r.options[n] ?? ""} onChange={(e) => setRows((rs) => withSkus(rs.map((x) => (x.key === r.key ? { ...x, options: { ...x.options, [n]: e.target.value } } : x)), names, main))} style={{ width: 100 }} /></td>)}
                    <td><input value={r.supplier_sku} onChange={(e) => set(r.key, "supplier_sku", e.target.value)} style={{ width: 130 }} /></td>
                    <td><input value={r.sku} onChange={(e) => set(r.key, "sku", e.target.value)} className={dupes.has(r.sku) ? "bad" : ""} style={{ minWidth: 260 }} /></td>
                    <td><input value={r.cost} onChange={(e) => set(r.key, "cost", e.target.value)} inputMode="decimal" style={{ width: 70 }} placeholder={costPrice || "cost"} /></td>
                    <td><input value={r.price} onChange={(e) => set(r.key, "price", e.target.value)} inputMode="decimal" style={{ width: 80 }} /></td>
                    <td><input value={r.qty} onChange={(e) => set(r.key, "qty", e.target.value)} inputMode="numeric" style={{ width: 70 }} /></td>
                    <td><input value={r.weight ?? ""} onChange={(e) => setWeight(r.key, e.target.value)} inputMode="decimal" style={{ width: 70 }} placeholder={weightG || "g"} className={(r.weight ?? "").trim() && !(Number(r.weight) > 0) ? "bad" : ""} /></td>
                    <td><button type="button" className="linklike" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>Delete</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {dupes.size > 0 && <p className="warn" style={{ margin: 0 }}>Some SKUs are the same. Every SKU must be different.</p>}
          <span className="hint">Weight (g) is each variation&apos;s shipping weight with packaging: it starts as the product&apos;s weight. Type it once for a size and every colour of that size gets the same weight. It is used for postage labels and the channels&apos; shipping fields only, never written into the listing. You can still change all of this on the next page before anything is listed.</span>
        </>
      )}
    </fieldset>
  );
}
