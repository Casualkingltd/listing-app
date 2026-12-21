"use client";
import { useEffect, useRef, useState } from "react";
import { keepFiles, readFiles } from "@/lib/keepDraft";

export type RoomGroup = { id: number; name: string; photos: { id: number; file: string }[] };
export type Item = { key: string; kind: "file"; file: File; url: string } | { key: string; kind: "room"; id: number; url: string } | { key: string; kind: "made"; name: string; url: string };

/** Photos bigger than this are made smaller in the browser before they are sent. */
const SHRINK_OVER = 1.5 * 1024 * 1024;
const MAX_SIDE = 2000; // the server keeps photos at 2000 px at most anyway

/** A phone photo (often 4 to 10 MB) as a 2000 px JPEG of a few hundred KB, so the form stays small and quick to send. Files the browser cannot read (e.g. HEIC) are kept as they are. */
export async function shrink(f: File): Promise<File> {
  if (f.size <= SHRINK_OVER || f.type === "image/gif") return f;
  try {
    const bmp = await createImageBitmap(f, { imageOrientation: "from-image" });
    const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * k);
    c.height = Math.round(bmp.height * k);
    const g = c.getContext("2d");
    if (!g) return f;
    g.fillStyle = "#fff";
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/jpeg", 0.9));
    if (!blob || blob.size >= f.size) return f;
    return new File([blob], f.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg", lastModified: f.lastModified });
  } catch {
    return f;
  }
}

/**
 * Photos for a new product: drag files in, pick them, or take them from the Photo room.
 * Sends the files as "photos", the room photo ids as "room_photos", and the order as "photo_order".
 */
