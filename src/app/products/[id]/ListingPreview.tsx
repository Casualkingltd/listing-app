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
}: {
  channels: { key: string; label: string }[];
  listings: Record<string, { data: Record<string, unknown>; status: string }>;
  images: Record<string, string | null>;
  price: number | null;
  sku: string;
  accountsFor: Record<string, string[]>;
}) {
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
                <div className="preview-price">{price != null ? `£${price.toFixed(2)}` : "No price"} <span className="muted">· SKU {sku}</span></div>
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
