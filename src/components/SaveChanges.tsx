"use client";
import { useEffect } from "react";
import { useFormStatus } from "react-dom";

/**
 * The Save button of a form that knows when it has changes: bright amber "Save changes" while
 * something is not saved, calm grey "Saved" when there is nothing to save.
 * Leaving the page with changes not saved asks first.
 */
export function SaveChanges({ dirty, label = "Save changes", pending = "Saving...", onClickCapture }: { dirty: boolean; label?: string; pending?: string; onClickCapture?: () => void }) {
  const s = useFormStatus();
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  if (s.pending) return <button type="submit" disabled className="save-dirty">{pending}</button>;
  return dirty ? (
    <span onClickCapture={onClickCapture}>
      <button type="submit" className="save-dirty">● {label}</button>
    </span>
  ) : (
    <button type="submit" disabled className="save-clean" title="Nothing to save">✓ Saved</button>
  );
}