export function PhotoDrop({ name = "photos", max = 12, room = [], preselect = [], onChange, add, canMarkRef = false, keepKey }: {
  /** Keep the photos in this browser under this name while moving with Back and Next (until the product is made). */
  keepKey?: string;
  /** Each photo can be marked "Reference only": it guides Gemini but is not a listing photo. */
  canMarkRef?: boolean;
  name?: string; max?: number; room?: RoomGroup[]; preselect?: { id: number; file: string }[];
  /** Told about the photos whenever they change (the Image studio panel uses them as references). */
  onChange?: (items: Item[]) => void;
  /** Image studio pictures to add: the main photo on white goes first, the rest at the end. A new array each time. */
  add?: { files: string[]; seq: number };
}) {
  const input = useRef<HTMLInputElement>(null);
  // Photo room photos already chosen when the page opens (e.g. pictures from the Image studio).
  const [items, setItems] = useState<Item[]>(() => preselect.slice(0, max).map((p) => ({ key: `r${p.id}`, kind: "room" as const, id: p.id, url: `/files/${p.file}` })));
  const [over, setOver] = useState(false);
  const [showRoom, setShowRoom] = useState(false);
  const [refOnly, setRefOnly] = useState<Set<string>>(new Set());
  const [group, setGroup] = useState(room[0]?.id ?? 0);

  // Keep the hidden file input in step with the files in the list.
  useEffect(() => {
    if (!input.current) return;
    const dt = new DataTransfer();
    items.forEach((i) => i.kind === "file" && dt.items.add(i.file));
    input.current.files = dt.files;
  }, [items]);
  useEffect(() => () => items.forEach((i) => i.kind === "file" && URL.revokeObjectURL(i.url)), []); // eslint-disable-line react-hooks/exhaustive-deps

  // Back and Next: the photos picked are kept (files in the browser's own storage) and put back when the page opens again.
  type Meta = { order: ({ kind: "file"; key: string; n: number } | { kind: "room"; key: string; id: number; url: string } | { kind: "made"; key: string; name: string; url: string })[]; ref: string[] };
  const restored = useRef(!keepKey);
  useEffect(() => {
    if (!keepKey) return;
    let live = true;
    readFiles<Meta>(keepKey).then((k) => {
      if (!live) return;
      if (k?.meta && !preselect.length) {
        const back: Item[] = [];
        for (const o of k.meta.order) {
          if (o.kind === "file") {
            const file = k.files[o.n];
            if (file) back.push({ key: o.key, kind: "file", file, url: URL.createObjectURL(file) });
          } else back.push(o);
        }
        if (back.length) {
          setItems(back.slice(0, max));
          setRefOnly(new Set(k.meta.ref));
        }
      }
      restored.current = true;
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!keepKey || !restored.current) return;
    const filesOnly = items.filter((i): i is Extract<Item, { kind: "file" }> => i.kind === "file");
    const order: Meta["order"] = items.map((i) => (i.kind === "file" ? { kind: "file", key: i.key, n: filesOnly.indexOf(i) } : i));
    keepFiles(keepKey, filesOnly.map((i) => i.file), { order, ref: [...refOnly] } satisfies Meta);
  }, [items, refOnly, keepKey]);

  const addFiles = async (list: FileList | null) => {
    if (!list) return;
    const imgs = await Promise.all([...list].filter((f) => f.type.startsWith("image/")).map(shrink));
    setItems((cur) => [...cur, ...imgs.map((f, k) => ({ key: `f${Date.now()}-${k}`, kind: "file" as const, file: f, url: URL.createObjectURL(f) }))].slice(0, max));
  };
  const addRoom = (ps: { id: number; file: string }[]) =>
    setItems((cur) => [...cur, ...ps.filter((p) => !cur.some((i) => i.kind === "room" && i.id === p.id)).map((p) => ({ key: `r${p.id}`, kind: "room" as const, id: p.id, url: `/files/${p.file}` }))].slice(0, max));
  const move = (i: number, d: number) =>
    setItems((cur) => {
      const n = [...cur];
      const j = i + d;
      if (j < 0 || j >= n.length) return cur;
      [n[i], n[j]] = [n[j], n[i]];
      return n;
    });

  useEffect(() => { onChange?.(items); }, [items]); // eslint-disable-line react-hooks/exhaustive-deps
  const listed = items.filter((i) => !refOnly.has(i.key));
  useEffect(() => {
    if (!add?.files.length) return;
    setItems((cur) => {
      const fresh = add.files.filter((n) => !cur.some((i) => i.kind === "made" && i.name === n)).map((n) => ({ key: `m${n}`, kind: "made" as const, name: n, url: `/files/${n}` }));
      const mains = fresh.filter((i) => i.name.startsWith("gs_main_"));
      const rest = fresh.filter((i) => !i.name.startsWith("gs_main_"));
      return [...mains, ...cur, ...rest].slice(0, max);
    });
  }, [add?.seq]); // eslint-disable-line react-hooks/exhaustive-deps

  let f = 0;
  // File numbers count every file sent (reference-only ones too); the order lists only the listing photos.
  const order = items.map((i) => [i, i.kind === "file" ? `f${f++}` : i.kind === "room" ? `r${i.id}` : `m${i.name}`] as const).filter(([i]) => !refOnly.has(i.key)).map(([, o]) => o).join(",");
  const used = new Set(items.filter((i) => i.kind === "room").map((i) => (i as { id: number }).id));
  const g = room.find((x) => x.id === group) ?? room[0];

  return (
    <div className="stack">
      <div
        className={`drop-zone ${over ? "over" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const r = e.dataTransfer.getData("text/room-photo");
          if (r) addRoom([JSON.parse(r)]);
          else addFiles(e.dataTransfer.files);
        }}
        onClick={() => document.getElementById("photo-pick")?.click()}
      >
        <strong>Drag photos here</strong>
        <span className="hint">or click to choose them. The first photo is the main one. Up to {max}.</span>
      </div>
      <input id="photo-pick" type="file" accept="image/*" multiple style={{ display: "none" }} onChange={(e) => { const files = e.target.files; addFiles(files).finally(() => { e.target.value = ""; }); }} />
      <input ref={input} type="file" name={name} multiple style={{ display: "none" }} readOnly />
      <input type="hidden" name="room_photos" value={listed.filter((i) => i.kind === "room").map((i) => (i as { id: number }).id).join(",")} />
      <input type="hidden" name="photo_order" value={order} />
      <input type="hidden" name="made_photos" value={listed.filter((i) => i.kind === "made").map((i) => (i as { name: string }).name).join(",")} />

      <div className="row">
        <button type="button" className="secondary" onClick={() => document.getElementById("photo-pick")?.click()}>＋ From my computer</button>
        <button type="button" className="secondary" onClick={() => setShowRoom(!showRoom)}>{showRoom ? "Close the Photo room" : "▣ From the Photo room"}</button>
        <span className="hint">Ready-made photos are used as they are{canMarkRef ? "; screenshots and supplier pictures can be marked Reference only" : ""}.</span>
      </div>

      {items.length > 0 && (
        <div className="drop-thumbs">
          {items.map((it, i) => (
            <div key={it.key} className={`drop-thumb${refOnly.has(it.key) ? " ref-only" : ""}`}>
              <img src={it.url} alt="" data-zoom title="Click to see it large" />
              {refOnly.has(it.key) ? <span className="drop-main ref">Reference</span> : listed[0]?.key === it.key && <span className="drop-main">Main</span>}
              <div className="row" style={{ gap: 2, justifyContent: "center" }}>
                <button type="button" className="linklike" onClick={() => move(i, -1)} title="Move left">‹</button>
                <button type="button" className="linklike" onClick={() => setItems((c) => c.filter((x) => x.key !== it.key))} title="Remove">×</button>
                <button type="button" className="linklike" onClick={() => move(i, 1)} title="Move right">›</button>
              </div>
              {canMarkRef && (
                <label className="ref-toggle" title="Used by Gemini as a reference, not listed on the channels">
                  <input type="checkbox" checked={refOnly.has(it.key)} onChange={(e) => setRefOnly((c) => { const n = new Set(c); if (e.target.checked) n.add(it.key); else n.delete(it.key); return n; })} /> Reference only
                </label>
              )}
            </div>
          ))}
        </div>
      )}

      {showRoom && (room.length === 0 || !g ? (
        <p className="hint" style={{ margin: 0 }}>No photos in the <a href="/photos" target="_blank">Photo room</a> yet. Add them there (a folder for each supplier and item), then open this again.</p>
      ) : (
        <div className="room-picker stack">
          <div className="row">
            <select value={g.id} onChange={(e) => setGroup(Number(e.target.value))} style={{ width: 300 }}>
              {[...new Set(room.map((x) => (x.name.includes(" / ") ? x.name.split(" / ")[0] : "")))].map((sup) => (
                <optgroup key={sup || "none"} label={sup || "No supplier"}>
                  {room.filter((x) => (x.name.includes(" / ") ? x.name.split(" / ")[0] : "") === sup).map((x) => <option key={x.id} value={x.id}>{sup ? x.name.slice(sup.length + 3) : x.name} ({x.photos.length})</option>)}
                </optgroup>
              ))}
            </select>
            <button type="button" className="secondary" onClick={() => addRoom(g.photos)}>Add all from this folder</button>
            <span className="hint">Click a photo to add it, or drag it onto the box above.</span>
          </div>
          <div className="room-grid small">
            {g.photos.map((p) => (
              <button type="button" key={p.id} className={`room-photo ${used.has(p.id) ? "sel" : ""}`} draggable
                onDragStart={(e) => e.dataTransfer.setData("text/room-photo", JSON.stringify(p))} onClick={() => addRoom([p])} title={used.has(p.id) ? "Already added" : "Add"}>
                <img src={`/files/${p.file}`} alt="" loading="lazy" />
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
