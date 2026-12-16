"use client";

import { useState, useTransition } from "react";
import { setColourPhotosAction } from "@/app/product-actions";

/** Like eBay's "Add variation photos": each colour gets its own main photo, followed only by the
 *  general photos (infographics etc.). A photo picked for one colour never shows on another colour. */
export function VariationPhotos({ productId, colours, images, initial }: { productId: number; colours: string[]; images: string[]; initial: Record<string, string> }) {
  const [map, setMap] = useState<Record<string, string>>(initial);
  const [current, setCurrent] = useState(colours[0]);
  const [over, setOver] = useState(false);
  const [status, setStatus] = useState("");
  const [pending, start] = useTransition();

  const picked = new Set(Object.values(map).filter((v) => images.includes(v)));
  const general = images.filter((i) => !picked.has(i));
  const num = (img: string) => images.indexOf(img) + 1;

  const save = (next: Record<string, string>, note: string) => {
    setMap(next);
    start(async () => {
      try {
        await setColourPhotosAction(productId, next);
        setStatus(note);
      } catch {
        setStatus("Could not save. Please try again.");
      }
    });
  };

  const nameFrom = (e: React.DragEvent): string | null => {
    const own = e.dataTransfer.getData("application/x-listflow-photo");
    if (own && images.includes(own)) return own;
    const raw = `${e.dataTransfer.getData("text/uri-list")} ${e.dataTransfer.getData("text/plain")} ${e.dataTransfer.getData("text/html").match(/src="([^"]+)"/)?.[1] ?? ""}`;
    for (const part of raw.split(/\s+/)) {
      const n = decodeURIComponent(part.split("?")[0].split("/").pop() || "");
      if (images.includes(n)) return n;
    }
    return null;
  };

  const main = map[current] && images.includes(map[current]) ? map[current] : null;
  const gallery = main ? [main, ...general] : general;

  return (
    <div className="card stack" id="variation-photos">
      <h3 style={{ margin: 0 }}>Variation photos</h3>
      <p className="hint" style={{ margin: 0 }}>
        Pick one photo for each colour: drag it from your photos above onto the Main box. Buyers who choose that colour see its photo first, then only
        the general photos (infographics, size guide). Photos picked for other colours are left out.
      </p>
      <div className="var-photos">
        <div className="var-colours">
          {colours.map((c) => (
            <button key={c} type="button" className={c === current ? "on" : ""} onClick={() => setCurrent(c)}>
              <span>{c}</span>
              <span className="hint">{map[c] && images.includes(map[c]) ? `photo ${num(map[c])} + ${general.length}` : `${general.length} photos`}</span>
            </button>
          ))}
        </div>
        <div className="stack" style={{ gap: 8, minWidth: 0 }}>
          <div className="var-gallery">
            <div
              className={`main-drop var-main${over ? " over" : ""}`}
              onDragOver={(e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = "copy";
                setOver(true);
              }}
              onDragLeave={() => setOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setOver(false);
                const n = nameFrom(e);
                if (!n) return setStatus("Drag one of this product's photos onto the box.");
                save({ ...map, [current]: n }, `${current}: photo ${num(n)} is its main photo.`);
              }}
              title={`Drag the ${current} photo here`}
            >
              <span className="main-drop-label">Main: {current}</span>
              {main ? <img src={`/files/${main}`} alt="" draggable={false} /> : <span className="hint" style={{ textAlign: "center", padding: 8 }}>Drag the {current} photo here</span>}
            </div>
            {general.map((img) => (
              <img
                key={img}
                src={`/files/${img}`}
                alt=""
                title={`Photo ${num(img)}: drag onto the Main box to make it the ${current} photo`}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData("application/x-listflow-photo", img);
                  e.dataTransfer.setData("text/plain", img);
                }}
                className="var-thumb"
              />
            ))}
          </div>
          <div className="row">
            {main && (
              <button type="button" className="linklike" onClick={() => save({ ...Object.fromEntries(Object.entries(map).filter(([k]) => k !== current)) }, `${current}: photo removed.`)}>
                Remove the {current} photo
              </button>
            )}
            <span className="hint">{gallery.length} photos for {current}.</span>
            <span className={/Could not|Drag/.test(status) ? "error" : "ok"}>{pending ? "Saving..." : status}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
