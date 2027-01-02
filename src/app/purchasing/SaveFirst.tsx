"use client";
import { useState } from "react";

/** Around an order's items, or its message, and its send buttons: after something is typed, nothing is sent until it is saved. */
export function SaveFirst({ children, what = "order" }: { children: React.ReactNode; what?: "order" | "message" }) {
  const [changed, setChanged] = useState(false);
  const [stopped, setStopped] = useState(false);
  return (
    <div
      onInput={(e) => {
        const t = e.target as HTMLInputElement;
        if (/^(qty_|add_|subject$|message$)/.test(t.name ?? "")) setChanged(true);
      }}
      onSubmit={() => {
        setChanged(false);
        setStopped(false);
      }}
      onClickCapture={(e) => {
        const t = e.target as HTMLElement;
        if (!changed || !t.closest("[data-send] button, a[data-send]")) return;
        e.preventDefault();
        e.stopPropagation();
        setStopped(true);
      }}
    >
      {stopped && <p className="warn" role="alert">You changed this {what}. Press Save changes first, then send it.</p>}
      {children}
    </div>
  );
}
