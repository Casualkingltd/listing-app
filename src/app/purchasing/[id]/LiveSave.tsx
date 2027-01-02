"use client";
import { useRef, useState, useTransition } from "react";

type Save = (f: FormData) => Promise<string | null>;
const FIELDS = /^(qty_\d+|subject|message)$/;

/** Around a purchase order's items, message and send button. A quantity, or the words of the message, is saved as soon as you leave
 *  it, and the message below is made again. Nothing can be sent in between, so what goes is always what is shown. */
export function LiveSave({ items, words, children }: { items: Save; words: Save; children: React.ReactNode }) {
  const [saving, start] = useTransition();
  const [note, setNote] = useState("");
  const typed = useRef<string | null>(null); // the field being typed in
  const busy = useRef(0);
  const box = useRef<HTMLDivElement>(null);

  const save = (t: HTMLInputElement) => {
    typed.current = null;
    if (t.value.trim() === "" && t.type === "number") t.value = t.defaultValue;
    if (t.value === t.defaultValue || !t.form) return;
    const quantity = t.name.startsWith("qty_");
    const f = new FormData(t.form);
    busy.current++;
    setNote("");
    start(async () => {
      try {
        const wrong = await (quantity ? items : words)(f);
        if (quantity) t.value = t.defaultValue; // the saved number comes with the page
        if (wrong) setNote(wrong);
      } catch {
        setNote("That was not saved. Check your connection, then load the page again.");
      } finally {
        busy.current--;
      }
    });
  };
  return (
    <div
      ref={box}
      className={saving ? "live-saving" : undefined}
      aria-busy={saving}
      onInput={(e) => {
        const t = e.target as HTMLInputElement;
        if (FIELDS.test(t.name ?? "")) typed.current = t.name;
      }}
      onBlur={(e) => {
        const t = e.target as unknown as HTMLInputElement;
        if (typed.current && t.name === typed.current) save(t);
      }}
      onKeyDown={(e) => {
        const t = e.target as HTMLInputElement;
        if (e.key !== "Enter" || t.tagName !== "INPUT" || !FIELDS.test(t.name ?? "")) return;
        e.preventDefault();
        t.blur();
      }}
      onClickCapture={(e) => {
        if (!(e.target as HTMLElement).closest("[data-send] button")) return;
        const adding = box.current?.querySelector<HTMLInputElement>("input[name=add_item]")?.value.trim();
        const stop = busy.current || saving || (typed.current && (document.activeElement as HTMLInputElement | null)?.name === typed.current) ? "The message was just changed. Check it, then press send." : adding ? "You typed an item but did not add it. Press Add item, or clear it, then send." : "";
        if (stop) {
          e.preventDefault();
          e.stopPropagation();
        }
        setNote(stop);
      }}
    >
      {children}
      {note && <p className="warn live-note" role="alert">{note}</p>}
    </div>
  );
}
