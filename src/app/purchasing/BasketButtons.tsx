import Link from "next/link";
import { basketFor, type PO, type POLine } from "@/lib/purchasing";

/** "Fill basket" for suppliers that sell on their own website. Opens in the seller's browser, already signed in. */
export function BasketButtons({ po }: { po: PO & { lines: POLine[] } }) {
  const b = basketFor(po);
  if (!b.href) return <Link className="button secondary" href={`/suppliers/${po.supplier_id}`}>Add website link</Link>;
  return (
    <>
      {b.csv && <a className="button secondary" href={`/purchasing/${po.id}/basket`}>Download basket list (CSV)</a>}
      <a className="button" href={b.href} target="_blank" rel="noreferrer">
        {b.mode === "shopify" || (b.mode === "custom" && !b.csv) ? "Fill basket on their website" : b.mode === "quick" ? "Open quick order page" : "Open website"}
      </a>
      {b.missing.length > 0 && b.mode !== "list" && (
        <span className="hint error">No supplier code for {b.missing.join(", ")}: add these by hand.</span>
      )}
    </>
  );
}
