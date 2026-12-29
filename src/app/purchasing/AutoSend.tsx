"use client";
import { useTransition } from "react";
import { setAutoSendAction } from "@/app/workflow-actions";

/** Auto / Manual for one supplier. Saved when pressed; times being typed in the same table are left as they are. */
export function AutoSend({ id, name, on }: { id: number; name: string; on: boolean }) {
  const [busy, start] = useTransition();
  const set = (v: boolean) => v !== on && start(() => setAutoSendAction(id, v));
  return (
    <div className="seg" role="group" aria-label={`Sending orders to ${name}`}>
      <button type="button" className="auto" aria-pressed={on} disabled={busy} onClick={() => set(true)}>Auto</button>
      <button type="button" aria-pressed={!on} disabled={busy} onClick={() => set(false)}>Manual</button>
    </div>
  );
}
