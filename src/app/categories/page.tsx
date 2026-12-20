import Link from "next/link";
import { getChannelMap, listProductCategories, MAPPABLE, SHOP_KINDS, shopAccounts, shopJob, shopLinks } from "@/lib/categories";
import { addStarterCategoriesAction, createOnShopsAction, deleteProductCategoryAction, saveProductCategoryAction } from "@/app/product-actions";
import { SubmitButton } from "@/components/SubmitButton";
import { ConfirmButton } from "@/components/ConfirmButton";
import { CategoryFinder } from "./CategoryFinder";
import { SizeChartPicker } from "@/components/SizeChartPicker";
import { categoryChart, ownCategoryChart } from "@/lib/sizeCharts";
import { roomForPicker } from "@/lib/photoRoom";

export const dynamic = "force-dynamic";

export default async function CategoriesPage({ searchParams }: { searchParams: Promise<{ cat?: string; parent?: string; saved?: string; error?: string; msg?: string }> }) {
  const sp = await searchParams;
  const categories = listProductCategories();
  const isNew = sp.cat === "new" || !categories.length;
  const p = isNew ? null : categories.find((c) => String(c.id) === sp.cat) ?? categories[0];
  const tops = categories.filter((c) => c.depth === 0 && c.id !== p?.id);
  const hasKids = !!p && categories.some((c) => c.parent_id === p.id);
  const parentId = isNew ? Number(sp.parent) || null : p?.parent_id ?? null;
  const map = getChannelMap(p?.id);
  const ownChart = ownCategoryChart(p?.id);
  const inherited = categoryChart(p?.id);
  const room = roomForPicker();
  const query = p ? p.path.replace(/ › /g, " ") : "";
  const shops = shopAccounts();
  const links = shopLinks();
  const anyRunning = shops.some((a) => shopJob(a.id)?.running);
  return (
    <>
      {anyRunning && <meta httpEquiv="refresh" content="4" />}
      <h1><Link href="/settings">Settings</Link> <span className="muted">/</span> Categories</h1>
      {sp.error && <p className="warn">{sp.error}</p>}
      {sp.saved && <p className="ok">Saved.</p>}
      {sp.msg && <p className="ok">{sp.msg}</p>}

      <div className="card stack">
        <h2 style={{ marginTop: 0 }}>Your categories</h2>
        <p className="hint" style={{ margin: 0 }}>
          Top categories (Men, Women, Kids, Beddings...) each hold sub-categories (T-shirts, Duvet covers...). On Add product you pick one, and each marketplace gets the category you matched to it. These are separate from your AI prompts.
        </p>
        {categories.length > 0 && (
          <div className="stack" style={{ gap: 4 }}>
            {categories.map((c) => (
              <div key={c.id} className="row" style={{ paddingLeft: c.depth * 22, gap: 8 }}>
                <a href={`/categories?cat=${c.id}`} style={{ fontWeight: c.depth === 0 ? 600 : 400, textDecoration: c.id === p?.id ? "underline" : "none" }}>
                  {c.depth ? "└ " : ""}{c.name}
                </a>
                {c.depth === 0 && <a className="hint" href={`/categories?cat=new&parent=${c.id}`}>+ sub-category</a>}
              </div>
            ))}
          </div>
        )}
        <div className="row">
          <a href="/categories?cat=new">+ Add a top category</a>
          <form action={addStarterCategoriesAction}>
            <SubmitButton className="secondary" pending="Adding...">Add Men, Women, Kids and Beddings</SubmitButton>
          </form>
          <span className="hint">Adds the four with their usual sub-categories. Ones you already have are kept.</span>
        </div>
      </div>

      <form action={saveProductCategoryAction} className="card stack" key={isNew ? `new-${parentId}` : p?.id}>
        {p && <input type="hidden" name="id" value={p.id} />}
        {isNew && <h3 style={{ margin: 0 }}>{parentId ? `New sub-category of ${categories.find((c) => c.id === parentId)?.name ?? ""}` : "New top category"}</h3>}
        <div className="grid2">
          <label className="required">
            Category name
            <input name="name" defaultValue={p?.name ?? ""} required placeholder={parentId ? "e.g. T-shirts" : "e.g. Men"} />
          </label>
          <label>
            Sits under
            <select name="parent_id" defaultValue={parentId ? String(parentId) : ""} disabled={hasKids}>
              <option value="">Nothing: it is a top category</option>
              {tops.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            {hasKids && <span className="hint">It has sub-categories, so it stays at the top.</span>}
          </label>
        </div>

        <h3 style={{ margin: "8px 0 0" }}>Size chart</h3>
        <p className="hint" style={{ margin: 0 }}>
          Picked by itself on Add product for products in this category{p && p.depth === 0 ? " and its sub-categories that have none of their own" : ""}. You can still change it for one product there.
          {inherited && !ownChart ? ` Now using the ${inherited.from} size chart.` : ""}
        </p>
        <SizeChartPicker variant="category" current={ownChart} room={room} />

        <h3 style={{ margin: "8px 0 0" }}>Each marketplace&apos;s category</h3>
        <p className="hint" style={{ margin: 0 }}>
          Every marketplace has its own fixed list of categories. Pick the one that matches {p ? <b>{p.path}</b> : "this category"} on each, and products in it are listed there. Press Find to search the marketplace (needs a connected account). Left empty, a sub-category uses its top category&apos;s choice, then the AI&apos;s suggestion.
        </p>
        <div className="prompt-grid">
          {MAPPABLE.map((m) => (
            <CategoryFinder key={m.key} channel={m.key} label={m.label} what={m.what} placeholder={m.placeholder} value={map[m.key]?.value ?? ""} valueLabel={map[m.key]?.label ?? ""} query={query} />
          ))}
        </div>
        <div className="row">
          <SubmitButton pending="Saving...">{isNew ? "Add category" : "Save"}</SubmitButton>
          {p && (
            <ConfirmButton className="danger-outline" formAction={deleteProductCategoryAction} message={hasKids ? `Delete "${p.name}" and all its sub-categories? Categories already made on your shops stay there.` : `Delete the category "${p.name}"? If it was made on your shops, it stays there.`}>Delete category</ConfirmButton>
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
          const made = links.filter((l) => l.account_id === a.id && categories.some((c) => c.id === l.category_id)).length;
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
                    : `${made} of ${categories.length} categories linked${job?.finished_at ? `, ${job.made} new made just now` : ""}`}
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
    </>
  );
}
