"use client";

import { useRef, useState, useTransition } from "react";
import { setColourPhotosAction, setMainImagesAction, uploadColourPhotosAction } from "@/app/product-actions";
import { colourGallery, COLOUR_PHOTO_MAX, MAIN_PHOTO_MAX, type ColourPhotos } from "@/lib/colourPhotos";
import { shrink } from "@/components/PhotoDrop";
import { isStaleAppError, reloadForUpdate } from "@/components/staleApp";

const DRAG_KEY = "application/x-listflow-colour-photo";
/** The listing's own photos (all colours), shown first in the list like a colour. */
const MAIN = "\u0000main";

/** Picks one of the product's photos out of a drag from the photos above (or any of its photos on the page). */
function photoFromDrop(e: React.DragEvent, known: string[]): string | null {
  const own = e.dataTransfer.getData("application/x-listflow-photo");
  if (own && known.includes(own)) return own;
  const html = e.dataTransfer.getData("text/html").match(/src="([^"]+)"/)?.[1] ?? "";
  const raw = `${e.dataTransfer.getData("text/uri-list")} ${e.dataTransfer.getData("text/plain")} ${html}`;
  for (const part of raw.split(/\s+/)) {
    const n = decodeURIComponent(part.split("?")[0].split("#")[0].split("/").pop() || "");
    if (known.includes(n)) return n;
  }
  return null;
}

/**
 * Like eBay's "Add variation photos": a list of colours on the left with their photo counts, and for the
 * chosen colour a big Main photo (that colour's own photo) followed by its other photos (the detail shots).
 * Drag to reorder, × to delete from that colour, Add to upload or pick more. Saved straight away.
 */
