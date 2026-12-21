"use client";
import { useEffect } from "react";

// Keeps what was typed in a form when you leave the page and come back. Saved in this
// browser only. Files cannot be kept (browsers do not allow it), so photos are re-added.

const setNative = (el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, v: string) => {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, v);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
};

export function clearFormMemory(key: string) {
  try {
    localStorage.removeItem(`form:${key}`);
  } catch {
    /* storage off */
  }
}

/**
 * Marks the form as sent: the next time the page opens, in this tab or any other, it starts empty. Undo with
 * formNotSent if sending failed. Kept in localStorage so a new tab does not bring back the last product.
 */
export const markFormSent = (key: string) => {
  try {
    localStorage.setItem(`sent:${key}`, "1");
  } catch {}
};
export const formNotSent = (key: string) => {
  try {
    localStorage.removeItem(`sent:${key}`);
    sessionStorage.removeItem(`sent:${key}`);
  } catch {}
};
export const wasFormSent = (key: string) => {
  try {
    return localStorage.getItem(`sent:${key}`) === "1" || sessionStorage.getItem(`sent:${key}`) === "1";
  } catch {
    return false;
  }
};

export function FormMemory({ form, storageKey, skip = [], extraKeys = [] }: { form: string; storageKey: string; skip?: string[]; extraKeys?: string[] }) {
  useEffect(() => {
    // After a successful send, start empty (and forget the extra saved parts too).
    if (wasFormSent(storageKey)) {
      formNotSent(storageKey);
      [storageKey, ...extraKeys].forEach(clearFormMemory);
      return;
    }
    const el = document.querySelector(form) as HTMLFormElement | null;
    if (!el) return;
    const K = `form:${storageKey}`;
    const fields = () =>
      [...el.querySelectorAll("input[name], select[name], textarea[name]")].filter((x) => {
        const i = x as HTMLInputElement;
        return i.type !== "file" && i.type !== "hidden" && !skip.includes(i.name);
      }) as (HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement)[];

    // Restore, then save on every change.
    let saved: Record<string, string | string[]> = {};
    try {
      saved = JSON.parse(localStorage.getItem(K) || "{}");
    } catch {
      saved = {};
    }
    const restore = () => {
      for (const f of fields()) {
        if (!(f.name in saved)) continue;
        const v = saved[f.name];
        if (f instanceof HTMLInputElement && (f.type === "checkbox" || f.type === "radio")) {
          const want = Array.isArray(v) ? v.includes(f.value) : v === f.value || v === "on";
          if (f.checked !== want) f.click();
        } else if (typeof v === "string" && f.value !== v) setNative(f, v);
      }
    };
    // Twice: some boxes only appear after an earlier choice (e.g. the variation type).
    const t1 = setTimeout(restore, 50);
    const t2 = setTimeout(restore, 400);

    const save = () => {
      const out: Record<string, string | string[]> = {};
      for (const f of fields()) {
        if (f instanceof HTMLInputElement && f.type === "checkbox") {
          const all = el.querySelectorAll(`input[type=checkbox][name="${CSS.escape(f.name)}"]`);
          if (all.length > 1) {
            out[f.name] = ((out[f.name] as string[]) ?? []).concat(f.checked ? [f.value] : []);
          } else out[f.name] = f.checked ? "on" : "";
        } else if (f instanceof HTMLInputElement && f.type === "radio") {
          if (f.checked) out[f.name] = f.value;
        } else out[f.name] = f.value;
      }
      try {
        localStorage.setItem(K, JSON.stringify(out));
      } catch {
        /* storage full or off */
      }
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(save, 250);
    };
    const start = setTimeout(() => {
      el.addEventListener("input", later);
      el.addEventListener("change", later);
    }, 500);
    return () => {
      [t1, t2, start, timer].forEach((t) => clearTimeout(t));
      el.removeEventListener("input", later);
      el.removeEventListener("change", later);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}
