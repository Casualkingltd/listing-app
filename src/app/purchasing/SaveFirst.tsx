"use client";
import { useState } from "react";

/** Around an order's items and its send buttons: after a quantity is typed, nothing is sent until the change is saved. */
export function SaveFirst({ children }: { children: React.ReactNode }) {
  const [changed, setChanged] = useState(false);
  const [stopped, setStopped] = useState(false);
  return (
    <div
      onInput={(e) => {
        const t = e.target as HTMLInputElement;
        if (/^(qty_|add_)/.test(t.name ?? "")) setChanged(true);
      }}
      onSubmit={() => {
        setChanged(false);
        setStopped(false);
      }}
      onClickCapture={(e) => {
        const t = e.target as HTMLElement;
        if (!changed || !t.closest("[data-send] button")) return;
        e.preventDefault();
        e.stopPropagation();
        setStopped(true);
      }}
    >
      {stopped && <p className="warn" role="alert">You changed this order. Press Save changes first, then send it.</p>}
      {children}
    </div>
  );
}
