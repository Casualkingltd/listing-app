import { SettingsShell } from "@/components/SettingsShell";
import { SubmitButton } from "@/components/SubmitButton";
import { aiKeyInfo } from "@/lib/aiKey";
import { saveAiKeyAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function AiKeyPage({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string }> }) {
  const sp = await searchParams;
  const info = aiKeyInfo();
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
    </SettingsShell>
  );
}
