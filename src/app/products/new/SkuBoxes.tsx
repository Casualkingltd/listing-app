"use client";
import { useEffect, useState } from "react";
import { cleanBoxes, fitBoxes } from "@/lib/skuParts";
import { wasFormSent } from "@/components/FormMemory";

const KEY = "form:addproduct:sku";

/**
 * Add product → step 2: the supplier's SKU, read from the screenshots (or typed). Apply makes the parent SKU
 * shop code + supplier SKU (AY-4521); each variation adds its colour and size as before (AY-4521-BLK-S).
 */
export function SkuBoxes({ code }: { code: string }) {
  const [sup, setSup] = useState("");
  const [applied, setApplied] = useState<{ sku: string; boxes: string[] } | null>(null);
  useEffect(() => {
    try {
      if (!wasFormSent("addproduct")) {
        const s = JSON.parse(localStorage.getItem(KEY) || "null");
        if (s?.sku) setApplied(s);
      }
    } catch {}
  }, []);

  const boxes = cleanBoxes([code, sup]);
  const sku = boxes[1] ? fitBoxes(boxes) : "";
  const changed = applied && applied.sku !== sku;

  const send = (a: { sku: string; boxes: string[] } | null) => {
    setApplied(a);
    try {
      if (a) localStorage.setItem(KEY, JSON.stringify(a));
      else localStorage.removeItem(KEY);
    } catch {}
    window.dispatchEvent(new CustomEvent("lf:apply-sku", { detail: { boxes: a?.boxes ?? null } }));
  };

  return (
    <fieldset className="box">
      <legend>Parent SKU</legend>
      {applied && <input type="hidden" name="sku" value={applied.sku} />}
      <div className="row" style={{ alignItems: "flex-end" }}>
        <label style={{ flex: "0 1 280px" }}>
          Supplier SKU
          <input name="supplier_sku" value={sup} onChange={(e) => setSup(e.target.value)} placeholder="e.g. 4521" />
        </label>
        <span style={{ paddingBottom: 10 }}>Parent SKU: <strong className="mono">{sku || "-"}</strong></span>
        <button type="button" className="secondary" onClick={() => sku && send({ sku, boxes })} disabled={!sku}>{applied && !changed ? "Applied" : "Apply"}</button>
        {applied && <button type="button" className="linklike" onClick={() => send(null)} style={{ paddingBottom: 10 }}>Let the AI pick the SKU instead</button>}
      </div>
      <span className="hint">
        Filled from the screenshots when you press Read with AI with Fill the form ticked; change it if needed and press Apply.
        {code ? ` The parent SKU starts with ${code}-, the supplier's shop code.` : " Pick the supplier in step 1 to put its shop code in front."} Each variation adds its colour and size, e.g. {sku || "AY-4521"}-BLK-S.
        {changed ? <strong> Changed since you applied {applied.sku}: press Apply again.</strong> : applied ? <> Applied: {applied.sku}.</> : null}
      </span>
    </fieldset>
  );
}
