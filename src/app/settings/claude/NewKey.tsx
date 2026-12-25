"use client";
import { useActionState } from "react";
import { SubmitButton } from "@/components/SubmitButton";
import { makeClaudeKeyAction } from "./actions";

/** Makes the key and shows it here once, with a Copy button. */
export function NewKey({ replaces }: { replaces: boolean }) {
  const [made, action] = useActionState<{ key: string } | null>(makeClaudeKeyAction, null);
  if (made)
    return (
      <div className="card stack">
        <strong>Copy this key now. It is not shown again.</strong>
        <input readOnly value={made.key} onFocus={(e) => e.currentTarget.select()} aria-label="New key" />
        <div><button type="button" onClick={() => navigator.clipboard.writeText(made.key)}>Copy key</button></div>
        <span className="hint">Save it in your Claude project&apos;s settings only. Never paste it in a chat, an email or a document.</span>
      </div>
    );
  return (
    <form action={action}>
      <SubmitButton pending="Making the key...">{replaces ? "Make a new key (the old one stops working)" : "Make a key"}</SubmitButton>
    </form>
  );
}
