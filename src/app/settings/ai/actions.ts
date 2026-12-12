"use server";
import Anthropic from "@anthropic-ai/sdk";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/users";
import { aiKey, saveAiKey } from "@/lib/aiKey";

const back = (q: Record<string, string>) => redirect("/settings/ai?" + new URLSearchParams(q).toString());

async function test(): Promise<string> {
  const client = new Anthropic({ apiKey: aiKey() });
  await client.messages.create({ model: process.env.AI_MODEL || "claude-opus-5-5", max_tokens: 5, messages: [{ role: "user", content: "Say OK" }] });
  return "The AI key works.";
}

const why = (e: unknown) => {
  const m = e instanceof Error ? e.message : String(e);
  if (/credit balance|billing/i.test(m)) return "the key is fine but the Anthropic account has no credit. Add some under Billing on console.anthropic.com.";
  if (/401|invalid x-api-key|authentication/i.test(m)) return "Anthropic did not accept this key. Copy it again from console.anthropic.com → API Keys.";
  return m.slice(0, 200);
};

export async function saveAiKeyAction(f: FormData) {
  await requireAdmin();
  const k = String(f.get("key") ?? "").trim();
  if (k) saveAiKey(k);
  let ok = "";
  try {
    ok = await test();
  } catch (e) {
    back({ err: why(e) });
  }
  back({ ok });
}
