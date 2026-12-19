"use client";
import { useEffect, useState } from "react";
import { boxesSku, cleanBoxes, fitBoxes, SKU_MAX } from "@/lib/skuParts";
import { wasFormSent } from "@/components/FormMemory";

const KEY = "form:addproduct:sku";
const BOXES = [
  { label: "1. Supplier code", ph: "e.g. AY" },
  { label: "2. Supplier SKU", ph: "e.g. 4521" },
  { label: "3. Colour (short)", ph: "e.g. Black or BLK" },
  { label: "4. Size", ph: "e.g. M or 5-6" },
  { label: "5. Design (print on demand)", ph: "e.g. Skull" },
];

/**
 * Add product → step 1: the parent SKU in five boxes. Apply sends it to the form (and to the variation table,
 * where each row gets its own colour and size in boxes 3 and 4).
 */
export function SkuBoxes({ code }: { code: string }) {
  const [vals, setVals] = useState<string[]>([code, "", "", "", ""]);
  // Box 1 follows the supplier picked below until it is typed in.
  const [codeTyped, setCodeTyped] = useState(false);
  const [applied, setApplied] = useState<{ sku: string; boxes: string[] } | null>(null);
  useEffect(() => {
    if (!codeTyped) setVals((v) => [code, ...v.slice(1)]);
  }, [code, codeTyped]);
  useEffect(() => {
    try {
      if (!wasFormSent("addproduct")) {
        const s = JSON.parse(localStorage.getItem(KEY) || "null");
        if (s?.sku) setApplied(s);
      }
    } catch {}
  }, []);

  const boxes = cleanBoxes(vals);
  const raw = boxesSku(boxes);
  const sku = fitBoxes(boxes);
  const changed = applied && applied.sku !== sku;

  const apply = () => {
    if (!sku) return;
    const a = { sku, boxes };
    setApplied(a);
    try {
      localStorage.setItem(KEY, JSON.stringify(a));
    } catch {}
    window.dispatchEvent(new CustomEvent("lf:apply-sku", { detail: { boxes } }));
  };
  const clear = () => {
    setApplied(null);
    try {
      localStorage.removeItem(KEY);
    } catch {}
    window.dispatchEvent(new CustomEvent("lf:apply-sku", { detail: { boxes: null } }));
  };

  return (
    <fieldset className="box sku-boxes">
      <legend>Parent SKU</legend>
      {applied && <input type="hidden" name="sku" value={applied.sku} />}
      <div className="sku-box-row">
        {BOXES.map((b, i) => (
          <label key={i}>
            {b.label}
            <input
              name={`sku_box_${i + 1}`}
              value={vals[i]}
              placeholder={b.ph}
              onChange={(e) => {
                if (i === 0) setCodeTyped(true);
                const v = e.target.value;
                setVals((x) => x.map((y, k) => (k === i ? v : y)));
              }}
            />
          </label>
        ))}
      </div>
      <div className="row">
        <span>SKU: <strong className="mono">{sku || "-"}</strong></span>
        <button type="button" className="secondary" onClick={apply} disabled={!sku}>{applied && !changed ? "Applied" : "Apply"}</button>
        {applied && <button type="button" className="linklike" onClick={clear}>Let the AI pick the SKU instead</button>}
      </div>
      <span className="hint">
        Empty boxes are left out. The colour and size are put in short form (Black → BLK, Small → S).
        {raw.length > SKU_MAX && <> It is over {SKU_MAX} characters (Evri&apos;s limit), so the design is shortened first, then the supplier SKU.</>}
        {" "}With variations, each row gets its own colour and size in boxes 3 and 4.
        {changed ? <strong> Changed since you applied {applied.sku}: press Apply again.</strong> : applied ? <> Applied: {applied.sku}.</> : <> Not applied yet: until you press Apply the AI picks the SKU.</>}
      </span>
    </fieldset>
  );
}
