import { categoryTexts, listCategories, listingChannels, PROMPT_DEFAULTS } from "@/lib/prompts";
import { getChannelMap, MAPPABLE, SHOP_KINDS, shopAccounts, shopJob, shopLinks } from "@/lib/categories";
import { addChannelAction, addStarterCategoriesAction, createOnShopsAction, deleteCategoryAction, deleteChannelAction, saveCategoryAction } from "@/app/product-actions";
import { CategoryFinder } from "./CategoryFinder";
import { SubmitButton } from "@/components/SubmitButton";
import { ConfirmButton } from "@/components/ConfirmButton";

export const dynamic = "force-dynamic";

export default async function PromptsPage({ searchParams }: { searchParams: Promise<{ cat?: string; parent?: string; saved?: string; error?: string; msg?: string }> }) {
  const sp = await searchParams;
  const channels = listingChannels();
  const categories = listCategories();
  const isNew = sp.cat === "new";
  const p = isNew ? null : categories.find((c) => String(c.id) === sp.cat) ?? categories[0];
  const texts = categoryTexts(p?.id);
  const generalId = categories[0]?.id;
  const isGeneral = p?.id === generalId;
  const tops = categories.filter((c) => c.depth === 0 && c.id !== generalId && c.id !== p?.id);
  const hasKids = !!p && categories.some((c) => c.parent_id === p.id);
  const parentId = isNew ? Number(sp.parent) || null : p?.parent_id ?? null;
  const map = getChannelMap(p?.id);
  const query = p ? p.path.replace(/ › /g, " ") : "";
  const shops = shopAccounts();
  const links = shopLinks();
  const forShops = categories.filter((c) => c.id !== generalId);
  const anyRunning = shops.some((a) => shopJob(a.id)?.running);
  return (
    <>
      {anyRunning && <meta httpEquiv="refresh" content="4" />}
      <h1>Categories and AI prompts</h1>
      {sp.error && <p className="warn">{sp.error}</p>}
      {sp.saved && <p className="ok">Saved.</p>}
      {sp.msg && <p className="ok">{sp.msg}</p>}

      <div className="card stack">
        <h2 style={{ marginTop: 0 }}>Categories</h2>
        <p className="hint" style={{ margin: 0 }}>
          Top categories (Men, Women, Kids, Beddings...) each hold sub-categories (T-shirts, Duvet covers...). On Add product you pick one, and its prompts and each marketplace&apos;s category go with it. A sub-category also uses its top category&apos;s prompts.
        </p>
        <div className="stack" style={{ gap: 4 }}>
          {categories.map((c) => (
            <div key={c.id} className="row" style={{ paddingLeft: c.depth * 22, gap: 8 }}>
              <a href={`/prompts?cat=${c.id}`} style={{ fontWeight: c.depth === 0 ? 600 : 400, textDecoration: c.id === p?.id ? "underline" : "none" }}>
                {c.depth ? "└ " : ""}{c.name}
              </a>
              {c.depth === 0 && c.id !== generalId && <a className="hint" href={`/prompts?cat=new&parent=${c.id}`}>+ sub-category</a>}
            </div>
          ))}
        </div>
        <div className="row">
          <a href="/prompts?cat=new">+ Add a top category</a>
          <form action={addStarterCategoriesAction}>
            <SubmitButton className="secondary" pending="Adding...">Add Men, Women, Kids and Beddings</SubmitButton>
          </form>
          <span className="hint">Adds the four with their usual sub-categories. Ones you already have are kept.</span>
        </div>
      </div>

      <form action={saveCategoryAction} className="card stack" key={isNew ? `new-${parentId}` : p?.id}>
        {p && <input type="hidden" name="id" value={p.id} />}
        {isNew && <h3 style={{ margin: 0 }}>{parentId ? `New sub-category of ${categories.find((c) => c.id === parentId)?.name ?? ""}` : "New top category"}</h3>}
        <div className="grid2">
          <label className="required">
            Category name
            <input name="name" defaultValue={p?.name ?? ""} required placeholder={parentId ? "e.g. T-shirts" : "e.g. Men"} readOnly={isGeneral} />
            {isGeneral && <span className="hint">General is always there and cannot be renamed.</span>}
          </label>
          {!isGeneral && (
            <label>
              Sits under
              <select name="parent_id" defaultValue={parentId ? String(parentId) : ""} disabled={hasKids}>
                <option value="">Nothing: it is a top category</option>
                {tops.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
              {hasKids && <span className="hint">It has sub-categories, so it stays at the top.</span>}
            </label>
          )}
        </div>
        <div className="grid2">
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

        {!isGeneral && (
          <>
            <h3 style={{ margin: "8px 0 0" }}>Each marketplace&apos;s category</h3>
            <p className="hint" style={{ margin: 0 }}>
              Every marketplace has its own fixed list of categories. Pick the one that matches {p ? <b>{p.path}</b> : "this category"} on each, and products in it are listed there. Press Find to search the marketplace (needs a connected account). Left empty, a sub-category uses its top category&apos;s choice, then the AI&apos;s suggestion.
            </p>
            <div className="prompt-grid">
              {MAPPABLE.map((m) => (
                <CategoryFinder key={m.key} channel={m.key} label={m.label} what={m.what} placeholder={m.placeholder} value={map[m.key]?.value ?? ""} valueLabel={map[m.key]?.label ?? ""} query={query} />
              ))}
            </div>
          </>
        )}
        <div className="row">
          <SubmitButton pending="Saving...">{isNew ? "Add category" : "Save all prompts"}</SubmitButton>
          {p && !isGeneral && (
            <ConfirmButton className="danger-outline" formAction={deleteCategoryAction} message={hasKids ? `Delete "${p.name}" and all its sub-categories? Categories already made on your shops stay there.` : `Delete the category "${p.name}" and its prompts?`}>Delete category</ConfirmButton>
          )}
        </div>
      </form>

      <h2 id="shops">Make these categories on your shops</h2>
      <div className="card stack">
        <p className="hint" style={{ margin: 0 }}>
          <b>eBay Store categories</b> and <b>Etsy shop sections</b> are your own, so ListFlow can make them for you, matching the list above. Products are then put in the right one when listed.
          Amazon and TikTok Shop do not let sellers make categories; there you can only pick theirs (above). Nothing is ever deleted on your shops.
        </p>
        {!shops.length && <p className="hint" style={{ margin: 0 }}>Connect an eBay or Etsy account on Selling accounts first.</p>}
        {shops.map((a) => {
          const job = shopJob(a.id);
          const made = links.filter((l) => l.account_id === a.id && forShops.some((c) => c.id === l.category_id)).length;
          return (
            <form key={a.id} action={createOnShopsAction} className="row">
              <input type="hidden" name="account_id" value={a.id} />
              <input type="hidden" name="cat" value={p?.id ?? ""} />
              <span style={{ minWidth: 220 }}><b>{a.name}</b> <span className="muted">{SHOP_KINDS[a.channel]}</span></span>
              <span className="hint">
                {job?.running
                  ? `Working... ${job.done} of ${job.total || "?"} done`
                  : job?.error
                    ? ""
                    : `${made} of ${forShops.length} categories linked${job?.finished_at ? `, ${job.made} new made just now` : ""}`}
              </span>
              {job?.error && !job.running && <span className="warn" style={{ margin: 0 }}>{job.error}</span>}
              <SubmitButton className="secondary" pending="Starting...">{made ? "Update on this shop" : "Make on this shop"}</SubmitButton>
            </form>
          );
        })}
        {shops.length > 1 && (
          <form action={createOnShopsAction}>
            <input type="hidden" name="cat" value={p?.id ?? ""} />
            <SubmitButton pending="Starting...">Make on all my eBay and Etsy shops</SubmitButton>
          </form>
        )}
        <p className="hint" style={{ margin: 0 }}>Etsy sections are one flat list, so a sub-category becomes e.g. &quot;Men T-shirts&quot; (24 letters at most). eBay keeps the tree (Men, then T-shirts inside it).</p>
      </div>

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
