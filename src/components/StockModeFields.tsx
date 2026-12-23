"use client";
import { useState } from "react";

/**
 * How a SKU is stocked. "own": you hold it, channels show the exact count. "pickup": bought from the
 * supplier as it sells, channels never show less than the minimum and more when it sells fast.
 * One number box: the count or the minimum. Used on the Stock page and the product page.
 */
export function StockModeFields({ form, pickup, count, min, level, defaultMin, askCount = true }: {
  form?: string;
  pickup: boolean;
  /** In hand now. */
  count: number;
  /** Lowest level when picked up from the supplier. */
  min: number;
  /** Level in use now (above min when selling fast). */
  level: number;
  defaultMin: number;
  /** false for a product with variations: each one has its own count. */
  askCount?: boolean;
}) {
  const [mode, setMode] = useState(pickup ? "pickup" : "own");
  return (
    <div className="stock-mode">
      <input form={form} type="hidden" name="own_was" value={pickup ? "" : count} />
      <select form={form} name="stock_mode" value={mode} onChange={(e) => setMode(e.target.value)} style={{ width: 190 }} aria-label="Stock setting">
        <option value="own">I have stock</option>
        <option value="pickup">Pick up from supplier</option>
      </select>
      {mode === "pickup" ? (
        <label className="row" style={{ flexDirection: "row", flexWrap: "nowrap", whiteSpace: "nowrap", fontWeight: 400, gap: 4 }} key="pickup">
          Minimum <input form={form} name="keep_min" inputMode="numeric" pattern="[0-9]*" required defaultValue={pickup ? min : defaultMin} style={{ width: 60 }} />
          {pickup && level > min && <span className="hint">now {level}, selling fast</span>}
        </label>
      ) : askCount ? (
        <label className="row" style={{ flexDirection: "row", flexWrap: "nowrap", whiteSpace: "nowrap", fontWeight: 400, gap: 4 }} key="own">
          Exact count <input form={form} name="own_count" inputMode="numeric" pattern="-?[0-9]*" required defaultValue={pickup ? "" : count} style={{ width: 60 }} />
        </label>
      ) : (
        <span className="hint">Type each variation&apos;s exact count on the Stock page.</span>
      )}
    </div>
  );
}
