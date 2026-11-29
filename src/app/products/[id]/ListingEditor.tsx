"use client";
import { useState, useTransition } from "react";
import { saveListing } from "@/app/actions";
import { CHANNELS, LIMITS, sizeOf } from "@/lib/channels";

type Data = Record<string, unknown>;
type NV = { name: string; value: string };

const isNV = (v: unknown): v is NV[] =>
  Array.isArray(v) && v.every((x) => x && typeof x === "object" && "name" in x && "value" in x);

const LABELS: Record<string, string> = {
  title: "Title",
  category_suggestion: "Category (suggested)",
  condition: "Condition",
  item_specifics: "Item specifics (one per line, Name: value)",
  description_html: "Description (HTML)",
  bullet_points: "Bullet points (one per line)",
  description: "Description",
  search_terms: "Search terms",
  product_type_suggestion: "Product type (suggested)",
  attributes: "Attributes (one per line, Name: value)",
  tags: "Tags (one per line)",
  materials: "Materials (one per line)",
};

// Editor keeps everything as text; convert back on save.
function toText(v: unknown): string {
  if (isNV(v)) return v.map((x) => `${x.name}: ${x.value}`).join("\n");
  if (Array.isArray(v)) return v.join("\n");
  return v == null ? "" : String(v);
}
function fromText(original: unknown, text: string): unknown {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  if (isNV(original)) {
    return lines.map((l) => {
      const i = l.indexOf(":");
      return i === -1 ? { name: l, value: "" } : { name: l.slice(0, i).trim(), value: l.slice(i + 1).trim() };
    });
  }
  if (Array.isArray(original)) return lines;
  return text;
}

function ChannelForm({ productId, channel, data, status }: { productId: number; channel: string; data: Data; status: string }) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(data).map(([k, v]) => [k, toText(v)])),
  );
  const [saved, setSaved] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const limits = LIMITS[channel] || {};

  const problems = Object.entries(limits)
    .filter(([k, [max, unit]]) => sizeOf(values[k] || "", unit) > max)
    .map(([k]) => LABELS[k] || k);

  function save(next: "draft" | "approved") {
    const out = Object.fromEntries(Object.entries(values).map(([k, t]) => [k, fromText(data[k], t)]));
    start(async () => {
      await saveListing(productId, channel, out, next);
      setSaved(next === "approved" ? "Approved" : "Saved");
    });
  }

  return (
    <div className="stack">
      {Object.keys(values).map((k) => {
        const lim = limits[k];
        const size = lim ? sizeOf(values[k], lim[1]) : 0;
        const long = k.startsWith("description") || Array.isArray(data[k]);
        return (
          <label key={k}>
            <span className="spread">
              {LABELS[k] || k}
              {lim && <span className={`counter ${size > lim[0] ? "over" : ""}`}>{size} / {lim[0]} {lim[1]}</span>}
            </span>
            {long ? (
              <textarea rows={k.startsWith("description") ? 10 : 6} value={values[k]} onChange={(e) => setValues({ ...values, [k]: e.target.value })} />
            ) : (
              <input value={values[k]} onChange={(e) => setValues({ ...values, [k]: e.target.value })} />
            )}
          </label>
        );
      })}
      {problems.length > 0 && <p className="warn">Too long for this channel: {problems.join(", ")}. Shorten before approving.</p>}
      <div className="row">
        <button type="button" className="secondary" disabled={pending} onClick={() => save("draft")}>Save changes</button>
        <button type="button" disabled={pending || problems.length > 0} onClick={() => save("approved")}>Approve listing</button>
        <span className={`badge ${status}`}>{status}</span>
        {saved && <span className="muted">{saved}</span>}
      </div>
    </div>
  );
}

export function ListingEditor({ productId, listings }: { productId: number; listings: Record<string, { data: Data; status: string; updated_at: string }> }) {
  const available = CHANNELS.filter((c) => listings[c.key]);
  const [tab, setTab] = useState<string>(available[0]?.key ?? "ebay");
  if (!available.length) return <p className="muted">No listings yet.</p>;
  const current = listings[tab];
  return (
    <div>
      <div className="tabs">
        {available.map((c) => (
          <button key={c.key} type="button" className={tab === c.key ? "active" : ""} onClick={() => setTab(c.key)}>
            {c.label} {listings[c.key].status === "approved" ? "✓" : ""}
          </button>
        ))}
      </div>
      {current && <ChannelForm key={`${tab}-${current.updated_at}`} productId={productId} channel={tab} data={current.data} status={current.status} />}
    </div>
  );
}
