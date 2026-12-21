"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

// "← Back" and "Next →" at the top of every page, like a browser's own, but only within ListFlow.
// What you type in a form is kept for this tab, and put back when you come back to the page with
// Back or Next (ListFlow's or the browser's). Sending the form forgets it.

const HIST = "lf.hist";
const NAV = "lf.nav";
const DRAFT = "lf.draft:";

type Hist = { list: string[]; idx: number };

const read = (): Hist => {
  try {
    const h = JSON.parse(sessionStorage.getItem(HIST) || "");
    if (Array.isArray(h.list) && typeof h.idx === "number") return h;
  } catch {}
  return { list: [], idx: -1 };
};
const write = (h: Hist) => {
  try {
    sessionStorage.setItem(HIST, JSON.stringify(h));
  } catch {}
};

/** Forms that keep their own entries (Add product) or must never be kept. */
const skipForm = (f: HTMLFormElement) => f.matches(".add-product, [data-no-memory]") || !!f.querySelector("input[type=password]");

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
const fieldsOf = (f: HTMLFormElement) =>
  [...f.querySelectorAll<Field>("input[name], select[name], textarea[name]")].filter((x) => !["file", "hidden", "password", "submit", "button"].includes((x as HTMLInputElement).type));

const formKey = (f: HTMLFormElement) => {
  const forms = [...document.querySelectorAll<HTMLFormElement>("main form")].filter((x) => !skipForm(x));
  return `${DRAFT}${location.pathname}${location.search}#${forms.indexOf(f)}`;
};

const setNative = (el: Field, v: string) => {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, v);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
};

function saveForm(f: HTMLFormElement) {
  const out: Record<string, string[]> = {};
  for (const x of fieldsOf(f)) {
    const i = x as HTMLInputElement;
    const v = i.type === "checkbox" || i.type === "radio" ? (i.checked ? `\u0001${i.value}` : "") : x.value;
    (out[x.name] ??= []).push(v);
  }
  try {
    sessionStorage.setItem(formKey(f), JSON.stringify(out));
  } catch {}
}

function restoreForms() {
  const forms = [...document.querySelectorAll<HTMLFormElement>("main form")].filter((x) => !skipForm(x));
  for (const f of forms) {
    let saved: Record<string, string[]> | null = null;
    try {
      saved = JSON.parse(sessionStorage.getItem(formKey(f)) || "null");
    } catch {}
    if (!saved) continue;
    const seen: Record<string, number> = {};
    for (const x of fieldsOf(f)) {
      const n = (seen[x.name] = (seen[x.name] ?? -1) + 1);
      const v = saved[x.name]?.[n];
      if (v === undefined) continue;
      const i = x as HTMLInputElement;
      if (i.type === "checkbox" || i.type === "radio") {
        const want = v === `\u0001${i.value}`;
        if (i.checked !== want) i.click();
      } else if (x.value !== v) setNative(x, v);
    }
  }
}

export function BackBar() {
  const path = usePathname();
  const search = useSearchParams().toString();
  const router = useRouter();
  const popped = useRef(false);
  const [h, setH] = useState<Hist>({ list: [], idx: -1 });

  // The browser's own Back and Forward buttons.
  useEffect(() => {
    const on = () => {
      popped.current = true;
      // Pages that open differently when come back to (Add product opens the product just made).
      try {
        sessionStorage.setItem("lf.popped", location.pathname);
      } catch {}
    };
    window.addEventListener("popstate", on);
    return () => window.removeEventListener("popstate", on);
  }, []);

  // Keep what is typed; forget it once the form is sent.
  useEffect(() => {
    const keep = (e: Event) => {
      const f = (e.target as Element)?.closest?.("form");
      if (f && f.closest("main") && !skipForm(f)) saveForm(f);
    };
    const sent = (e: Event) => {
      const f = e.target as HTMLFormElement;
      if (f && !skipForm(f)) {
        try {
          sessionStorage.removeItem(formKey(f));
        } catch {}
      }
    };
    document.addEventListener("input", keep, true);
    document.addEventListener("change", keep, true);
    document.addEventListener("submit", sent, true);
    return () => {
      document.removeEventListener("input", keep, true);
      document.removeEventListener("change", keep, true);
      document.removeEventListener("submit", sent, true);
    };
  }, []);

  // Track where we are in this tab's ListFlow pages.
  useEffect(() => {
    const cur = location.pathname + location.search;
    const hist = read();
    let nav = "";
    try {
      nav = sessionStorage.getItem(NAV) || "";
      sessionStorage.removeItem(NAV);
    } catch {}
    const pop = popped.current;
    popped.current = false;
    let returned = false;
    if ((nav === "back" || pop) && hist.list[hist.idx - 1] === cur) {
      hist.idx--;
      returned = true;
    } else if ((nav === "next" || pop) && hist.list[hist.idx + 1] === cur) {
      hist.idx++;
      returned = true;
    } else if (hist.list[hist.idx] !== cur) {
      hist.list = [...hist.list.slice(0, hist.idx + 1), cur].slice(-100);
      hist.idx = hist.list.length - 1;
    } else returned = true; // the same page reloaded
    write(hist);
    setH({ ...hist });
    if (!returned) return;
    // Put the entries back. Twice: some boxes only appear after an earlier choice.
    const t1 = setTimeout(restoreForms, 80);
    const t2 = setTimeout(restoreForms, 500);
    return () => [t1, t2].forEach(clearTimeout);
  }, [path, search]);

  if (path === "/" || path === "/login") return null;
  const up = path.split("/").slice(0, -1).join("/") || "/";
  const canNext = h.idx >= 0 && h.idx < h.list.length - 1;
  const go = (dir: "back" | "next") => {
    try {
      sessionStorage.setItem(NAV, dir);
    } catch {}
    if (dir === "next") router.forward();
    else if (h.idx > 0) router.back();
    else router.push(up);
  };
  return (
    <div className="back-bar">
      <button type="button" className="back-btn" title="Go back to the previous page. What you typed there is kept." onClick={() => go("back")}>
        ← Back
      </button>
      <button type="button" className="back-btn" title={canNext ? "Go forward to the page you came back from. What you typed there is kept." : "Nothing to go forward to yet"} disabled={!canNext} onClick={() => go("next")}>
        Next →
      </button>
    </div>
  );
}
