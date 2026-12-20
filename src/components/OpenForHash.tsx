"use client";
import { useEffect } from "react";

/** Opens a folded section when the address points inside it (e.g. #details after saving), then scrolls to it. */
export function OpenForHash() {
  useEffect(() => {
    const open = () => {
      const id = decodeURIComponent(location.hash.slice(1));
      const el = id ? document.getElementById(id) : null;
      let d = el?.closest("details") ?? null;
      if (!el || !d) return;
      while (d) {
        d.open = true;
        d = d.parentElement?.closest("details") ?? null;
      }
      requestAnimationFrame(() => el.scrollIntoView({ block: "start" }));
    };
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, []);
  return null;
}
