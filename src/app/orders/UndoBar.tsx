"use client";

import { useCallback, useEffect, useTransition } from "react";
import { useRouter } from "next/navigation";
import { undoAction } from "../order-actions";

/** Undo and Redo for order actions. Also Ctrl+Z, and Ctrl+Y or Ctrl+Shift+Z. */
export function UndoBar({ undo, redo }: { undo: string | null; redo: string | null }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const step = useCallback(
    (dir: "undo" | "redo") =>
      start(async () => {
        const r = await undoAction(dir);
        window.dispatchEvent(new CustomEvent("order-toast", { detail: r }));
        router.refresh();
      }),
    [router],
  );
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [contenteditable=true]")) return;
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey && undo) { e.preventDefault(); step("undo"); }
      else if ((k === "y" || (k === "z" && e.shiftKey)) && redo) { e.preventDefault(); step("redo"); }
    };
    const fromToast = () => step("undo");
    window.addEventListener("keydown", key);
    window.addEventListener("order-undo", fromToast);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("order-undo", fromToast);
    };
  }, [undo, redo, step]);
  return (
    <div className="seg undo-bar" role="group" aria-label="Undo and redo">
      <button type="button" disabled={!undo || pending} onClick={() => step("undo")} title={undo ? `Undo: ${undo} (Ctrl+Z)` : "Nothing to undo"}>
        ↶ Undo
      </button>
      <button type="button" disabled={!redo || pending} onClick={() => step("redo")} title={redo ? `Redo: ${redo} (Ctrl+Y)` : "Nothing to redo"}>
        Redo ↷
      </button>
    </div>
  );
}
