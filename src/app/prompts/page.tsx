import Link from "next/link";
import { categoryTexts, listCategories, listingChannels, PROMPT_DEFAULTS } from "@/lib/prompts";
import { addChannelAction, deleteCategoryAction, deleteChannelAction, installStarterPromptsAction, saveCategoryAction } from "@/app/product-actions";
import { STARTER_PROMPTS } from "@/lib/starterPrompts";
import { SubmitButton } from "@/components/SubmitButton";
import { ConfirmButton } from "@/components/ConfirmButton";
import { CategorySelect } from "./CategorySelect";

export const dynamic = "force-dynamic";

export default async function PromptsPage({ searchParams }: { searchParams: Promise<{ cat?: string; saved?: string; error?: string; info?: string }> }) {
  const sp = await searchParams;
  const channels = listingChannels();
  const categories = listCategories();
  const isNew = sp.cat === "new";
  const p = isNew ? null : categories.find((c) => String(c.id) === sp.cat) ?? categories[0];
  const texts = categoryTexts(p?.id);
  const isGeneral = p?.id === categories[0]?.id;
  return (
    <>
      <h1><Link href="/settings">Settings</Link> <span className="muted">/</span> AI prompts</h1>
      {sp.error && <p className="warn">{sp.error}</p>}
      {sp.saved && <p className="ok">{sp.info ?? "Saved."}</p>}

      <div className="card stack">
        <h2 style={{ marginTop: 0 }}>Your AI prompts</h2>
        <p className="hint" style={{ margin: 0 }}>Each AI prompt holds instructions for every channel. On Add product you pick one, and each channel&apos;s instructions go with it. Product categories (Men, Women...) are on their own page: <a href="/categories">Categories</a>.</p>
        <CategorySelect categories={categories} value={isNew ? "new" : String(p?.id ?? "")} />
      </div>

      <form action={installStarterPromptsAction} className="card stack">
        <h2 style={{ marginTop: 0 }}>Ready-made prompts</h2>
        <p className="hint" style={{ margin: 0 }}>
          Detailed prompts written for Amazon, eBay, TikTok Shop, Etsy and OnBuy / Temu: titles, bullets, mobile-friendly descriptions, keywords, item specifics and each channel&apos;s current limits (Amazon titles are now 75 characters).
          One for every listing (General) and one each for: {STARTER_PROMPTS.slice(1).map((s) => s.name).join(", ")}. Edit them here afterwards like any other prompt.
        </p>
        <label className="row" style={{ gap: 8, alignItems: "center" }}>
          <input type="checkbox" name="replace" value="1" style={{ width: "auto" }} />
          <span>Also replace prompts I already have with these names, including General (my changes in them are lost)</span>
        </label>
        <p className="hint" style={{ margin: 0 }}>Left unticked, prompts you already have are kept, and General only gets its empty boxes filled.</p>
        <div><SubmitButton pending="Adding...">Add ready-made prompts</SubmitButton></div>
      </form>

      <form action={saveCategoryAction} className="card stack" key={isNew ? "new" : p?.id}>
        {p && <input type="hidden" name="id" value={p.id} />}
        <div className="grid2">
          <label className="required">
            Prompt name
            <input name="name" defaultValue={p?.name ?? ""} required placeholder="e.g. Kids clothing" readOnly={isGeneral} />
            {isGeneral && <span className="hint">General is always there and cannot be renamed.</span>}
          </label>
          <label>
            Details that must be filled
            <input name="required" defaultValue={p?.required.join(", ") ?? ""} placeholder="e.g. Size, Colour, Material" />
            <span className="hint">Highlighted on the product page until they are filled in.</span>
          </label>
        </div>
        <label>
          All channels
          <textarea name="body" rows={3} defaultValue={p?.body ?? ""} placeholder="e.g. Use UK sizes. Always mention the fabric." />
          <span className="hint">Goes to every channel, together with that channel&apos;s own prompt below.</span>
        </label>

        <h3 style={{ margin: "8px 0 0" }}>Prompt for each channel</h3>
        <div className="prompt-grid">
          {channels.map((c) => (
            <label key={c.key} id={`ch-${c.key}`}>
              {c.label}
              <textarea name={`ch_${c.key}`} rows={5} defaultValue={texts[c.key] ?? ""} placeholder={`Instructions for ${c.label} listings in this category`} />
            </label>
          ))}
        </div>

        <details>
          <summary className="hint" style={{ cursor: "pointer" }}>Default settings for this category</summary>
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
          <SubmitButton pending="Saving...">{isNew ? "Add AI prompt" : "Save all prompts"}</SubmitButton>
          {p && !isGeneral && (
            <ConfirmButton className="danger-outline" formAction={deleteCategoryAction} message={`Delete the AI prompt "${p.name}"?`}>Delete prompt</ConfirmButton>
          )}
        </div>
      </form>

      <h2>Channels</h2>
      <div className="card stack">
        <p className="hint" style={{ margin: 0 }}>The AI writes a listing for each of these: {channels.map((c) => c.label).join(", ")}.</p>
        {channels.filter((c) => c.custom).map((c) => (
          <form key={c.key} action={deleteChannelAction} className="row">
            <input type="hidden" name="key" value={c.key} />
            <span>{c.label}</span>
            <ConfirmButton className="danger-outline" message={`Remove the channel ${c.label}? Listings already written stay.`}>Remove</ConfirmButton>
          </form>
        ))}
      </div>
      <form action={addChannelAction} className="card stack">
        <h3 style={{ marginTop: 0 }}>Add a channel</h3>
        <div className="grid2">
          <label className="required">Channel name<input name="label" placeholder="e.g. Fruugo, Shopify, Facebook Shop" required /></label>
          <label>Title limit (characters)<input name="title_limit" inputMode="numeric" placeholder="e.g. 150" /></label>
        </div>
        <p className="hint">It then gets a prompt box in every category, and you can add selling accounts for it.</p>
        <div><SubmitButton pending="Adding...">Add channel</SubmitButton></div>
      </form>
    </>
  );
}
