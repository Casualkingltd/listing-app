"use client";
import { useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { parseFix } from "@/lib/aplus/fix";

/** The bar that stays at the bottom of the A+ editor: one button saves every banner and the Brand Story,
 *  and the text says plainly whether everything is saved, still being made, or has unsaved edits. */
type Todo = { id: string; label: string; why: string; bad: boolean };

export function AplusSaveBar({ busy, gemini, error, todo, productId }: { busy: boolean; gemini: boolean; error: string | null; todo: Todo[]; productId: number }) {
  const fix = error ? parseFix(error, productId) : null;
  const ref = useRef<HTMLDivElement>(null);
  const [dirty, setDirty] = useState(false);
  const [justDone, setJustDone] = useState(false);
  const wasBusy = useRef(busy);
  const s = useFormStatus();

  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return;
    const mark = () => setDirty(true);
    const clear = () => setDirty(false);
    form.addEventListener("input", mark);
    form.addEventListener("change", mark);
    form.addEventListener("submit", clear);
    return () => {
      form.removeEventListener("input", mark);
      form.removeEventListener("change", mark);
      form.removeEventListener("submit", clear);
    };
  }, []);

  // Warn before leaving the page with edits that are not saved.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    // Links inside ListFlow change the page without a reload, so ask on those too.
    const onLink = (e: MouseEvent) => {
      const a = (e.target as HTMLElement | null)?.closest("a[href]") as HTMLAnchorElement | null;
      if (!a || a.getAttribute("href")?.startsWith("#")) return;
      if (!window.confirm("You have A+ changes that are not saved. Leave without saving?")) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", onLink, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", onLink, true);
    };
  }, [dirty]);

  useEffect(() => {
    if (wasBusy.current && !busy) setJustDone(true);
    if (busy) setJustDone(false);
    wasBusy.current = busy;
  }, [busy]);

  let state: "saving" | "dirty" | "error" | "todo" | "done";
  let text: string;
  let list: Todo[] = [];
  if (s.pending) {
    state = "saving";
    text = "Saving...";
  } else if (dirty) {
    state = "dirty";
    text = "You have changes that are not saved yet. Press Save all changes before sending to Amazon.";
  } else if (busy) {
    state = "saving";
    text = gemini ? "Saved. Gemini is remaking the banners you changed (about a minute each). Wait for the next message before sending." : "Saved. Drawing the pictures...";
  } else if (error || todo.some((t) => t.bad)) {
    state = "error";
    text = todo.some((t) => t.bad) ? "Saved, but some pictures could not be made:" : `The last step did not finish: ${fix?.text ?? ""}`;
    list = todo;
  } else if (todo.length) {
    state = "todo";
    text = "Saved. Still to do before sending:";
    list = todo;
  } else {
    state = "done";
    text = justDone ? "Done: everything is saved and the banners are ready. You can send to Amazon now." : "Everything is saved. You can send to Amazon.";
  }

  return (
    <div ref={ref} className={`ap-savebar ap-savebar-${state}`} role="status" aria-live="polite">
      <div className="ap-savebar-text">
        <span>{text}</span>
        {list.length > 0 && (
          <ul>
            {list.map((t, i) => (
              <li key={i}><a href={`#${t.id}`}>{t.label}</a>: {t.why}</li>
            ))}
          </ul>
        )}
      </div>
      <div className="spread" style={{ justifyContent: "flex-end", gap: 8 }}>
        {state === "done" && <a className="button secondary" href="#amazon">Go to Send</a>}
        {(state === "todo" || state === "error") && list[0] && <a className="button secondary" href={`#${list[0].id}`}>Show me</a>}
        {state === "error" && !list[0] && fix?.href && <a className="button secondary" href={fix.href}>{fix.label} →</a>}
        <button type="submit" disabled={s.pending}>{s.pending ? "Saving..." : "Save all changes"}</button>
      </div>
    </div>
  );
}
