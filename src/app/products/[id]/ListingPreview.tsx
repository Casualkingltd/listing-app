"use client";
import { useEffect, useState } from "react";

// How each channel's listing will look to a buyer, side by side, before anything is listed.
type NV = { name: string; value: string };
const strip = (html: string) => html.replace(/<\/(p|li|h\d)>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\n{2,}/g, "\n").trim();

export function ListingPreview({
  channels,
  listings,
  images,
  price,
  sku,
  accountsFor,
  accountPrices = {},
}: {
  channels: { key: string; label: string }[];
  listings: Record<string, { data: Record<string, unknown>; status: string }>;
  images: Record<string, string | null>;
  price: number | null;
  sku: string;
  accountsFor: Record<string, string[]>;
  /** For each channel, the ticked accounts and the price each one lists at (from Price and profit on each account). */
  accountPrices?: Record<string, { id: number; name: string; price: number | null }[]>;
}) {
  // Prices as they are being typed in Price and profit on each account (by account id).
  const [live, setLive] = useState<Record<number, number | null>>({});
  useEffect(() => {
    const on = (e: Event) => setLive((e as CustomEvent<Record<number, number | null>>).detail);
    window.addEventListener("lf:account-prices", on);
    return () => window.removeEventListener("lf:account-prices", on);
  }, []);
  const shown = channels.filter((c) => listings[c.key]);
  if (!shown.length) return <p className="muted">No listings yet. They appear here once the AI has written them.</p>;
  return (
    <div className="preview-grid">
      {shown.map((c) => {
        const d = listings[c.key].data;
        const title = String(d.title ?? "");
        const bullets = (d.bullet_points as string[] | undefined) ?? [];
        const specs = ((d.item_specifics ?? d.attributes) as NV[] | undefined) ?? [];
        const desc = strip(String(d.description_html ?? d.description ?? ""));
        const tags = (d.tags as string[] | undefined) ?? [];
        const ok = listings[c.key].status === "approved";
        return (
          <div key={c.key} className="preview-card">
            <div className="spread">
              <strong>{c.label}</strong>
              <span className={`badge ${ok ? "approved" : ""}`}>{ok ? "Approved" : "Not approved yet"}</span>
            </div>
            {accountsFor[c.key]?.length ? <div className="hint">Goes to: {accountsFor[c.key].join(", ")}</div> : <div className="hint">No account ticked for this channel</div>}
            <div className="preview-body">
              {images[c.key] ? <img src={images[c.key]!} alt="" /> : <div className="preview-noimg">No photo</div>}
              <div>
                <div className="preview-title">{title || <span className="muted">No title</span>}</div>
                {accountPrices[c.key]?.length ? (
                  <div className="preview-price">
                    {accountPrices[c.key].map((a) => {
                      const v = a.id in live ? live[a.id] : a.price;
                      const changed = a.id in live && live[a.id] !== a.price;
                      return (
                        <div key={a.id}>
                          {v != null ? `£${v.toFixed(2)}` : "No price"} <span className="muted" style={{ fontSize: 13, fontWeight: 400 }}>on {a.name}</span>
                          {changed && <span className="follows-tag" title="Typed in Price and profit on each account, not saved yet">not saved</span>}
                        </div>
                      );
                    })}
                    <span className="muted" style={{ fontSize: 13, fontWeight: 400 }}>SKU {sku}</span>
                  </div>
                ) : (
                  <div className="preview-price">{price != null ? `£${price.toFixed(2)}` : "No price"} <span className="muted">· SKU {sku}</span></div>
                )}
                {d.condition ? <div className="hint">Condition: {String(d.condition)}</div> : null}
              </div>
            </div>
            {bullets.length > 0 && <ul className="preview-bullets">{bullets.slice(0, 5).map((b, i) => <li key={i}>{b}</li>)}</ul>}
            {desc && <p className="preview-desc">{desc.length > 320 ? desc.slice(0, 320) + "…" : desc}</p>}
            {specs.length > 0 && <div className="hint">{specs.slice(0, 6).map((s) => `${s.name}: ${s.value}`).join(" · ")}{specs.length > 6 ? ` · +${specs.length - 6} more` : ""}</div>}
            {tags.length > 0 && <div className="hint">Tags: {tags.join(", ")}</div>}
            <a className="button secondary" href={`#edit-${c.key}`} style={{ alignSelf: "flex-start" }}>{ok ? "Change" : "Change or approve"}</a>
          </div>
        );
      })}
    </div>
  );
}
