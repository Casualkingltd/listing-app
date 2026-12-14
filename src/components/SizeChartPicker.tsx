"use client";
import { useEffect, useRef, useState } from "react";
import type { RoomGroup } from "./PhotoDrop";

type Chart = { image?: string | null; text?: string | null; from?: string };

/**
 * Size chart for a product (follows the category picked above it) or for a category.
 * A new chart can be pasted (Ctrl+V a screenshot), uploaded, picked from the Photo room, or typed.
 */
export function SizeChartPicker({ variant, charts = {}, selected = null, current = null, room = [], categoryName = "" }: {
  variant: "product" | "category";
  charts?: Record<number, Chart>;
  selected?: number | null;
  current?: Chart | null;
  room?: RoomGroup[];
  categoryName?: string;
}) {
  const [cat, setCat] = useState<number | null>(selected);
  const catChart = cat ? charts[cat] ?? null : null;
  const start = current ? "keep" : variant === "product" ? (catChart ? "category" : "none") : "none";
  const [mode, setMode] = useState<string>(start);
  const [touched, setTouched] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [roomPick, setRoomPick] = useState<{ id: number; file: string } | null>(null);
  const [roomOpen, setRoomOpen] = useState(false);
  const [text, setText] = useState(current?.text ?? "");
  const [msg, setMsg] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  // Follow the category dropdown on the same form.
  useEffect(() => {
    if (variant !== "product") return;
    const on = (e: Event) => {
      const t = e.target as HTMLSelectElement | null;
      if (t?.name !== "product_category_id") return;
      const id = Number(t.value) || null;
      setCat(id);
      if (!touched && !current) setMode(id && charts[id] ? "category" : "none");
    };
    document.addEventListener("change", on);
    return () => document.removeEventListener("change", on);
  }, [variant, charts, touched, current]);

  function choose(m: string) {
    setMode(m);
    setTouched(true);
  }

  function useFile(file: File) {
    const dt = new DataTransfer();
    dt.items.add(file);
    if (fileRef.current) fileRef.current.files = dt.files;
    setPreview(URL.createObjectURL(file));
    setRoomPick(null);
    setMsg("");
  }

  function onPaste(e: React.ClipboardEvent) {
    const item = [...e.clipboardData.items].find((i) => i.type.startsWith("image/"));
    if (item) {
      e.preventDefault();
      const f = item.getAsFile();
      if (f) useFile(new File([f], "size-chart.png", { type: f.type }));
    } else if (!(e.target instanceof HTMLTextAreaElement)) setMsg("No picture found. Copy the screenshot first, then press Ctrl+V here.");
  }

  const keepImage = mode === "own" && !preview && !roomPick && current?.image ? current.image : null;
  const shown = (c: Chart | null) =>
    c && (
      <div className="row" style={{ alignItems: "flex-start", gap: 12 }}>
        {c.image && <a href={`/files/${c.image}`} target="_blank" rel="noreferrer"><img src={`/files/${c.image}`} alt="Size chart" style={{ maxWidth: 220, maxHeight: 160, border: "1px solid var(--line)", borderRadius: 6 }} /></a>}
        {c.text && <pre style={{ margin: 0, fontSize: 12, whiteSpace: "pre-wrap", maxHeight: 160, overflow: "auto" }}>{c.text}</pre>}
      </div>
    );

  const options: [string, string][] = [
    ...(current ? [["keep", variant === "product" ? "Keep this product's size chart" : "Keep this size chart"] as [string, string]] : []),
    ...(variant === "product" ? [["category", catChart ? `Use the ${catChart.from} size chart` : "Use the category's size chart (it has none yet)"] as [string, string]] : []),
    ["own", current ? "Change it" : variant === "product" ? "Use a different one for this product" : "Add a size chart"],
    ["none", "No size chart"],
  ];

  return (
    <div className="stack" style={{ gap: 8 }}>
      <input type="hidden" name="size_chart_mode" value={mode} />
      <div className="row" style={{ gap: 14 }}>
        {options.map(([v, l]) => (
          <label key={v} style={{ display: "flex", flexDirection: "row", alignItems: "center", gap: 6, fontWeight: 400 }}>
            <input type="radio" checked={mode === v} onChange={() => choose(v)} disabled={v === "category" && !catChart} style={{ width: "auto" }} /> {l}
          </label>
        ))}
      </div>

      {mode === "keep" && shown(current)}
      {mode === "category" && shown(catChart)}

      {mode === "own" && (
        <div className="stack prompt-peek" style={{ gap: 8 }} onPaste={onPaste}>
          <div
            tabIndex={0}
            className="drop-zone"
            style={{ padding: 14, textAlign: "center", cursor: "pointer" }}
            onClick={() => fileRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) useFile(f); }}
          >
            {preview || roomPick || keepImage ? (
              <img src={preview ?? `/files/${roomPick?.file ?? keepImage}`} alt="Size chart" style={{ maxWidth: 320, maxHeight: 220 }} />
            ) : (
              <span className="hint">Paste a screenshot here (click, then Ctrl+V), drop a picture, or click to upload one.</span>
            )}
          </div>
          <input ref={fileRef} type="file" name="size_chart_file" accept="image/*" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; if (f) { setPreview(URL.createObjectURL(f)); setRoomPick(null); } }} />
          {keepImage && <input type="hidden" name="size_chart_keep" value={keepImage} />}
          {roomPick && <input type="hidden" name="size_chart_room" value={roomPick.id} />}
          {msg && <span className="warn" style={{ margin: 0 }}>{msg}</span>}
          <div className="row">
            {room.some((g) => g.photos.length) && (
              <button type="button" className="secondary" onClick={() => setRoomOpen(!roomOpen)}>{roomOpen ? "Close Photo room" : "Pick from Photo room"}</button>
            )}
            {(preview || roomPick) && (
              <button type="button" className="secondary" onClick={() => { setPreview(null); setRoomPick(null); if (fileRef.current) fileRef.current.value = ""; }}>Remove picture</button>
            )}
          </div>
          {roomOpen && (
            <div className="stack" style={{ gap: 6, maxHeight: 300, overflow: "auto" }}>
              {room.filter((g) => g.photos.length).map((g) => (
                <div key={g.id}>
                  <div className="hint">{g.name}</div>
                  <div className="row" style={{ gap: 6 }}>
                    {g.photos.map((p) => (
                      <button key={p.id} type="button" className="secondary" style={{ padding: 2, outline: roomPick?.id === p.id ? "2px solid var(--accent, #2563eb)" : undefined }}
                        onClick={() => { setRoomPick(p); setPreview(null); if (fileRef.current) fileRef.current.value = ""; setRoomOpen(false); }}>
                        <img src={`/files/${p.file}`} alt="" style={{ width: 64, height: 64, objectFit: "cover", display: "block" }} />
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
          <label>
            Or type or paste the sizes as text
            <textarea name="size_chart_text" rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder={"e.g.\nSize | Chest (cm) | Length (cm)\nS | 96 | 70\nM | 102 | 72"} />
          </label>
          {variant === "product" && cat && (
            <label style={{ display: "flex", flexDirection: "row", alignItems: "center", gap: 6, fontWeight: 400 }}>
              <input type="checkbox" name="size_chart_default" value="1" style={{ width: "auto" }} /> Also save it as the size chart for {categoryName || "the chosen category"}
            </label>
          )}
        </div>
      )}

      {variant === "product" && (mode === "own" || mode === "category") && (
        <label style={{ display: "flex", flexDirection: "row", alignItems: "center", gap: 6, fontWeight: 400 }}>
          <input type="checkbox" name="size_chart_photo" value="1" defaultChecked style={{ width: "auto" }} /> Also add the size chart picture as the last listing photo
        </label>
      )}
      {variant === "product" && <span className="hint">The AI reads the size chart and writes a neat size guide into every channel&apos;s listing (UK sizes, cm and inches).</span>}
    </div>
  );
}