export function VariationPhotos({ productId, colours, images: initialImages, channelOnly = [], skuPhotos, initial }: { productId: number; colours: string[]; images: string[]; channelOnly?: string[]; skuPhotos: Record<string, string>; initial: ColourPhotos }) {
  const [map, setMap] = useState<ColourPhotos>(initial);
  const [mainList, setMainList] = useState<string[]>(initialImages);
  const [current, setCurrent] = useState(MAIN);
  const isMain = current === MAIN;
  const label = isMain ? "Main images" : current;
  const max = isMain ? MAIN_PHOTO_MAX : COLOUR_PHOTO_MAX;
  // Photos made for one channel only are not shared with the colours.
  const images = mainList.filter((i) => !channelOnly.includes(i));
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [over, setOver] = useState<number | "end" | null>(null);
  const [picker, setPicker] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [pending, start] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);

  const galleryOf = (c: string, m = map) => colourGallery(c, m, images, skuPhotos);
  const { photos, custom } = isMain ? { photos: mainList, custom: false } : galleryOf(current);
  const full = photos.length >= max;
  // Photos that can be added to this colour: the product's photos and the SKU photos not already in it.
  const known = [...new Set([...mainList, ...Object.values(skuPhotos), ...Object.values(map).flatMap((v) => (Array.isArray(v) ? v : [v]))])];
  const addable = known.filter((n) => !photos.includes(n));

  const save = (next: ColourPhotos, note: string) => {
    setMap(next);
    start(async () => {
      try {
        await setColourPhotosAction(productId, next);
        setStatus({ ok: true, text: note });
      } catch (e) {
        if (isStaleAppError(e) && reloadForUpdate()) return;
        setStatus({ ok: false, text: "Could not save. Please try again." });
      }
    });
  };
  const setList = (list: string[], note: string) => {
    if (!isMain) return save({ ...map, [current]: [...new Set(list)].slice(0, COLOUR_PHOTO_MAX) }, note);
    const next = [...new Set(list)].slice(0, MAIN_PHOTO_MAX);
    setMainList(next);
    start(async () => {
      try {
        await setMainImagesAction(productId, next);
        setStatus({ ok: true, text: note });
      } catch (e) {
        if (isStaleAppError(e) && reloadForUpdate()) return;
        setStatus({ ok: false, text: "Could not save. Please try again." });
      }
    });
  };

  const move = (from: number, to: number) => {
    if (from === to) return;
    const list = [...photos];
    const [x] = list.splice(from, 1);
    list.splice(to > from ? to - 1 : to, 0, x);
    setList(list, to === 0 ? `${label}: new main photo.` : `${label}: order saved.`);
  };
  const insert = (name: string, at: number) => {
    const list = photos.filter((n) => n !== name);
    list.splice(Math.min(at, list.length), 0, name);
    if (list.length > max) return setStatus({ ok: false, text: `${label} already has ${max} photos. Delete one first.` });
    setList(list, at === 0 ? `${label}: new main photo.` : `${label}: photo added.`);
  };

  const upload = async (files: File[], at = photos.length) => {
    const imgs = files.filter((f) => f.type.startsWith("image/") || /\.(heic|heif|jpe?g|png|webp)$/i.test(f.name));
    if (!imgs.length) return;
    const room = max - photos.length;
    if (room <= 0) return setStatus({ ok: false, text: `${label} already has ${max} photos. Delete one first.` });
    setUploading(true);
    setStatus(null);
    try {
      const fd = new FormData();
      for (const f of imgs.slice(0, room)) fd.append("photos", await shrink(f));
      const r = await uploadColourPhotosAction(fd);
      if (!r.ok) return setStatus({ ok: false, text: r.error });
      const list = [...photos];
      list.splice(at, 0, ...r.names);
      setList(list, `${label}: ${r.names.length} photo(s) added${imgs.length > room ? ` (only ${room} fitted, ${max} is the most)` : ""}.`);
    } catch (e) {
      if (isStaleAppError(e) && reloadForUpdate()) return;
      setStatus({ ok: false, text: "Could not upload. Please try again." });
    } finally {
      setUploading(false);
    }
  };

  const onDrop = (e: React.DragEvent, at: number) => {
    e.preventDefault();
    e.stopPropagation();
    setOver(null);
    const from = e.dataTransfer.getData(DRAG_KEY);
    if (from !== "") {
      setDragFrom(null);
      return move(Number(from), at);
    }
    if (e.dataTransfer.files?.length) return void upload([...e.dataTransfer.files], at);
    const n = photoFromDrop(e, known);
    if (n) return insert(n, at);
    setStatus({ ok: false, text: "Drag one of this product's photos, or photo files from your computer." });
  };
  const dropProps = (at: number, key: number | "end" = at) => ({
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = dragFrom !== null ? "move" : "copy";
      if (over !== key) setOver(key);
    },
    onDragLeave: () => setOver((o) => (o === key ? null : o)),
    onDrop: (e: React.DragEvent) => onDrop(e, at),
  });

  const copyToAll = () => {
    const rest = photos.slice(1);
    const next: ColourPhotos = { ...map };
    for (const c of colours) {
      const v = map[c];
      const first = c === current ? photos[0] : (Array.isArray(v) ? v[0] : v) || skuPhotos[c];
      next[c] = [...new Set([...(first ? [first] : []), ...rest])].slice(0, COLOUR_PHOTO_MAX);
    }
    save(next, `Every colour now has its own main photo followed by these ${rest.length} photo(s).`);
  };

  const empties = Math.max(0, (isMain ? Math.max(COLOUR_PHOTO_MAX, photos.length + 1) : COLOUR_PHOTO_MAX) - photos.length - (full ? 0 : 1));

  return (
    <div className="card stack" id="variation-photos">
      <h3 style={{ margin: 0 }}>Add variation photos</h3>
      <p className="hint" style={{ margin: 0 }}>
        Main images are the listing&apos;s own photos, shown before a buyer picks a colour. Each colour then has its own photos: the first is that colour&apos;s own photo.
        Drag photos to change the order, × deletes a photo from that list only, and Add uploads more or picks from your photos.
      </p>
      <div className="var-photos">
        <div className="var-colours">
          <button type="button" className={isMain ? "on" : ""} onClick={() => { setCurrent(MAIN); setPicker(false); setStatus(null); }} title="The listing's own photos, shown before a buyer picks a colour">
            <span>Main images</span>
            <span className="hint">({mainList.length}/{MAIN_PHOTO_MAX} photos)</span>
          </button>
          {colours.map((c) => (
            <button key={c} type="button" className={c === current ? "on" : ""} onClick={() => { setCurrent(c); setPicker(false); setStatus(null); }}>
              <span>{c}</span>
              <span className="hint">({galleryOf(c).photos.length}/{COLOUR_PHOTO_MAX} photos)</span>
            </button>
          ))}
        </div>
        <div className="stack" style={{ gap: 10, minWidth: 0 }}>
          <div className="var-grid" onDragOver={(e) => e.preventDefault()} onDrop={(e) => onDrop(e, photos.length)}>
            {photos.map((img, i) => (
              <div
                key={img}
                className={`var-tile${i === 0 ? " var-tile-main" : ""}${over === i ? " over" : ""}${dragFrom === i ? " dragging" : ""}`}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData(DRAG_KEY, String(i));
                  e.dataTransfer.effectAllowed = "move";
                  setDragFrom(i);
                }}
                onDragEnd={() => { setDragFrom(null); setOver(null); }}
                {...dropProps(i)}
                title={i === 0 ? `Main photo for ${label}. Drag another photo here to make it the main one.` : "Drag to change the order"}
              >
                <img src={`/files/${img}`} alt="" draggable={false} />
                {i === 0 && <span className="var-main-tag">Main</span>}
                <button type="button" className="var-del" title={`Delete from ${label}`} onClick={() => setList(photos.filter((n) => n !== img), `${label}: photo deleted.`)}>×</button>
              </div>
            ))}
            {!full && (
              <button type="button" className={`var-tile var-add${over === "end" ? " over" : ""}`} onClick={() => setPicker(!picker)} {...dropProps(photos.length, "end")} disabled={uploading}>
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden><rect x="3" y="5" width="14" height="14" rx="2" /><path d="M3 15l4-4 4 4 3-3 3 3" /><path d="M19 2v6M16 5h6" /></svg>
                <strong>{uploading ? "Uploading..." : "Add"}</strong>
              </button>
            )}
            {Array.from({ length: empties }, (_, k) => <div key={`e${k}`} className="var-tile var-empty" {...dropProps(photos.length, "end")} />)}
          </div>
          {picker && !full && (
            <div className="var-picker stack">
              <div className="row">
                <button type="button" className="secondary" onClick={() => fileRef.current?.click()} disabled={uploading}>{uploading ? "Uploading..." : `Upload photos for ${label}`}</button>
                <input ref={fileRef} type="file" accept="image/*" multiple style={{ display: "none" }} onChange={(e) => { const fs = e.target.files ? [...e.target.files] : []; e.target.value = ""; void upload(fs); }} />
                <span className="hint">or click one of this product&apos;s photos to add it to {label}. You can also drop photo files on the grid.</span>
              </div>
              {addable.length > 0 && (
                <div className="var-picker-grid">
                  {addable.map((n) => (
                    <button type="button" key={n} onClick={() => insert(n, photos.length)} title={`Add to ${label}`}>
                      <img src={`/files/${n}`} alt="" loading="lazy" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          <div className="row">
            {!isMain && colours.length > 1 && photos.length > 1 && (
              <button type="button" className="secondary" onClick={copyToAll} disabled={pending} title="Each colour keeps its own main photo">Use these photos for every colour</button>
            )}
            {custom && <button type="button" className="linklike" onClick={() => save(Object.fromEntries(Object.entries(map).filter(([k]) => k !== current)), `${current}: back to its own photo and the general photos.`)}>Start {current} again</button>}
            <span className={status && !status.ok ? "error" : "ok"}>{pending ? "Saving..." : status?.text}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
