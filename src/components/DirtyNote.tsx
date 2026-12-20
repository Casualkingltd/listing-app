"use client";
import { useEffect, useState } from "react";

/** Shows a "not saved yet" note once anything in the given form is changed, until it is sent. */
export function DirtyNote({ formId, text }: { formId: string; text: string }) {
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    const f = document.getElementById(formId);
    if (!f) return;
    const on = () => setDirty(true);
    const off = () => setDirty(false);
    f.addEventListener("input", on);
    f.addEventListener("submit", off);
    return () => {
      f.removeEventListener("input", on);
      f.removeEventListener("submit", off);
    };
  }, [formId]);
  return dirty ? <p className="ap-todo-note" style={{ margin: 0 }}><b>Not saved yet.</b> {text}</p> : null;
}
