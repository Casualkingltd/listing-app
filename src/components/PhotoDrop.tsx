"use client";
import { useEffect, useRef, useState } from "react";

/** Drag photos in or pick them; shows thumbnails and keeps the file input in step for the form. */
export function PhotoDrop({ name = "photos", max = 12 }: { name?: string; max?: number }) {
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [over, setOver] = useState(false);
  const [urls, setUrls] = useState<string[]>([]);

  useEffect(() => {
    const u = files.map((f) => URL.createObjectURL(f));
    setUrls(u);
    if (input.current) {
      const dt = new DataTransfer();
      files.forEach((f) => dt.items.add(f));
      input.current.files = dt.files;
    }
    return () => u.forEach((x) => URL.revokeObjectURL(x));
  }, [files]);

  const add = (list: FileList | null) => {
    if (!list) return;
    const imgs = [...list].filter((f) => f.type.startsWith("image/"));
    setFiles((cur) => [...cur, ...imgs].slice(0, max));
  };
  const move = (i: number, d: number) =>
    setFiles((cur) => {
      const n = [...cur];
      const j = i + d;
      if (j < 0 || j >= n.length) return cur;
      [n[i], n[j]] = [n[j], n[i]];
      return n;
    });

  return (
    <div className="stack">
      <div
        className={`drop-zone ${over ? "over" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}
        onClick={() => document.getElementById("photo-pick")?.click()}
      >
        <strong>Drag photos here</strong>
        <span className="hint">or click to choose them. The first photo is the main one. Up to {max}.</span>
      </div>
      {/* Picker kept apart so choosing again adds to the list instead of replacing it. */}
      <input id="photo-pick" type="file" accept="image/*" multiple style={{ display: "none" }} onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
      <input ref={input} type="file" name={name} multiple style={{ display: "none" }} readOnly />
      {files.length > 0 && (
        <div className="drop-thumbs">
          {files.map((f, i) => (
            <div key={i} className="drop-thumb">
              {urls[i] && <img src={urls[i]} alt="" />}
              {i === 0 && <span className="drop-main">Main</span>}
              <div className="row" style={{ gap: 2, justifyContent: "center" }}>
                <button type="button" className="linklike" onClick={() => move(i, -1)} title="Move left">‹</button>
                <button type="button" className="linklike" onClick={() => setFiles((c) => c.filter((_, k) => k !== i))} title="Remove">×</button>
                <button type="button" className="linklike" onClick={() => move(i, 1)} title="Move right">›</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
