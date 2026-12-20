"use client";
import Link from "next/link";
import { useEffect, useState } from "react";

type Item = { href: string; label: string; todo?: string; current?: boolean; step?: number };

/** The product's tab row on pages outside the product page (the A+ builder): every link goes straight to
 *  that tab. A dot marks a tab that is not complete; the current tab says "not saved" while its form has typed changes. */
export function ProductNav({ items }: { items: Item[] }) {
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    const tracked = (e: Event) => !!(e.target as HTMLElement | null)?.closest("form[data-track]");
    const onInput = (e: Event) => tracked(e) && setDirty(true);
    const onSubmit = (e: Event) => tracked(e) && setDirty(false);
    document.addEventListener("input", onInput, true);
    document.addEventListener("change", onInput, true);
    document.addEventListener("submit", onSubmit, true);
    return () => {
      document.removeEventListener("input", onInput, true);
      document.removeEventListener("change", onInput, true);
      document.removeEventListener("submit", onSubmit, true);
    };
  }, []);
  return (
    <nav className="ptabs" aria-label="Product pages">
      {items.map((t) => {
        const unsaved = t.current && dirty;
        return (
          <Link
            key={t.href}
            href={t.href}
            className={[t.current ? "active" : "", unsaved ? "unsaved" : t.todo ? "todo" : ""].join(" ").trim()}
            aria-current={t.current ? "page" : undefined}
            title={unsaved ? "Changes not saved yet" : t.todo || undefined}
          >
            {t.step != null && <span className="ptab-step">{t.step}</span>}
            {t.label}
            {unsaved ? <span className="ptab-flag">not saved</span> : t.todo ? <span className="ptab-dot" aria-label={t.todo} /> : null}
          </Link>
        );
      })}
    </nav>
  );
}
