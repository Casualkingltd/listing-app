"use client";

import { useState, useTransition } from "react";
import { setChannelMainAction } from "@/app/product-actions";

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

export function MainPhotoPicker({ productId, sku, images, rows, mains: initial, mode }: { productId: number; sku: string; images: string[]; rows: Row[]; mains: Record<string, string>; mode: string }) {
  const [mains, setMains] = useState<Record<string, string>>(initial);
  const [over, setOver] = useState<string | null>(null);
  const [status, setStatus] = useState<string>("");
  const [pending, start] = useTransition();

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

  const mainOf = (key: string) => {
    const own = rows.find((r) => r.key === key)?.images ?? images;
    return mains[key] && own.includes(mains[key]) ? mains[key] : own[0];
  };
  const allSame = rows.length > 0 && rows.every((r) => mainOf(r.key) === mainOf(rows[0].key));

  const dropProps = (target: string) => ({
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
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

  const thumb = (rowKey: string, img: string) => (
    <a
      key={img}
      href={`/files/${rowKey}/${img}`}
      target="_blank"
      download={`${sku}-${rowKey}-${images.indexOf(img) + 1}.jpg`}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("application/x-listflow-photo", img);
        e.dataTransfer.setData("text/plain", img);
        e.dataTransfer.effectAllowed = "copy";
      }}
      title={`Photo ${images.indexOf(img) + 1}: drag onto a Main image box, or click to download`}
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
          <span className="hint">Drag any photo from above onto this box to use it as the first photo everywhere. To use a different one on one channel, drag it onto that channel&apos;s box below.</span>
          <span className={status.startsWith("Could not") || status.startsWith("Drag") ? "error" : "ok"} style={{ minHeight: 20 }}>
            {pending ? "Saving..." : status}
          </span>
        </div>
      </div>
      {rows.map((r) => {
        const main = mainOf(r.key);
        const rest = r.images.filter((i) => i !== main);
        return (
          <div key={r.key} className="row" style={{ alignItems: "flex-start", gap: 10, marginBottom: 8 }}>
            <span style={{ width: 120, fontWeight: 600, paddingTop: 4 }}>{r.label}</span>
            {box(r.key, main)}
            <div className="photos">{rest.map((img) => thumb(r.key, img))}</div>
          </div>
        );
      })}
    </div>
  );
}
