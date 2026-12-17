"use server";
import Anthropic from "@anthropic-ai/sdk";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/users";
import { aiKey, saveAiKey } from "@/lib/aiKey";
import { imageAiInfo, saveImageAiKey } from "@/lib/aplus/imageAi";
import { geminiInfo, saveGeminiKey, testGeminiKey } from "@/lib/aplus/gemini";
import { setSettingValue } from "@/lib/aplus/store";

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

/** The optional image AI key (OpenAI) for A+ lifestyle photos: saved, then checked with a free call. */
export async function saveImageAiKeyAction(f: FormData) {
  await requireAdmin();
  const k = String(f.get("image_key") ?? "").trim();
  if (k) saveImageAiKey(k);
  const key = imageAiInfo().key;
  if (!key) back({ err: "Paste the image AI key first." });
  let ok = "";
  try {
    const res = await fetch("https://api.openai.com/v1/models", { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20_000) });
    if (res.status === 401) throw new Error("OpenAI did not accept this key. Copy it again from platform.openai.com → API keys.");
    if (!res.ok) throw new Error(`OpenAI answered ${res.status}.`);
    ok = "The image AI key works. Lifestyle photos can now be made on each product's A+ page.";
  } catch (e) {
    back({ err: e instanceof Error ? e.message : String(e) });
  }
  back({ ok });
}

/** Gemini key for designing A+ banners, and whether new products get A+ made automatically. */
export async function saveGeminiAction(f: FormData) {
  await requireAdmin();
  setSettingValue("aplus_auto", f.get("aplus_auto") === "1" ? "1" : "0");
  const k = String(f.get("gemini_key") ?? "").trim();
  if (k) saveGeminiKey(k);
  if (!geminiInfo().key) back({ ok: "Saved. Add a Gemini key to design A+ banners with Gemini." });
  let ok = "";
  try {
    await testGeminiKey();
    ok = "The Gemini key works. A+ banners are now designed by Gemini (you can switch back to the templates on each product's A+ page).";
  } catch (e) {
    back({ err: e instanceof Error ? e.message : String(e) });
  }
  back({ ok });
}

export async function removeImageAiKeyAction() {
  await requireAdmin();
  saveImageAiKey("");
  back({ ok: "Image AI key removed." });
}

export async function removeGeminiKeyAction() {
  await requireAdmin();
  saveGeminiKey("");
  back({ ok: "Gemini key removed." });
}
