"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";

type Tab = { key: string; label: string; badge?: string | number; content: ReactNode; todo?: string };

/**
 * The product page's tabs. Every panel stays on the page (only hidden), so links such as
 * #skus, #variations or #where, and the messages after saving, open the right tab by themselves.
 */
export function ProductTabs({ tabs: given, storageKey, links = [], order, initial }: { tabs: Tab[]; storageKey: string; links?: { href: string; label: string }[]; order?: string[]; initial?: string }) {
  // Tabs are shown in workflow order (the steps from adding a product to publishing it).
  const tabs = order ? [...given].sort((a, b) => rank(order, a.key) - rank(order, b.key)) : given;
  const [active, setActive] = useState(initial && tabs.some((t) => t.key === initial) ? initial : tabs[0].key);
  const dirty = useDirtyPanels();
  const keys = tabs.map((t) => t.key).join(",");

  useEffect(() => {
    const fromHash = () => {
      const id = decodeURIComponent(location.hash.slice(1));
      // "#tab-photos" opens that tab: used by the tab links on the A+ builder.
      const direct = id.startsWith("tab-") ? id.slice(4) : "";
      if (direct && tabs.some((t) => t.key === direct)) {
        setActive(direct);
        sessionStorage.setItem(storageKey, direct);
        window.scrollTo({ top: 0 });
        return true;
      }
      const el = id ? document.getElementById(id) : null;
      const panel = el?.closest<HTMLElement>("[data-tab]");
      if (panel?.dataset.tab) {
        setActive(panel.dataset.tab);
        requestAnimationFrame(() => el?.scrollIntoView({ block: "start" }));
        return true;
      }
      return false;
    };
    if (!fromHash()) {
      const saved = sessionStorage.getItem(storageKey);
      if (saved && tabs.some((t) => t.key === saved)) setActive(saved);
    }
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, [storageKey, keys]);

  const pick = (k: string) => {
    setActive(k);
    sessionStorage.setItem(storageKey, k);
  };

  return (
    <>
      <div className="ptabs" role="tablist">
        {tabs.map((t, i) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={active === t.key}
            className={[active === t.key ? "active" : "", dirty.has(t.key) ? "unsaved" : t.todo ? "todo" : ""].join(" ").trim()}
            title={dirty.has(t.key) ? "Changes not saved yet" : t.todo || "Complete"}
            onClick={() => pick(t.key)}
          >
            <span className="ptab-step">{i + 1}</span>
            {t.label}
            {dirty.has(t.key) ? <span className="ptab-flag">not saved</span> : t.todo ? <span className="ptab-dot" aria-label={t.todo} /> : null}
            {t.badge != null && t.badge !== "" && <span className="ptab-badge">{t.badge}</span>}
          </button>
        ))}
        {links.map((l) => <Link key={l.href} href={l.href}>{l.label}</Link>)}
      </div>
      {tabs.map((t) => (
        <div key={t.key} data-tab={t.key} role="tabpanel" hidden={active !== t.key}>
          {t.content}
        </div>
      ))}
    </>
  );
}

/** Which tab panels have typed changes that are not saved yet: any typing in a panel's form marks it, sending the form clears it. */
function useDirtyPanels() {
  const [dirty, setDirty] = useState<Set<string>>(new Set());
  useEffect(() => {
    const keyOf = (e: Event) => (e.target as HTMLElement | null)?.closest<HTMLElement>("[data-tab]")?.dataset.tab;
    const onInput = (e: Event) => {
      const k = keyOf(e);
      if (k && (e.target as HTMLElement).closest("form")) setDirty((d) => (d.has(k) ? d : new Set(d).add(k)));
    };
    const onSubmit = (e: Event) => {
      const k = keyOf(e);
      if (k) setDirty((d) => { const n = new Set(d); n.delete(k); return n; });
    };
    document.addEventListener("input", onInput, true);
    document.addEventListener("change", onInput, true);
    document.addEventListener("submit", onSubmit, true);
    return () => {
      document.removeEventListener("input", onInput, true);
      document.removeEventListener("change", onInput, true);
      document.removeEventListener("submit", onSubmit, true);
    };
  }, []);
  return dirty;
}

const rank = (order: string[], k: string) => (order.indexOf(k) < 0 ? order.length : order.indexOf(k));
