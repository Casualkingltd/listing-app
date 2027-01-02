"use client";
import { useState, useTransition } from "react";

export type Via = "whatsapp" | "email" | "both";

/** WhatsApp, email or both: shows the messages that go, with the send button under them. The choice is kept for the supplier. */
export function SendBy({ start, can, save, email, whatsapp, words, send, note, title, failed }: {
  start: Via;
  can: Record<Via, boolean>;
  save: (via: Via) => Promise<void>;
  email: React.ReactNode;
  whatsapp: React.ReactNode;
  words: React.ReactNode;
  title: [string, string];
  failed: string;
  send: Record<Via, React.ReactNode>;
  note?: React.ReactNode;
}) {
  const [via, setVia] = useState(start);
  const [, run] = useTransition();
  return (
    <>
      <h2 className="po-step">{title[0]}</h2>
      <fieldset className="card send-by">
        <legend>Send by</legend>
        {(["whatsapp", "email", "both"] as const).map((v) => (
          <label key={v} className={can[v] ? "" : "muted"}>
            <input type="radio" name="via" checked={via === v} disabled={!can[v]} onChange={() => { setVia(v); run(() => save(v)); }} />
            {{ whatsapp: "WhatsApp", email: "Email", both: "Both" }[v]}
          </label>
        ))}
        {note}
      </fieldset>
      {via !== "whatsapp" && email}
      {via !== "email" && whatsapp}
      {words}
      <h2 className="po-step">{title[1]}</h2>
      <div className="card spread send-now" data-send>
        {failed ? <span className="error">{failed}</span> : <span className="muted">Nothing is sent until you press send.</span>}
        {send[via]}
      </div>
    </>
  );
}
