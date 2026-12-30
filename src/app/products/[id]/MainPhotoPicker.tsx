"use client";

import { useEffect, useState, useTransition } from "react";
import { setChannelMainAction, setChannelOrderAction, setPhotoOnAmazonAction } from "@/app/product-actions";

type Row = { key: string; label: string; images: string[] };

/** Picks a photo name out of whatever was dragged: our own data, or the URL of any photo on the page. */
function photoFromDrop(e: React.DragEvent, known: string[]): string | null {
  const own = e.dataTransfer.getData("application/x-listflow-photo");
  if (own && known.includes(own)) return own;
  const raw = e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain") || "";
  for (const line of raw.split(/\s+/)) {
    const name = decodeURIComponent(line.split("?")[0].split("#")[0].split("/").pop() || "");
    if (known.includes(name)) return name;
  }
  // Some browsers only pass HTML when an image is dragged.
  const html = e.dataTransfer.getData("text/html");
  const src = html.match(/src="([^"]+)"/)?.[1];
  if (src) {
    const name = decodeURIComponent(src.split("?")[0].split("/").pop() || "");
    if (known.includes(name)) return name;
  }
  return null;
}

export function MainPhotoPicker({ productId, sku, images, rows, mains: initial, mode, offAmazon }: { productId: number; sku: string; images: string[]; rows: Row[]; mains: Record<string, string>; mode: string; offAmazon: Record<string, string> }) {
  const [mains, setMains] = useState<Record<string, string>>(initial);
  const [over, setOver] = useState<string | null>(null);
  const [status, setStatus] = useState<string>("");
  const [pending, start] = useTransition();
  // A photo being dragged along its channel's row, and the row's order while it moves.
  const [drag, setDrag] = useState<{ row: string; img: string; list: string[]; from: string[] } | null>(null);
  // Orders just dragged, shown until the saved page comes back.
  const [local, setLocal] = useState<Record<string, string[]>>({});
  const [lastOrder, setLastOrder] = useState<{ row: string; order: string[] } | null>(null);
  const rowsSig = JSON.stringify(rows.map((r) => r.images));
  useEffect(() => setLocal({}), [rowsSig]);

  const save = (next: Record<string, string>, note: string) => {
    setMains(next);
    const f = new FormData();
    f.set("id", String(productId));
    for (const [k, v] of Object.entries(next)) if (v) f.set(`main_${k}`, v);
    start(async () => {
      try {
        await setChannelMainAction(f);
        setStatus(note);
      } catch {
        setStatus("Could not save. Please try again.");
      }
    });
  };

  const saveOrder = (keys: string[], order: string[], note: string) => {
    start(async () => {
      try {
        await setChannelOrderAction(productId, keys, order);
        setStatus(note);
      } catch {
        setStatus("Could not save. Please try again.");
      }
    });
  };

  const onAmazon = (img: string, on: boolean) =>
    start(async () => {
      try {
        await setPhotoOnAmazonAction(productId, img, on);
        setStatus(`Photo ${images.indexOf(img) + 1} is ${on ? "back on" : "left off"} Amazon. Press Update on a live Amazon listing to send it.`);
      } catch {
        setStatus("Could not save. Please try again.");
      }
    });

  const finishDrag = () => {
    if (!drag) return;
    const { row, list, from } = drag;
    setDrag(null);
    if (list.join("|") === from.join("|")) return;
    const order = [mainOf(row), ...list].filter(Boolean) as string[];
    const label = rows.find((r) => r.key === row)?.label ?? row;
    setLocal((l) => ({ ...l, [row]: list }));
    setLastOrder({ row, order });
    saveOrder([row], order, `Photo order saved on ${label}.`);
  };

  const mainOf = (key: string) => {
    const own = rows.find((r) => r.key === key)?.images ?? images;
    return mains[key] && own.includes(mains[key]) ? mains[key] : own[0];
  };
  const allSame = rows.length > 0 && rows.every((r) => mainOf(r.key) === mainOf(rows[0].key));

  const dropProps = (target: string) => ({
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = drag ? "move" : "copy";
      if (over !== target) setOver(target);
    },
    onDragLeave: () => setOver((o) => (o === target ? null : o)),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      setOver(null);
      const name = photoFromDrop(e, images);
      if (!name) {
        setStatus("Drag one of this product's photos onto the box.");
        return;
      }
      const n = images.indexOf(name) + 1;
      if (target === "*") {
        save(Object.fromEntries(rows.map((r) => [r.key, name])), `Photo ${n} is now the main image on every channel.`);
      } else {
        const label = rows.find((r) => r.key === target)?.label ?? target;
        save({ ...mains, [target]: name }, `Photo ${n} is now the main image on ${label}.`);
      }
    },
  });

  const box = (target: string, img: string | undefined, big = false) => {
    const size = big ? 140 : 96;
    return (
      <div
        {...dropProps(target)}
        className={`main-drop${over === target ? " over" : ""}`}
        style={{ width: size, height: size + 22 }}
        title="Drag any photo here to make it the main image"
      >
        <span className="main-drop-label">Main image</span>
        {img ? <img src={`/files/${img}`} alt="" draggable={false} /> : <span className="hint">Drop a photo</span>}
      </div>
    );
  };

  const thumb = (rowKey: string, img: string, list: string[]) => (
    <a
      key={img}
      href={`/files/${rowKey}/${img}`}
      target="_blank"
      download={`${sku}-${rowKey}-${images.indexOf(img) + 1}.jpg`}
      draggable
      className={`photo-thumb${drag?.row === rowKey && drag.img === img ? " dragging" : ""}`}
      onDragStart={(e) => {
        e.dataTransfer.setData("application/x-listflow-photo", img);
        e.dataTransfer.setData("text/plain", img);
        e.dataTransfer.effectAllowed = "copyMove";
        setDrag({ row: rowKey, img, list, from: list });
      }}
      onDragOver={(e) => {
        if (!drag || drag.row !== rowKey) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        if (drag.img === img) return;
        // Moving over a photo puts the dragged one in its place; the others shift along.
        const next = drag.list.filter((i) => i !== drag.img);
        const at = drag.list.indexOf(img);
        next.splice(at, 0, drag.img);
        if (next.join("|") !== drag.list.join("|")) setDrag({ ...drag, list: next });
      }}
      onDrop={(e) => {
        // The order is saved when the drag ends, just below.
        if (drag && drag.row === rowKey) e.preventDefault();
      }}
      onDragEnd={finishDrag}
      title={`Photo ${images.indexOf(img) + 1}: drag left or right to change the order, drag onto a Main image box, or click to download`}
    >
      <img src={`/files/${rowKey}/${img}?m=${mode}`} alt="" loading="lazy" draggable={false} style={{ width: 80, height: 80, objectFit: "contain", background: "#fff", cursor: "grab" }} />
    </a>
  );

  return (
    <div className="stack">
      <div className="row" style={{ alignItems: "center", gap: 14, flexWrap: "nowrap" }}>
        {box("*", allSame ? mainOf(rows[0]?.key) : undefined, true)}
        <div className="stack" style={{ gap: 4, flex: 1, minWidth: 0 }}>
          <strong>Main image for every channel</strong>
          <span className="hint">Drag any photo from above onto this box to use it as the first photo everywhere. To use a different one on one channel, drag it onto that channel&apos;s box below. Drag photos left or right in a row to change their order on that channel.</span>
          <span className={status.startsWith("Could not") || status.startsWith("Drag") ? "error" : "ok"} style={{ minHeight: 20 }}>
            {pending ? "Saving..." : status}
            {!pending && lastOrder && status.startsWith("Photo order saved on") && rows.length > 1 && (
              <button
                type="button"
                className="secondary"
                style={{ marginLeft: 10, padding: "2px 10px" }}
                onClick={() => {
                  const { order, row } = lastOrder;
                  setLastOrder(null);
                  setLocal(Object.fromEntries(rows.filter((r) => r.key !== row).map((r) => {
                    const m = mainOf(r.key);
                    const known = new Set(order);
                    const queue = order.filter((i) => r.images.includes(i));
                    return [r.key, r.images.map((i) => (known.has(i) ? queue.shift()! : i)).filter((i) => i !== m)];
                  })));
                  saveOrder(rows.map((r) => r.key), order, "This photo order is now used on every channel.");
                }}
              >
                Use this order on every channel
              </button>
            )}
          </span>
        </div>
      </div>
      {rows.map((r) => {
        const main = mainOf(r.key);
        const rest = drag?.row === r.key ? drag.list : (local[r.key] ?? r.images.filter((i) => i !== main));
        return (
          <div key={r.key} className="row" style={{ alignItems: "flex-start", gap: 10, marginBottom: 8 }}>
            <span style={{ width: 120, fontWeight: 600, paddingTop: 4 }}>{r.label}</span>
            {box(r.key, main)}
            <div className="stack" style={{ gap: 6 }}>
              <div className="photos">
                {rest.map((img) => r.key !== "amazon" ? thumb(r.key, img, rest) : (
                  <span key={img} className="photo-off">
                    {thumb(r.key, img, rest)}
                    <button type="button" className="linklike" disabled={pending} title="Other channels keep this photo" onClick={() => onAmazon(img, false)}>Leave off</button>
                  </span>
                ))}
              </div>
              {r.key === "amazon" && images.filter((i) => i in offAmazon && !r.images.includes(i)).map((img) => (
                <div key={img} className="row" style={{ gap: 8, alignItems: "center" }}>
                  <img src={`/files/${img}`} alt="" style={{ width: 40, height: 40, objectFit: "contain", opacity: 0.6 }} />
                  <span className="hint">Photo {images.indexOf(img) + 1} is not sent to Amazon. {offAmazon[img]}</span>
                  <button type="button" className="linklike" disabled={pending} onClick={() => onAmazon(img, true)}>Use on Amazon</button>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
