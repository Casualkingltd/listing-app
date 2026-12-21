"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { RoomGroup } from "@/components/PhotoDrop";
import { readAllAction, type ReadAllResult } from "@/app/read-all-actions";
import { applyFormRead, setField } from "./FillFromPhotos";
import { isStaleAppError, reloadForUpdate } from "@/components/staleApp";

// Add product → box 2: ONE AI read of everything. The product photos and link from box 1, the screenshots added
// or pasted here (supplier page, label, care label, size chart, copied text) and anything typed are read together, once. It picks the
// category and AI prompt from your own lists, says who it is for, fills the boxes it can see (price, cost,
// material, size, weight, origin, features, care, supplier, the supplier's SKU), fills the variation table in
// box 3 and shows what similar items sell for on eBay UK. Everything it fills turns green and can be changed.

const gbp = (n: number) => `£${n.toFixed(2)}`;

/** Sent to the variation table in box 3 when the read has finished. */
export type VariationsRead = Extract<ReadAllResult, { ok: true }>["variations"];
export const VARIATIONS_READ = "lf:variations-read";

export function AiReadAll({ form, room = [], supplierId }: { form: string; room?: (RoomGroup & { supplier_id?: number | null })[]; supplierId: string }) {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<ReadAllResult | null>(null);
  const [filled, setFilled] = useState("");
  const [shots, setShots] = useState<File[]>([]);
  // Pictures and text pasted (Ctrl+V) or dropped into the paste box: read in the same one read.
  const [pasted, setPasted] = useState("");
  const [pasteNote, setPasteNote] = useState("");
  // The screenshots also go with the product when Write listings is pressed, so the listing AI reads them too.
  const refInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!refInput.current) return;
    const dt = new DataTransfer();
    shots.forEach((x) => dt.items.add(x));
    refInput.current.files = dt.files;
  }, [shots]);
  const thumbs = useMemo(() => shots.map((x) => URL.createObjectURL(x)), [shots]);
  useEffect(() => () => thumbs.forEach((u) => URL.revokeObjectURL(u)), [thumbs]);
  const addPictures = (files: File[]) => {
    // The same picture twice (pasted again, or uploaded as well) is kept once.
    const key = (x: File) => `${x.size}:${x.type}`;
    const have = new Set(shots.map(key));
    const imgs = files.filter((x) => x.type.startsWith("image/") && !have.has(key(x)) && (have.add(key(x)), true));
    if (!imgs.length) { if (files.some((x) => x.type.startsWith("image/"))) setPasteNote("That picture is already added."); return files.some((x) => x.type.startsWith("image/")); }
    const n = shots.length;
    // Pasted pictures have no real name ("image.png"), so they are numbered.
    setShots([...shots, ...imgs.map((x, i) => (x.name && x.name !== "image.png" ? x : new File([x], `Pasted picture ${n + i + 1}.${x.type.split("/")[1] || "png"}`, { type: x.type })))]);
    setPasteNote(`${imgs.length} picture${imgs.length > 1 ? "s" : ""} added.`);
    return true;
  };
  // Screenshots picked from Photo room: the supplier's folders come first.
  const [roomPicks, setRoomPicks] = useState<string[]>([]);
  const [roomOpen, setRoomOpen] = useState(false);
  const folders = [...room].sort((a, b) => Number(String(b.supplier_id ?? "") === supplierId) - Number(String(a.supplier_id ?? "") === supplierId));
  const [folderId, setFolderId] = useState<number | null>(null);
  const folder = folders.find((g) => g.id === folderId) ?? folders[0];

  const run = async () => {
    const el = document.querySelector(form) as HTMLFormElement | null;
    if (!el) return;
    const all = new FormData(el);
    const fd = new FormData();
    for (const x of all.getAll("photos").filter((x): x is File => typeof x !== "string" && x.size > 0 && x.type.startsWith("image/")).slice(0, 4)) fd.append("img", x);
    fd.set("room_photos", String(all.get("room_photos") ?? ""));
    for (const x of shots.slice(0, 8)) fd.append("shot", x);
    fd.set("pasted", pasted);
    for (const n of roomPicks.slice(0, Math.max(0, 8 - shots.length))) fd.append("shot_room", n);
    fd.set("url", String(all.get("source_url") ?? ""));
    const page = all.get("page_file");
    if (page && typeof page !== "string" && page.size) fd.set("page_file", page);
    fd.set("supplier_id", String(all.get("supplier_id") ?? ""));
    fd.set("typed", ["notes", "b_features", "b_material"].map((k) => String(all.get(k) ?? "").trim()).filter(Boolean).join("\n"));
    setBusy(true);
    setRes(null);
    setFilled("");
    try {
      const r = await readAllAction(fd);
      setRes(r);
      if (r.ok) {
        const done: string[] = [];
        if (r.s.category_id && setField(el, "product_category_id", String(r.s.category_id))) done.push("category");
        if (r.s.prompt_id && setField(el, "prompt_category_id", String(r.s.prompt_id))) done.push("AI prompt");
        const f = applyFormRead(el, r.form, r.supplierId);
        done.push(...f.filled);
        const v = r.variations.read.variants.length;
        if (v) done.push(`${v} variation${v > 1 ? "s" : ""}`);
        // The variation table in box 3 fills itself from the same read.
        window.dispatchEvent(new CustomEvent<VariationsRead>(VARIATIONS_READ, { detail: r.variations }));
        setFilled(`${done.length ? `Filled ${done.join(", ")} (green boxes; change anything).` : "Nothing new to fill."}${f.text}${r.warning ? ` ${r.warning}` : ""}`);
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
  const mid = s && s.price_low > 0 && s.price_high > 0 ? Math.round(((s.price_low + s.price_high) / 2) * 100) / 100 - 0.01 : 0;
  return (
    <div className="var-ai ai-suggest stack">
      {/* What the AI says the product is, for the AI suggested prices in Price and profit. */}
      <input type="hidden" name="ai_product" value={s?.product_name ?? ""} />
      <input type="hidden" name="ai_search_words" value={s?.search_words ?? ""} />
      {/* No SKU shown in the pictures: the server makes the SKU in short form from these words. */}
      <input type="hidden" name="ai_sku" value={res?.ok && !res.form.supplier_sku ? res.variations.read.product_words : ""} />
      {/* Sent with the product: the listing AI reads them for the title, bullet points and details. Never listed as photos. */}
      <input ref={refInput} type="file" name="ref_shots" multiple hidden tabIndex={-1} aria-hidden />
      {roomPicks.map((n) => <input key={n} type="hidden" name="ref_room" value={n} />)}
      <strong>Let the AI read everything and fill the form</strong>
      <span className="hint">
        Paste or upload screenshots of the supplier&apos;s page, label, care label or size chart, and paste any text about the product, here if you have them. One press reads them together with your photos and link from box 1, once, and fills the category, AI prompt, who it is for, key features, price, cost, material, size, weight, origin, care, supplier, the supplier&apos;s SKU and the variation table in box 3, and finds what similar items sell for. They also go with the product: when you press Write listings with AI, every detail in them is used for the title, bullet points, key features and required details on every channel. They are never listed as photos.
      </span>
      <textarea
        name="ref_text"
        className="paste-box"
        rows={3}
        value={pasted}
        onChange={(e) => setPasted(e.target.value)}
        onPaste={(e) => {
          // A copied picture (screenshot, Snipping Tool, a picture copied from a web page) is added as a screenshot; text pastes as text.
          if (addPictures([...e.clipboardData.files])) e.preventDefault();
        }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          if (addPictures([...e.dataTransfer.files])) e.preventDefault();
        }}
        placeholder={"Paste here (Ctrl+V, or Cmd+V on Mac): a screenshot or copied picture, or text such as the supplier's description, an email or a size chart. You can also drop pictures here."}
      />
      {pasteNote && <span className="hint">{pasteNote}</span>}
      {thumbs.length > 0 && (
        <div className="paste-thumbs">
          {shots.map((x, i) => (
            <span key={thumbs[i]} className="paste-thumb" title={x.name}>
              <img src={thumbs[i]} alt="" />
              <button type="button" className="linklike" title="Remove this picture" onClick={() => setShots(shots.filter((_, k) => k !== i))}>×</button>
            </span>
          ))}
        </div>
      )}
      <div className="row">
        <label className="button secondary" style={{ cursor: "pointer" }}>
          Upload screenshots
          <input type="file" accept="image/*" multiple style={{ display: "none" }} onChange={(e) => { addPictures(e.target.files ? [...e.target.files] : []); e.target.value = ""; }} />
        </label>
        {room.length > 0 && (
          <button type="button" className="secondary" onClick={() => setRoomOpen(!roomOpen)}>{roomOpen ? "Close Photo room" : "From Photo room"}</button>
        )}
        {roomPicks.length > 0 && <span className="badge">{roomPicks.length} from Photo room <button type="button" className="linklike" onClick={() => setRoomPicks([])}>×</button></span>}
        <button type="button" onClick={run} disabled={busy}>{busy ? "Reading everything..." : "✦ Read everything with AI"}</button>
      </div>
      {roomOpen && folder && (
        <div className="var-room stack">
          <select value={folder.id} onChange={(e) => setFolderId(Number(e.target.value))} style={{ maxWidth: 360 }}>
            {folders.map((g) => <option key={g.id} value={g.id}>{g.name} ({g.photos.length})</option>)}
          </select>
          <div className="var-room-grid">
            {folder.photos.map((p) => {
              const on = roomPicks.includes(p.file);
              return (
                <button type="button" key={p.id} className={`var-room-pic ${on ? "sel" : ""}`} onClick={() => setRoomPicks(on ? roomPicks.filter((x) => x !== p.file) : [...roomPicks, p.file])} title={on ? "Picked" : "Pick this screenshot"}>
                  <img src={`/files/${p.file}`} alt="" loading="lazy" />
                  {on && <span className="var-room-tick">✓</span>}
                </button>
              );
            })}
          </div>
          <span className="hint">Tick the screenshots that show the colours, sizes, SKUs, prices, label or size chart, then press Read everything with AI.</span>
        </div>
      )}
      {busy && <span className="hint">This takes up to a minute.</span>}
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
                {mid ? ` The AI's estimate: ${gbp(s.price_low)} to ${gbp(s.price_high)}.` : ""}
              </p>
            )}
            {!m && mid > 0 && <button type="button" className="secondary" onClick={() => usePrice(mid)}>Use {gbp(mid)}</button>}
            <p className="hint" style={{ margin: "6px 0 0" }}>Each account&apos;s markup is added on top, and the profit for each channel shows under Price in box 3.</p>
          </div>
        </div>
      )}
    </div>
  );
}
