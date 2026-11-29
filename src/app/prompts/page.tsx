import Link from "next/link";
import { listingChannels, listPrompts, PROMPT_DEFAULTS, type Prompt } from "@/lib/prompts";
import { addChannelAction, deleteChannelAction, deletePromptAction, savePromptAction } from "@/app/product-actions";
import { SubmitButton } from "@/components/SubmitButton";
import { ConfirmButton } from "@/components/ConfirmButton";

export const dynamic = "force-dynamic";

function PromptForm({ p, kind, channel, tab }: { p?: Prompt; kind: "channel" | "category"; channel?: string; tab: string }) {
  return (
    <form action={savePromptAction} className="stack">
      {p && <input type="hidden" name="id" value={p.id} />}
      <input type="hidden" name="kind" value={kind} />
      {channel && <input type="hidden" name="channel" value={channel} />}
      <div className="grid2">
        <label className="required">Name<input name="name" defaultValue={p?.name} required placeholder={kind === "category" ? "e.g. Clothing" : "e.g. Hoodies on eBay"} /></label>
        <label>
          Details that must be filled
          <input name="required" defaultValue={p?.required.join(", ")} placeholder="e.g. Size, Colour, Material" />
          <span className="hint">Highlighted on the product page until they are filled in.</span>
        </label>
      </div>
      <label>
        Instructions for the AI
        <textarea name="body" rows={4} defaultValue={p?.body} placeholder="e.g. Always mention the fabric weight. Use UK sizes." />
      </label>
      <details>
        <summary className="hint" style={{ cursor: "pointer" }}>Default settings for this prompt</summary>
        <div className="grid2" style={{ marginTop: 10 }}>
          {PROMPT_DEFAULTS.map((d) =>
            "options" in d ? (
              <label key={d.key}>
                {d.label}
                <select name={`d_${d.key}`} defaultValue={p?.defaults[d.key] ?? ""}>
                  {d.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </label>
            ) : (
              <label key={d.key}>
                {d.label}
                <input name={`d_${d.key}`} defaultValue={p?.defaults[d.key] ?? ""} />
                {"hint" in d && <span className="hint">{d.hint}</span>}
              </label>
            ),
          )}
        </div>
        <p className="hint">Postage, returns and payment policies are not set here; each selling account&apos;s own settings are used.</p>
      </details>
      <div className="row">
        <SubmitButton className={p ? "secondary" : ""} pending="Saving...">{p ? "Save" : "Add prompt"}</SubmitButton>
        {p && (
          <>
            <input type="hidden" name="tab" value={tab} />
            <ConfirmButton className="danger-outline" formAction={deletePromptAction} message={`Delete the prompt "${p.name}"?`}>Delete</ConfirmButton>
          </>
        )}
      </div>
    </form>
  );
}

export default async function PromptsPage({ searchParams }: { searchParams: Promise<{ tab?: string; saved?: string; error?: string }> }) {
  const sp = await searchParams;
  const channels = listingChannels();
  const tab = sp.tab && (sp.tab === "category" || channels.some((c) => c.key === sp.tab)) ? sp.tab : "category";
  const ch = channels.find((c) => c.key === tab);
  const prompts = tab === "category" ? listPrompts("category") : listPrompts("channel", tab);
  return (
    <>
      <h1>AI prompts</h1>
      <p className="muted">Save instructions for the AI. Category prompts apply to every channel; each channel also has its own prompts. On Add product you pick one from each dropdown, and your choice stays selected until you pick another.</p>
      {sp.error && <p className="warn">{sp.error}</p>}
      {sp.saved && <p className="ok">Saved.</p>}
      <div className="tabs">
        <Link href="/prompts?tab=category" className={`tab-link ${tab === "category" ? "active" : ""}`}>Categories (all channels)</Link>
        {channels.map((c) => (
          <Link key={c.key} href={`/prompts?tab=${c.key}`} className={`tab-link ${tab === c.key ? "active" : ""}`}>{c.label}</Link>
        ))}
      </div>

      {prompts.map((p) => (
        <div key={p.id} className="card">
          <PromptForm p={p} kind={tab === "category" ? "category" : "channel"} channel={ch?.key} tab={tab} />
        </div>
      ))}
      <div className="card">
        <h3 style={{ marginTop: 0 }}>{tab === "category" ? "Add a category" : `Add a ${ch?.label} prompt`}</h3>
        <PromptForm kind={tab === "category" ? "category" : "channel"} channel={ch?.key} tab={tab} />
      </div>

      {ch?.custom && (
        <form action={deleteChannelAction} className="row">
          <input type="hidden" name="key" value={ch.key} />
          <ConfirmButton className="danger-outline" message={`Remove the channel ${ch.label} and its prompts? Listings already written stay.`}>Remove channel {ch.label}</ConfirmButton>
        </form>
      )}

      <h2>Add a channel</h2>
      <form action={addChannelAction} className="card stack">
        <div className="grid2">
          <label className="required">Channel name<input name="label" placeholder="e.g. Fruugo, Shopify, Facebook Shop" required /></label>
          <label>Title limit (characters)<input name="title_limit" inputMode="numeric" placeholder="e.g. 150" /></label>
        </div>
        <p className="hint">The AI writes a listing for every channel you add, with its own prompt. You can then add selling accounts for it and export its listings.</p>
        <div><SubmitButton pending="Adding...">Add channel</SubmitButton></div>
      </form>
    </>
  );
}
