"use server";
import { redirect } from "next/navigation";
import { audit } from "@/lib/audit";
import { makeClaudeKey, removeClaudeKey, setClaudePublish } from "@/lib/claudeKey";
import { requireAdmin } from "@/lib/users";

/** Makes a key and gives it back to the page, once. It never goes in an address or a log. */
export async function makeClaudeKeyAction(): Promise<{ key: string }> {
  const u = await requireAdmin();
  const key = makeClaudeKey(u.id);
  await audit("claude_key_made", u);
  return { key };
}

export async function removeClaudeKeyAction() {
  const u = await requireAdmin();
  removeClaudeKey();
  await audit("claude_key_removed", u);
  redirect("/settings/claude");
}

export async function setClaudePublishAction(f: FormData) {
  const u = await requireAdmin();
  const on = f.get("publish") === "1";
  setClaudePublish(on);
  await audit("claude_publish_changed", u, on ? "Drafts and publishing" : "Drafts only");
  redirect("/settings/claude?saved=1");
}
