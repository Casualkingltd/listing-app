import { SettingsShell } from "@/components/SettingsShell";
import { SubmitButton } from "@/components/SubmitButton";
import { aiKeyInfo } from "@/lib/aiKey";
import { removeGeminiKeyAction, removeImageAiKeyAction, saveAiKeyAction, saveGeminiAction, saveImageAiKeyAction } from "./actions";
import { geminiInfo } from "@/lib/aplus/gemini";
import { getSettingValue } from "@/lib/aplus/store";
import { imageAiInfo } from "@/lib/aplus/imageAi";

export const dynamic = "force-dynamic";

export default async function AiKeyPage({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string }> }) {
  const sp = await searchParams;
  const info = aiKeyInfo();
  const img = imageAiInfo();
  const gem = geminiInfo();
  const auto = getSettingValue("aplus_auto") === "1";
  const tail = info.key ? `••••${info.key.slice(-4)}` : "";
  return (
    <SettingsShell title="AI key" intro="The Claude key that reads variations and writes your listings. Get it from console.anthropic.com → API Keys.">
      {sp.ok && <p className="ok">{sp.ok}</p>}
      {sp.err && <p className="warn">Not working yet: {sp.err}</p>}
      <p>
        Status:{" "}
        {info.from === "app" ? <span className="badge listed">Key saved here ({tail})</span> : info.from === "railway" ? <span className="badge listed">Key found in Railway ({tail})</span> : <span className="badge">No key yet</span>}
      </p>
      <form action={saveAiKeyAction} className="card stack">
        <label>
          Claude API key
          <input type="password" name="key" placeholder={info.key ? "Leave blank to keep the key in use and just test it" : "sk-ant-..."} autoComplete="new-password" />
          <span className="hint">Type or paste it here only, never into chat or email. It is stored encrypted and never shown again.</span>
        </label>
        <div><SubmitButton pending="Saving and testing...">{info.key ? "Save and test" : "Save and test"}</SubmitButton></div>
      </form>
      <form action={saveGeminiAction} className="card stack" id="gemini">
        <h2 style={{ margin: 0 }}>Gemini key for Amazon A+ banners</h2>
        <p className="hint" style={{ margin: 0 }}>
          Gemini (Google&apos;s image AI, &quot;Nano Banana&quot;) designs each A+ banner whole: the layout, the lettering and lifestyle scenes, from your product photos and the words you approve. Get a key at aistudio.google.com → Get API key (Google charges per picture; image models need billing turned on).
        </p>
        <p style={{ margin: 0 }}>
          Status:{" "}
          {gem.from === "app" ? <span className="badge listed">Key saved here (••••{gem.key.slice(-4)})</span> : gem.from === "railway" ? <span className="badge listed">Key found in Railway (••••{gem.key.slice(-4)})</span> : <span className="badge">No key</span>}
        </p>
        <label>
          Gemini API key
          <input type="password" name="gemini_key" placeholder={gem.key ? "Leave blank to keep the key in use and just test it" : "AIza..."} autoComplete="new-password" />
          <span className="hint">Type or paste it here only, never into chat. Stored encrypted and never shown again.</span>
        </label>
        <label className="inline">
          <input type="checkbox" name="aplus_auto" value="1" defaultChecked={auto} /> Make A+ content for every new product as soon as its listings are written (on each ticked Amazon account)
        </label>
        <span className="hint">The A+ is only made, never sent: you check it on the product&apos;s A+ page and send it yourself. Products that already have A+ are left alone.</span>
        <div className="spread" style={{ justifyContent: "flex-start" }}>
          <SubmitButton pending="Saving and testing...">Save</SubmitButton>
          {gem.from === "app" && <SubmitButton className="secondary" formAction={removeGeminiKeyAction} pending="Removing...">Remove key</SubmitButton>}
        </div>
      </form>
      <form action={saveImageAiKeyAction} className="card stack" id="image-ai">
        <h2 style={{ margin: 0 }}>OpenAI image key (optional)</h2>
        <p className="hint" style={{ margin: 0 }}>
          For A+ banners made with the ListFlow templates (not needed with Gemini): makes lifestyle photos (a family on the bed, the product in a styled room) from your main product photo. Uses OpenAI&apos;s image model; get a key at platform.openai.com → API keys (each picture is charged by OpenAI). Without it, A+ banners use your own photos.
        </p>
        <p style={{ margin: 0 }}>
          Status:{" "}
          {img.from === "app" ? <span className="badge listed">Key saved here (••••{img.key.slice(-4)})</span> : img.from === "railway" ? <span className="badge listed">Key found in Railway (••••{img.key.slice(-4)})</span> : <span className="badge">No key</span>}
        </p>
        <label>
          OpenAI API key
          <input type="password" name="image_key" placeholder={img.key ? "Leave blank to keep the key in use and just test it" : "sk-..."} autoComplete="new-password" />
          <span className="hint">Stored encrypted and never shown again.</span>
        </label>
        <div className="spread" style={{ justifyContent: "flex-start" }}>
          <SubmitButton pending="Saving and testing...">Save and test</SubmitButton>
          {img.from === "app" && <SubmitButton className="secondary" formAction={removeImageAiKeyAction} pending="Removing...">Remove key</SubmitButton>}
        </div>
      </form>
    </SettingsShell>
  );
}
