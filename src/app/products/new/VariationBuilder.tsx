"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { VARIATION_TYPES, toGrams } from "@/lib/basics";
import { boxMainSku, boxVariantSkus, mainForVariants, shortSku, sizeKey, stepWeights, VARIATIONS_MAX, variantSkus } from "@/lib/skuParts";
import { applyPriceFormula } from "@/lib/priceFormula";
import { wasFormSent } from "@/components/FormMemory";
import { VARIATIONS_READ, type VariationsRead } from "./AiReadAll";
import { freeSkusAction } from "@/app/sku-check-actions";
import { REVIEW_APPLY, type ReviewResult } from "./ReviewBeforeCreate";

type Row = { /** Set for a variation that exists (changing a product): it is updated, not made again. */ id?: number; key: string; options: Record<string, string>; supplier_sku: string; sku: string; cost: string; price: string; qty: string; touched: boolean; priceSet?: boolean; costSet?: boolean; image?: string; /** Shipping weight in grams (postage and shipping compliance only, never in the listing). */ weight?: string; weightSet?: boolean };
const colourOf = (o: Record<string, string>) => Object.entries(o).find(([k]) => /colou?r/i.test(k))?.[1] ?? "";

const NAMES: Record<string, string[]> = { size: ["Size"], colour: ["Colour"], size_colour: ["Colour", "Size"], pack: ["Pack size"], style: ["Style"], material: ["Material"] };
const split = (s: string) => s.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
const clean = (s: string) => s.trim().replace(/[^A-Za-z0-9-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");

/** Variations are finished here, before anything else: typed in, or read by the AI in box 2 from the link and screenshots. */
export function VariationBuilder({ memoryKey = "addproduct", productId, code, sellPrice, costPrice = "", defaultQty = "10", weight, skuBox }: { /** Where the table is kept in this browser between visits: the Add product form's key ("addproduct", or one per product changed). */ memoryKey?: string; /** The product being changed: its own SKUs are kept, not given -2. */ productId?: number; /** The Parent SKU box, shown just above the table. */ skuBox?: React.ReactNode; code: string; sellPrice: string; costPrice?: string; defaultQty?: string; /** The product's weight (Product basics / Shipping & compliance): each variation starts with it. */ weight?: { value: string; unit: string } }) {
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
  const [boxes, setBoxesState] = useState<string[] | null>(null);
  // The newest boxes, also between renders: the AI read sets the Parent SKU and the table in the same moment.
  const boxesRef = useRef<string[] | null>(null);
  const setBoxes = (b: string[] | null) => { boxesRef.current = b; setBoxesState(b); };
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [bulkPrice, setBulkPrice] = useState("");
  const [bulkQty, setBulkQty] = useState("");
  const [bulkWeight, setBulkWeight] = useState("");
  const [stepPct, setStepPct] = useState("");
  // Keep the table when leaving the page and coming back (cleared once the product is created).
  const [loaded, setLoaded] = useState(false);
  // The Parent SKU boxes last applied: when the page opens again they are sent once more, and must not undo a main SKU typed since.
  const applied = useRef("");
  useEffect(() => {
    try {
      if (!wasFormSent(memoryKey)) {
        const s = JSON.parse(localStorage.getItem(`form:${memoryKey}:variations`) || "null");
        if (s) {
          setType(s.type ?? "");
          setVals(s.vals ?? {});
          setOtherName(s.otherName ?? "");
          setNames(s.names ?? []);
          setRows(s.rows ?? []);
          setBase(s.base ?? "");
          setColourImgs(s.colourImgs ?? {});
          setBoxes(s.boxes ?? null);
          applied.current = s.applied ?? "";
        }
      }
    } catch {}
    setLoaded(true);
  }, []);
  useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem(`form:${memoryKey}:variations`, JSON.stringify({ type, vals, otherName, names, rows, base, colourImgs, boxes, applied: applied.current }));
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
  // What every variation SKU starts with, when the main SKU is too long for the rows to start with all of it.
  const fitted = main && !boxes && rows.length ? mainForVariants(main, rows.map((r) => r.options), names) : main;
  // Accept: exactly what is in the box becomes the start of every SKU below (rows typed by hand too), plus colour and size.
  const acceptMain = () => {
    setAccepted(main);
    setBoxes(null);
    setBase(main);
    setRows((rs) => withSkus(rs.map((r) => ({ ...r, touched: false })), names, main, null));
  };
  // SKUs made from the main SKU that could not hold all of it.
  const short = main && !boxes ? rows.filter((r) => !r.touched && r.sku && !r.sku.toUpperCase().startsWith(main.toUpperCase() + "-")).map((r) => r.sku) : [];
  // Typing a main SKU: every variation SKU not typed by hand follows it.
  const setMain = (v: string) => {
    setBase(v);
    setBoxes(null);
    rebuild(v ? (code && !v.toUpperCase().startsWith(code.toUpperCase() + "-") ? `${code}-${clean(v)}` : clean(v)) : "");
  };
  // Variation SKU = main SKU + short colour code + size (AY-FLC-JOG-GRY-S): short, no word twice, every one different.
  // The supplier's SKU stays in its own column; it is not added to your SKU, so words are not repeated.
  // Rows whose SKU was changed by hand are kept as typed.
  // With the five SKU boxes applied, each row is boxes 1-2, its own colour and size, then box 5 (the design).
  const withSkus = <T extends { options: Record<string, string>; sku: string; touched: boolean }>(rs: T[], ns: string[], m: string, bx: string[] | null = boxesRef.current): T[] => {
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
    if (combos.length > VARIATIONS_MAX) return setMsg({ ok: false, text: `That makes more than ${VARIATIONS_MAX} variations. Use fewer values.` });
    setNames(ns);
    setRows(withSkus(combos.map((o, k) => ({ key: `m${k}-${Date.now()}`, options: o, supplier_sku: "", sku: "", cost: costPrice, price: sellPrice, qty: defaultQty, weight: weightG, touched: false, image: imgFor(o) })), ns, main));
    setMsg({ ok: true, text: `${combos.length} variation(s). Check the SKUs, prices and quantities below.` });
  }

  // Step 1's Parent SKU boxes: Apply makes every row's SKU from them (null: back to the AI's main SKU).
  // The listeners are added once and call the newest handlers (kept in refs during render), so an event that
  // arrives in the same moment as other changes (the AI read fills the Parent SKU and the table together)
  // never works from an older table or older option names.
  const onApplySku = (bx: string[] | null) => {
    const k = JSON.stringify(bx);
    if (k === applied.current) return;
    applied.current = k;
    setBoxes(bx);
    setRows((rs) => withSkus(rs.map((r) => ({ ...r, touched: false })), names, bx ? boxMainSku(bx, names) : baseMain, bx));
  };
  // Changes made in the check before creating: a new main SKU rebuilds the SKUs not typed by hand, then each row's edits.
  const onReview = (d: { main: string | null; rows: ReviewResult["rows"] }) => {
    let rs = rows;
    if (d.main != null) {
      setBase(d.main);
      setBoxes(null);
      const m = d.main ? (code && !d.main.toUpperCase().startsWith(code.toUpperCase() + "-") ? `${code}-${clean(d.main)}` : clean(d.main)) : "";
      rs = withSkus(rs, names, m, null);
    }
    rs = rs.map((r, i) => {
      const e = d.rows[i];
      if (!e) return r;
      return { ...r, ...(e.skuChanged ? { sku: e.sku.trim(), touched: true } : {}), ...(e.price !== r.price ? { price: e.price, priceSet: true } : {}), qty: e.qty };
    });
    setRows(rs);
  };
  // Changing a product that exists: its variations, as they are now, kept exactly (SKUs, prices, costs and weights as saved).
  const onLoad = (d: { main: string; rows: { id: number; options: Record<string, string>; supplier_sku: string; sku: string; cost: string; price: string; qty: string; weight: string; image: string }[] }) => {
    const ns = [...new Set(d.rows.flatMap((r) => Object.keys(r.options)))];
    const lower = ns.map((n) => n.toLowerCase());
    const t = lower.some((n) => /colou?r/.test(n)) ? (lower.some((n) => n.includes("size")) ? "size_colour" : "colour") : lower.some((n) => n.includes("size")) ? "size" : ns.length ? "other" : "";
    setType(t);
    if (t === "other") setOtherName(ns[0]);
    setNames(ns);
    setBase(d.main);
    setBoxes(null);
    const list: Row[] = d.rows.map((r) => ({ id: r.id, key: `e${r.id}`, options: r.options, supplier_sku: r.supplier_sku, sku: r.sku, cost: r.cost, costSet: true, price: r.price, priceSet: true, qty: r.qty, weight: r.weight, weightSet: !!r.weight, touched: true, image: r.image || undefined }));
    setRows(list);
    fillFields(ns, list);
    setMsg({ ok: true, text: `${list.length} variation(s) of this product, as saved. Change any box; new rows are added as new variations.` });
  };
  const handlers = useRef({ onApplySku, onReview, onLoad, applyRead: (r: VariationsRead) => applyRead(r) });
  handlers.current = { onApplySku, onReview, onLoad, applyRead: (r: VariationsRead) => applyRead(r) };
  useEffect(() => {
    const a = (e: Event) => handlers.current.onApplySku((e as CustomEvent<{ boxes: string[] | null }>).detail.boxes);
    // Box 2's "Read everything with AI" sends the variations it read here.
    const b = (e: Event) => handlers.current.applyRead((e as CustomEvent<VariationsRead>).detail);
    const c = (e: Event) => handlers.current.onReview((e as CustomEvent<{ main: string | null; rows: ReviewResult["rows"] }>).detail);
    window.addEventListener("lf:apply-sku", a);
    window.addEventListener(VARIATIONS_READ, b);
    window.addEventListener(REVIEW_APPLY, c);
    const d = (e: Event) => handlers.current.onLoad((e as CustomEvent<Parameters<typeof onLoad>[0]>).detail);
    window.addEventListener("lf:load-rows", d);
    return () => {
      window.removeEventListener("lf:load-rows", d);
      window.removeEventListener("lf:apply-sku", a);
      window.removeEventListener(VARIATIONS_READ, b);
      window.removeEventListener(REVIEW_APPLY, c);
    };
  }, []);

  function applyRead(r: VariationsRead) {
    // No options on this product: a table left from an earlier product is cleared.
    if (!r.read.options.length && !r.read.variants.length) {
      setRows([]); setNames([]); setType(""); setVals({}); setColourImgs({}); setBase("");
      return setMsg({ ok: true, text: "The AI found no colours or sizes. If it comes in options, type them below." });
    }
    const ns = r.read.options.map((o) => o.name);
    const words = clean(r.read.product_words);
    // Suggested main SKU in short form: AY + Fleece-Cuffed-Joggers → AY-FLC-CUF-JOG.
    const m0 = words ? (r.code ? shortSku(`${r.code}-${words}`) : shortSku(`X-${words}`).slice(2)) : "";
    // Short enough that every variation SKU starts with it exactly (the main SKU and the rows match).
    const opts = r.read.variants.map((v) => Object.fromEntries(v.values.map((x) => [x.name, x.value])));
    const m = m0 && opts.length ? mainForVariants(m0, opts, ns) : m0;
    const b = r.code && m.toUpperCase().startsWith(r.code.toUpperCase() + "-") ? m.slice(r.code.length + 1) : m;
    setBase(b);
    setNames(ns);
    const bx = boxesRef.current;
    const mm = bx ? boxMainSku(bx, ns) : m;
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
    setMsg({ ok: true, text: `${pics ? `${pics} colour picture(s) found. ` : ""}Read by the AI in box 2: ${list.length} variation(s)${ns.length ? ` (${ns.join(", ")})` : ""}. ${r.read.notes ? r.read.notes + " " : ""}Check them below.` });
  }

  // Every SKU must differ from every SKU made in ListFlow before: a used one gets -2, -3... at once, so the table shows what is saved.
  const [skuNote, setSkuNote] = useState("");
  // The main SKU against every SKU in ListFlow: "free", or the free one it will be saved as.
  const [mainCheck, setMainCheck] = useState<{ sku: string; free: string | null } | null>(null);
  const [accepted, setAccepted] = useState("");
  const skuList = rows.map((r) => r.sku).join("|") + "|" + main;
  useEffect(() => {
    if (!loaded) return;
    const list = [...rows.map((r) => r.sku), main].filter(Boolean);
    if (!list.length) return setSkuNote("");
    const t = setTimeout(async () => {
      try {
        const map = await freeSkusAction(list, productId);
        setMainCheck(main ? { sku: main, free: map[main] ?? null } : null);
        const fixed = rows.filter((r) => map[r.sku]).length;
        if (fixed) setRows((rs) => rs.map((r) => (map[r.sku] ? { ...r, sku: map[r.sku] } : r)));
        const parts = [fixed ? `${fixed} SKU${fixed > 1 ? "s were" : " was"} already used in ListFlow, so ${fixed > 1 ? "they now end" : "it now ends"} in -2, -3...` : "", main && map[main] ? `The main SKU ${main} is already used: it will be saved as ${map[main]}.` : ""].filter(Boolean);
        // Kept after the fix (the next check finds nothing taken), so the seller sees why a SKU ends in -2.
        if (parts.length) setSkuNote(parts.join(" "));
      } catch {
        /* checked again when saved */
      }
    }, 500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skuList, loaded]);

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
  const payload = useMemo(() => JSON.stringify(rows.map(({ id, options, supplier_sku, sku, cost, price, qty, image, weight: w }) => ({ id, options, supplier_sku, sku, cost: cost.trim() || costPrice, price, qty: qty.trim() || defaultQty, weight: (w ?? "").trim() || weightG, image: image ?? "" }))), [rows, costPrice, defaultQty, weightG]);
  const dupes = new Set(rows.map((r) => r.sku).filter((s, i, a) => s && a.indexOf(s) !== i));

  return (
    <fieldset className="box">
      <legend>Variation (finish this first)</legend>
      <input type="hidden" name="var_rows" value={rows.length ? payload : ""} />
      <input type="hidden" name="var_base" value={main} />
      <input type="hidden" name="var_type" value={type} />

      <p className="hint" style={{ margin: 0 }}>Read everything with AI in box 2 fills this table from your screenshots and link. Or type them here.</p>
      <label>
        Does it come in options?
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
      {msg && <p className={msg.ok ? "ok" : "warn"} style={{ margin: 0 }}>{msg.text}</p>}
      {skuBox}

      {rows.length > 0 && (
        <>
          <div className="grid2">
            <label>
              Main SKU (the listing): suggested, accept it or change it
              <input value={main || base} onChange={(e) => setMain(e.target.value)} placeholder={code ? `${code}-Hoodie` : "e.g. Hoodie"} />
              <span className="main-sku-check">
                {main && mainCheck?.sku === main && (mainCheck.free
                  ? <span className="error">Already used in ListFlow. <button type="button" className="linklike" onClick={() => setMain(mainCheck.free!)}>Use {mainCheck.free}</button></span>
                  : <span className="ok">✓ Not used by any other product in ListFlow.</span>)}
                {main && short.length > 0 && (
                  <span className="hint">Your main SKU is used in full in {rows.length - short.length} of {rows.length} SKUs. {short.length === 1 ? "1 SKU" : `${short.length} SKUs`} with the longest colour and size ({short.slice(0, 2).join(", ")}{short.length > 2 ? "..." : ""}) {short.length === 1 ? "is" : "are"} shortened to stay within Evri&apos;s 20 characters. Keep yours as it is, or <button type="button" className="linklike" onClick={() => setMain(fitted)}>use {fitted} so every SKU matches</button>.</span>
                )}
                {main && (accepted === main ? <span className="badge approved">Accepted: every SKU below starts with it</span> : <button type="button" className="secondary small" title="Every SKU below is made again from exactly what is in the box, plus its colour and size" onClick={acceptMain}>Accept this SKU and use it</button>)}
              </span>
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
          {skuNote && <p className="hint" style={{ margin: 0 }}>{skuNote}</p>}
          <span className="hint">Weight (g) is each variation&apos;s shipping weight with packaging: it starts as the product&apos;s weight. Type it once for a size and every colour of that size gets the same weight. It is used for postage labels and the channels&apos; shipping fields only, never written into the listing. You can still change all of this on the next page before anything is listed.</span>
        </>
      )}
    </fieldset>
  );
}
