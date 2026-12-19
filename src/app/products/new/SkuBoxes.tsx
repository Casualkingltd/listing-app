"use client";
import { useEffect, useRef, useState } from "react";
import { cleanBoxes, fitBoxes } from "@/lib/skuParts";

/**
 * Add product → step 2, above the variation table: the supplier's SKU, read from the screenshots (or typed).
 * The parent SKU is shop code + supplier SKU (AY-4521) and every change shows in the table at once:
 * each variation adds its colour and size (AY-4521-BLK-S). Empty: the AI picks the SKU.
 */
export function SkuBoxes({ code }: { code: string }) {
  const [sup, setSup] = useState("");
  const boxes = cleanBoxes([code, sup]);
  const sku = boxes[1] ? fitBoxes(boxes) : "";
  // Sent to the table whenever it changes (not on first load, so a table restored from last time keeps its SKUs).
  const sent = useRef("");
  useEffect(() => {
    if (sku === sent.current) return;
    sent.current = sku;
    window.dispatchEvent(new CustomEvent("lf:apply-sku", { detail: { boxes: sku ? boxes : null } }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sku]);

  return (
    <div className="stack" style={{ gap: 4 }}>
      {sku && <input type="hidden" name="sku" value={sku} />}
      <div className="row" style={{ alignItems: "flex-end" }}>
        <label style={{ flex: "0 1 280px" }}>
          Parent SKU: supplier SKU
          <input name="supplier_sku" value={sup} onChange={(e) => setSup(e.target.value)} placeholder="e.g. 4521" />
        </label>
        <span style={{ paddingBottom: 10 }}>Parent SKU: <strong className="mono">{sku || "picked by the AI"}</strong></span>
        {sup && <button type="button" className="linklike" onClick={() => setSup("")} style={{ paddingBottom: 10 }}>Clear</button>}
      </div>
      <span className="hint">
        Filled from the screenshots by Read with AI (Fill the form ticked). Change it here and the SKUs in the table below change with it.
        {code ? ` Starts with ${code}-, the supplier's shop code.` : " Pick the supplier in step 1 to put its shop code in front."} Each variation adds its colour and size, e.g. {sku || "AY-4521"}-BLK-S.
      </span>
    </div>
  );
}
