"use client";
import { useCallback, useEffect, useState } from "react";

type View = { list: { src: string; alt: string }[]; at: number };

/**
 * A picture link (an image linking to /files/...) or an image marked data-zoom opens large on the same page instead of a new tab.
 * ← and → (or the side buttons) go through the other pictures of the same box; Esc or a click outside closes.
 * Ctrl/Cmd-click still opens a new tab.
 */
export function ImageZoom() {
  const [view, setView] = useState<View | null>(null);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      const t = e.target as Element | null;
      // A picture link to /files/..., or a thumbnail marked data-zoom (the photos on Add product).
      const a = t?.closest?.("a[href^='/files/']") as HTMLAnchorElement | null;
      const hit = a?.querySelector("img") ? a : t?.closest?.("img[data-zoom]");
      if (!hit) return;
      e.preventDefault();
      const box = hit.closest(".drop-thumbs, .studio-results, .card, fieldset, section, main") ?? document.body;
      const all = [...box.querySelectorAll<HTMLElement>("a[href^='/files/'], img[data-zoom]")].filter((x) => x.tagName === "IMG" || x.querySelector("img"));
      const pic = (x: Element) => (x.tagName === "IMG" ? { src: (x as HTMLImageElement).src, alt: (x as HTMLImageElement).alt } : { src: x.getAttribute("href")!, alt: x.querySelector("img")?.alt ?? "" });
      setView({ list: all.map(pic), at: Math.max(0, all.indexOf(hit as HTMLElement)) });
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  const go = useCallback((d: number) => setView((v) => (v ? { ...v, at: (v.at + d + v.list.length) % v.list.length } : v)), []);
  useEffect(() => {
    if (!view) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setView(null);
      else if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [view, go]);

  if (!view) return null;
  const cur = view.list[view.at];
  const many = view.list.length > 1;
  return (
    <div className="zoom" role="dialog" aria-label="Picture" onClick={(e) => e.target === e.currentTarget && setView(null)}>
      <img src={cur.src} alt={cur.alt} />
      <div className="zoom-bar">
        {cur.alt && <span>{cur.alt}</span>}
        {many && <span>{view.at + 1} of {view.list.length}</span>}
        <a href={cur.src} target="_blank" rel="noreferrer">Open full size</a>
        <button type="button" className="secondary" onClick={() => setView(null)}>Close</button>
      </div>
      {many && <button type="button" className="zoom-nav prev" aria-label="Previous" onClick={() => go(-1)}>‹</button>}
      {many && <button type="button" className="zoom-nav next" aria-label="Next" onClick={() => go(1)}>›</button>}
    </div>
  );
}
