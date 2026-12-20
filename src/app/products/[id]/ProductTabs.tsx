"use client";

import { useEffect, useState, type ReactNode } from "react";

type Tab = { key: string; label: string; badge?: string | number; content: ReactNode };

/**
 * The product page's tabs. Every panel stays on the page (only hidden), so links such as
 * #skus, #variations or #where, and the messages after saving, open the right tab by themselves.
 */
export function ProductTabs({ tabs, storageKey }: { tabs: Tab[]; storageKey: string }) {
  const [active, setActive] = useState(tabs[0].key);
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
        {tabs.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={active === t.key} className={active === t.key ? "active" : ""} onClick={() => pick(t.key)}>
            {t.label}
            {t.badge != null && t.badge !== "" && <span className="ptab-badge">{t.badge}</span>}
          </button>
        ))}
      </div>
      {tabs.map((t) => (
        <div key={t.key} data-tab={t.key} role="tabpanel" hidden={active !== t.key}>
          {t.content}
        </div>
      ))}
    </>
  );
}
