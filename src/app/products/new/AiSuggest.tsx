"use client";
import { useState } from "react";
import { suggestAction, type SuggestResult } from "@/app/suggest-actions";
import { setField } from "./FillFromPhotos";
import { isStaleAppError, reloadForUpdate } from "@/components/staleApp";

// Add product → box 2: the AI looks at the photos and link from box 1 and picks the category and AI prompt
// from your own lists, says who it is for, collects the key features, and shows what similar items sell for
// on eBay UK, with buttons to use that price. Everything it fills turns green and can be changed.

const gbp = (n: number) => `£${n.toFixed(2)}`;

export function AiSuggest({ form }: { form: string }) {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<SuggestResult | null>(null);
  const [filled, setFilled] = useState("");

  const run = async () => {
    const el = document.querySelector(form) as HTMLFormElement | null;
    if (!el) return;
    const all = new FormData(el);
    const fd = new FormData();
    const files = all.getAll("photos").filter((x): x is File => typeof x !== "string" && x.size > 0 && x.type.startsWith("image/"));
    for (const x of files.slice(0, 6)) fd.append("img", x);
    fd.set("room_photos", String(all.get("room_photos") ?? ""));
    fd.set("url", String(all.get("source_url") ?? ""));
    fd.set("typed", ["notes", "b_features", "b_material"].map((k) => String(all.get(k) ?? "").trim()).filter(Boolean).join("\n"));
    setBusy(true);
    setRes(null);
    setFilled("");
    try {
      const r = await suggestAction(fd);
      setRes(r);
      if (r.ok) {
        const done: string[] = [];
        if (r.s.category_id && setField(el, "product_category_id", String(r.s.category_id))) done.push("category");
        if (r.s.prompt_id && setField(el, "prompt_category_id", String(r.s.prompt_id))) done.push("AI prompt");
        if (r.s.target.trim() && setField(el, "b_target", r.s.target.trim())) done.push("who it is for");
        if (r.s.features.length) {
          const box = el.querySelector<HTMLTextAreaElement>('textarea[name="b_features"]');
          const have = (box?.value ?? "").split("\n").map((x) => x.trim()).filter(Boolean);
          const add = r.s.features.filter((x) => !have.some((h) => h.toLowerCase() === x.toLowerCase()));
          if (add.length && setField(el, "b_features", [...have, ...add].join("\n"))) done.push(`${add.length} key feature${add.length > 1 ? "s" : ""}`);
        }
        setFilled(done.length ? `Picked ${done.join(", ")} (green boxes; change anything).` : "Nothing new to fill.");
      }
    } catch (e) {
      if (isStaleAppError(e) && reloadForUpdate()) return;
      setRes({ ok: false, error: "Could not reach ListFlow. Try again." });
    } finally {
      setBusy(false);
    }
  };

  const usePrice = (n: number) => {
    const el = document.querySelector(form) as HTMLFormElement | null;
    if (el) setField(el, "b_price", n.toFixed(2));
    el?.querySelector('[data-field="price"]')?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const s = res?.ok ? res.s : null;
  const m = res?.ok ? res.market : null;
  return (
    <div className="ai-suggest stack">
      {/* What the AI says the product is, for the AI suggested prices in Price and profit. */}
      <input type="hidden" name="ai_product" value={s?.product_name ?? ""} />
      <input type="hidden" name="ai_search_words" value={s?.search_words ?? ""} />
      <div className="row">
        <button type="button" onClick={run} disabled={busy}>{busy ? "Looking at the photos..." : "Let the AI pick these"}</button>
        <span className="hint">From the photos and link in box 1: picks the category and AI prompt, who it is for, the key features, and finds what similar items sell for.</span>
      </div>
      {res && !res.ok && <p className="warn" style={{ margin: 0 }}>{res.error}</p>}
      {s && (
        <div className="box stack">
          <p className="ok" style={{ margin: 0 }}>{filled} {s.why}</p>
          {!s.category_id && <p className="hint" style={{ margin: 0 }}>None of your categories fits &quot;{s.product_name}&quot;. <a href="/categories">Add one</a>, or leave it on None and the AI suggests each marketplace&apos;s category.</p>}
          <div>
            <strong>Price check</strong>
            {m ? (
              <>
                <p className="hint" style={{ margin: "2px 0 6px" }}>{m.count} similar new items on eBay UK, with postage: most sell between {gbp(m.low)} and {gbp(m.high)}, middle {gbp(m.middle)}.</p>
                <div className="row">
                  <button type="button" className="secondary" onClick={() => usePrice(m.low)}>Use {gbp(m.low)} (cheaper end)</button>
                  <button type="button" className="secondary" onClick={() => usePrice(m.middle)}>Use {gbp(m.middle)} (middle)</button>
                  <button type="button" className="secondary" onClick={() => usePrice(m.high)}>Use {gbp(m.high)} (dearer end)</button>
                </div>
                {m.examples.length > 0 && (
                  <ul className="hint" style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                    {m.examples.map((x) => <li key={x.url}><a href={x.url} target="_blank" rel="noreferrer">{x.title.slice(0, 70)}</a> {gbp(x.price)}</li>)}
                  </ul>
                )}
              </>
            ) : (
              <p className="hint" style={{ margin: "2px 0 6px" }}>
                {res?.ok ? res.marketNote : ""}
                {s.price_low > 0 && s.price_high > 0 ? ` The AI's estimate: ${gbp(s.price_low)} to ${gbp(s.price_high)}.` : ""}
              </p>
            )}
            {!m && s.price_low > 0 && s.price_high > 0 && (
              <button type="button" className="secondary" onClick={() => usePrice(Math.round(((s.price_low + s.price_high) / 2) * 100) / 100 - 0.01)}>Use {gbp(Math.round(((s.price_low + s.price_high) / 2) * 100) / 100 - 0.01)}</button>
            )}
            <p className="hint" style={{ margin: "6px 0 0" }}>Each account&apos;s markup is added on top, and the profit for each channel shows under Price in box 3.</p>
          </div>
        </div>
      )}
    </div>
  );
}
