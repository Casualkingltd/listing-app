"use client";
import { useEffect, useRef } from "react";

/** A small menu for the things that are not needed every day. Closes when you press anywhere else. */
export function MoreMenu({ label = "More", children }: { label?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: Event) => {
      if (ref.current && (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current.contains(e.target as Node))) ref.current.open = false;
    };
    document.addEventListener("click", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("click", close);
      document.removeEventListener("keydown", close);
    };
  }, []);
  return (
    <details className="more-menu" ref={ref}>
      <summary className="button secondary">{label} ▾</summary>
      <div className="more-box">{children}</div>
    </details>
  );
}
