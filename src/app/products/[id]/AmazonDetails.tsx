import { clearAmazonDetailsAction } from "@/app/connector-actions";
import { SubmitButton } from "@/components/SubmitButton";
import type { AmazonFill } from "@/lib/amazonFill";

// The extra details Amazon's category asked for (fabric type, country of origin...), as they were sent.
// ListFlow fills them from the product's facts, else the AI, and reuses them for every Amazon account.

const label = (k: string) => k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
/** One attribute value as short text: "100% Cotton", "TR", "size m, size system as5". */
function show(v: unknown): string {
  const arr = Array.isArray(v) ? v : [v];
  return arr
    .map((x) => {
      if (!x || typeof x !== "object") return String(x);
      const o = Object.fromEntries(Object.entries(x as Record<string, unknown>).filter(([k]) => k !== "marketplace_id" && k !== "language_tag"));
      if ("value" in o && Object.keys(o).length === 1) return typeof o.value === "object" ? JSON.stringify(o.value) : String(o.value);
      return Object.entries(o).map(([k, y]) => `${k.replace(/_/g, " ")} ${typeof y === "object" ? JSON.stringify(y) : y}`).join(", ");
    })
    .join("; ");
}

export function AmazonDetails({ productId, raw }: { productId: number; raw: string | null | undefined }) {
  let all: Record<string, AmazonFill> = {};
  try {
    all = JSON.parse(raw || "{}");
  } catch {}
  const types = Object.entries(all).filter(([, f]) => Object.keys(f.common ?? {}).length || Object.keys(f.per_sku ?? {}).length);
  if (!types.length) return null;
  return (
    <details>
      <summary>Amazon details filled in for you</summary>
      {types.map(([type, f]) => (
        <div key={type} className="stack">
          <p className="hint">Amazon category {type}. Filled from the product&apos;s basics and listing, the rest by the AI, and used for every Amazon account.</p>
          <table>
            <tbody>
              {Object.entries(f.common ?? {}).map(([k, v]) => (
                <tr key={k}><td>{label(k)}</td><td>{show(v)}</td></tr>
              ))}
              {Object.entries(f.per_sku ?? {}).flatMap(([who, m]) =>
                Object.entries(m).map(([k, v]) => (
                  <tr key={`${who}-${k}`}><td>{label(k)} ({who === "_parent" ? "main listing" : who})</td><td>{show(v)}</td></tr>
                )),
              )}
            </tbody>
          </table>
        </div>
      ))}
      <form action={clearAmazonDetailsAction} className="row">
        <input type="hidden" name="product_id" value={productId} />
        <SubmitButton className="secondary" pending="Clearing...">Work them out again</SubmitButton>
        <span className="hint">Use this after changing the product&apos;s basics (material, country of origin...) or its Amazon category.</span>
      </form>
    </details>
  );
}
