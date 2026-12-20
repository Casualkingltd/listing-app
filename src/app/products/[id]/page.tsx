import { notFound } from "next/navigation";
import { getListings, getProduct, getTargets, imagesForChannel, listAccounts, listSuppliers } from "@/lib/products";
import { isConnectable } from "@/lib/connectors";
import { checkAmazonAction, publishAllAction, publishOneAction } from "@/app/connector-actions";
import { accountOptions } from "@/lib/pickers";
import { AccountPicker } from "@/components/AccountPicker";
import { addPhotos, deleteProduct, regenerate, removePhoto, setTargets, updateProduct } from "@/app/actions";
import { saveStockRowAction, setPhotoModeAction } from "@/app/workflow-actions";
import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { ListingEditor } from "./ListingEditor";
import { PHOTO_CHANNELS } from "@/lib/imagePresets";
import { listingChannels, pickerProps, requiredFor, type PromptChoice } from "@/lib/prompts";
import { listVariants, variantLabel } from "@/lib/variants";
import { PromptPicker } from "@/components/PromptPicker";
import { ProductCategoryPicker } from "@/components/ProductCategoryPicker";
import { categoryPickerProps } from "@/lib/categories";
import { SizeChartPicker } from "@/components/SizeChartPicker";
import { chartsForPicker, parseChart } from "@/lib/sizeCharts";
import { roomForPicker } from "@/lib/photoRoom";
import { ConfirmButton } from "@/components/ConfirmButton";
import { productProfit } from "@/lib/profit";
import { createVariantsAction, deleteVariantAction, dropDraftAction, keepDraftAction, saveVariantsAction } from "@/app/product-actions";
import { parseJson, type Basics } from "@/lib/basics";
import { SkuTable } from "./SkuTable";
import { AutoRefresh } from "@/components/AutoRefresh";
import { AmazonDetails } from "./AmazonDetails";
import { ChannelFields } from "@/components/ChannelFields";
import { saveChannelFieldsAction } from "@/app/channel-fields-actions";
import { ProductTabs } from "./ProductTabs";
import { ProfitTable } from "./ProfitTable";
import { saveProductPricesAction } from "@/app/profit-actions";
import { aplusNextStep, productTabTodo } from "@/lib/productTabs";
import { TAB_LABEL, TAB_ORDER } from "@/lib/tabOrder";
import { listAplus } from "@/lib/aplus/store";
import { getSettings } from "@/lib/settings";
import { ListingPreview } from "./ListingPreview";
import { MainPhotoPicker } from "./MainPhotoPicker";
import { VariationPhotos } from "./VariationPhotos";
import { parseColourPhotos, skuPhotosByColour } from "@/lib/colourPhotos";
import { listingKeyFor } from "@/lib/channels";
import { shopCode, uniqueSku, withCode } from "@/lib/skus";
import { coveredField, coveredNote, defaultsCover } from "@/lib/listingDefaults";
import { kindLabel, productJob, studioReady, studioSettings } from "@/lib/studio";
import { StudioKinds } from "@/components/StudioKinds";
import { productStudioAction, redoStudioAction } from "@/app/studio-actions";

export const dynamic = "force-dynamic";

export default async function ProductPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; msg?: string; bad?: string; skumsg?: string }>;
}) {
  const { id } = await params;
  const { error, msg, bad, skumsg } = await searchParams;
  const p = getProduct(Number(id));
  if (!p) notFound();
  const suppliers = listSuppliers();
  const listings = Object.fromEntries(
    Object.entries(getListings(p.id)).map(([k, l]) => [k, { data: l.parsed, status: l.status, updated_at: l.updated_at }]),
  );
  const m = p.master;
  const choice = p.prompt_choice ? (JSON.parse(p.prompt_choice) as PromptChoice) : null;
  // Brand and barcode notes are hidden when the account defaults already fill them in.
  const cover = defaultsCover(p.id);
  const checks = m ? m.needs_checking.filter((n) => !coveredNote(n, cover)) : [];
  const hiddenChecks = m ? m.needs_checking.length - checks.length : 0;
  const required = requiredFor(choice).filter((r) => !coveredField(r, cover));
  const channelsList = listingChannels();
  const variants = listVariants(p.id);
  // Colours of the variations, in the table's order, for the Variation photos section.
  const colours = [...new Set(variants.map((v) => Object.entries(v.options).find(([n]) => /colou?r/i.test(n))?.[1]).filter((c): c is string => !!c))];
  const sharedImages = (() => {
    const only: Record<string, string> = parseJson<Record<string, string>>(p.channel_only) ?? {};
    return p.images.filter((i) => !only[i]);
  })();
  const colourPhotos = parseColourPhotos(p.colour_photos);
  const skuPhotos = skuPhotosByColour(variants);
  const mains: Record<string, string> = p.channel_main ? JSON.parse(p.channel_main) : {};
  const photoRows = [...PHOTO_CHANNELS.map((c) => ({ key: c.key as string, label: c.label as string })), ...channelsList.filter((c) => c.custom).map((c) => ({ key: c.key, label: c.label }))];
  const targets = getTargets(p.id);
  const accounts = accountOptions().map((a) => ({ ...a, status: targets[a.id]?.status }));
  const accountInfo = Object.fromEntries(listAccounts(true).map((a) => [a.id, a]));
  const isParent = !p.parent_id;
  const draftImgs = parseJson<string[]>(p.draft_images) ?? [];
  const basics = parseJson<Basics>(p.basics);
  const settings = getSettings();
  const skuOk = p.sku_ok !== 0;
  const code = shopCode(p.supplier_id);
  const supplierName = suppliers.find((s) => s.id === p.supplier_id)?.name;
  const aiSku = m?.sku_words ? uniqueSku(withCode(code, m.sku_words), p.id) : null;
  const listingKeys = Object.keys(listings);
  const approvedCount = listingKeys.filter((k) => listings[k].status === "approved").length;
  const accountsFor: Record<string, string[]> = {};
  for (const a of accounts.filter((a) => targets[a.id])) (accountsFor[listingKeyFor(a.channel)] ??= []).push(a.name);
  const photoKeys = new Set<string>(PHOTO_CHANNELS.map((c) => c.key));
  const previewImages = Object.fromEntries(
    channelsList.map((c) => {
      const k = photoKeys.has(c.key) ? c.key : "other";
      const img = imagesForChannel(p, c.key)[0];
      return [c.key, img ? `/files/${k}/${img}?m=${p.photo_mode}` : null];
    }),
  );
  const amazonAccounts = accounts.filter((a) => a.channel === "amazon");
  const aplusRows = listAplus(p.id);
  const studioJob = productJob(p.id);
  const studioKinds = studioSettings().kinds;
  const tabTodo = productTabTodo(p.id);
  const step = !skuOk ? 1 : approvedCount < listingKeys.length || !listingKeys.length ? 2 : 3;

  return (
    <>
      <div className="spread">
        <h1>{p.title || p.sku}</h1>
        <span className={`badge ${p.status}`}>{p.status}</span>
      </div>
      {error && <p className="warn">{error}</p>}
      {p.ai_error && <p className="warn">{p.ai_error}</p>}

      {isParent && (
        <ProductTabs
          storageKey={`lf.product.${p.id}.tab`}
          links={[{ href: "/products", label: "All products" }]}
          order={[...TAB_ORDER]}
          initial={TAB_ORDER.find((k) => tabTodo[k]) ?? "listing"}
          tabs={[
            { key: "listing", todo: tabTodo.listing, label: TAB_LABEL.listing, badge: listingKeys.length ? `${approvedCount}/${listingKeys.length}` : undefined, content: (
              <>
      {isParent && (
        <ol className="steps">
          <li className={skuOk ? "done" : "now"}><a href="#skus">1. Approve SKUs</a></li>
          <li className={step === 2 ? "now" : step > 2 ? "done" : ""}><a href="#preview">2. Check every channel&apos;s listing ({approvedCount} of {listingKeys.length} approved)</a></li>
          <li className={step === 3 ? "now" : ""}><a href="#where">3. Start listing</a></li>
        </ol>
      )}

      {isParent && (
        <div className={`card stack ${skuOk ? "" : "sku-card"}`} id="skus">
          <h2 style={{ marginTop: 0 }}>{skuOk ? "SKUs, stock and prices" : "Step 1: Approve the SKUs"}</h2>
          {skumsg && bad && <p className="warn">{skumsg}</p>}
          {skumsg && !bad && skuOk && <p className="ok">{skumsg}</p>}
          <p className="hint" style={{ margin: 0 }}>
            {code ? <>SKUs start with <strong>{code}-</strong>, the shop code of {supplierName ?? "this supplier"}. </> : <>No supplier picked, so there is no shop code. </>}
            {!skuOk && <>Check the SKUs, EANs, quantities and prices, then approve. Nothing is listed until you do. </>}
            {p.supplier_id ? <a href={`/suppliers/${p.supplier_id}`}>Change the shop code</a> : null}
          </p>
          <SkuTable
            key={`${p.updated_at}-${variants.length}`}
            productId={p.id}
            approved={skuOk}
            hasVariants={variants.length > 0}
            main={{ id: p.id, sku: p.sku, ean: p.ean ?? "" }}
            rows={(variants.length ? variants : [{ ...p, options: {} as Record<string, string> }]).map((v) => ({ id: v.id, sku: v.sku, ean: v.ean ?? "", image: v.image ?? "", qty: String(v.stock_qty), price: v.sell_price != null ? v.sell_price.toFixed(2) : "", options: v.options, weight: v.weight_g != null ? String(v.weight_g) : "" }))}
            optionNames={[...new Set(variants.flatMap((v) => Object.keys(v.options)))]}
            images={p.images}
            aiSku={aiSku}
            eanDefault={settings.ean_default || "Does not apply"}
          />
          <form action={saveStockRowAction} className="row stock-control-row">
            <input type="hidden" name="id" value={p.id} />
            <input type="hidden" name="back" value={`/products/${p.id}#skus`} />
            <input type="hidden" name="has_oos" value="1" />
            <label className="row" style={{ flexDirection: "row" }}>
              Keep listed at
              <input name="keep_qty" inputMode="numeric" defaultValue={p.keep_qty && p.keep_qty > 0 ? p.keep_qty : ""} placeholder="off" style={{ width: 70 }} />
            </label>
            <label className="row" style={{ flexDirection: "row", fontWeight: 400 }}>
              <input type="checkbox" name="supplier_oos" defaultChecked={!!p.supplier_oos} style={{ width: "auto" }} /> Supplier out of stock, show
              <input name="show_qty" inputMode="numeric" defaultValue={p.manual_qty ?? 0} style={{ width: 60 }} />
            </label>
            <button className="secondary">Save stock control</button>
            <span className="hint">
              {variants.length ? "For every variation. " : ""}Channels never show less than the level and each sale is reordered.
              Supplier out of stock: channels show your number, nothing is ordered. <Link href={`/stock?q=${encodeURIComponent(p.sku)}`}>Each SKU on the Stock page</Link>
            </span>
          </form>
        </div>
      )}

      {isParent && (
        <div className="card stack" id="preview">
          <h2 style={{ marginTop: 0 }}>Step 2: Preview of every channel</h2>
          {skumsg && !bad && <p className="ok">{skumsg}</p>}
          <p className="hint" style={{ margin: 0 }}>This is how each listing will read. Press Change to edit it below, then Approve listing.</p>
          <ListingPreview channels={channelsList} listings={listings} images={previewImages} price={p.sell_price} sku={p.sku} accountsFor={accountsFor} />
        </div>
      )}

      <div className="card" id="edit">
        <h2 style={{ marginTop: 0 }}>Channel listings</h2>
        <ListingEditor productId={p.id} listings={listings} channels={channelsList} required={required} />
      </div>

      <form action={setTargets} className="card stack">
        <h2 style={{ marginTop: 0 }}>Where to list it</h2>
        <input type="hidden" name="id" value={p.id} />
        <AccountPicker key={Object.keys(targets).join(",")} accounts={accounts} selected={Object.keys(targets).map(Number)} />
        {Object.keys(targets).length > 0 && (
          <div className="row">
            <span className="hint">Change settings for one account (price, brand, title...):</span>
            {accounts.filter((a) => targets[a.id]).map((a) => (
              <a key={a.id} className="button secondary" style={{ padding: "4px 10px" }} href={`/products/${p.id}/account/${a.id}`}>{a.name}</a>
            ))}
          </div>
        )}
        <p className="hint">Each account uses the listing for its marketplace above, plus that account&apos;s default settings. Save, then publish below.</p>
        <div><SubmitButton className="secondary" pending="Saving...">Save accounts</SubmitButton></div>
      </form>

      {Object.keys(targets).length > 0 && (
        <div className="card stack" id="where">
          <h2 style={{ marginTop: 0 }}>{isParent ? "Step 3: Start listing" : "Publish"}</h2>
          {Object.values(targets).some((t) => t.publishing) && <AutoRefresh />}
          {!skuOk && <p className="warn">Approve the SKUs in step 1 first. Nothing is listed until then.</p>}
          {msg && <p className={bad ? "warn" : "ok"}>{msg}</p>}
          <table>
            <thead><tr><th>Account</th><th>Status</th><th>Details</th><th></th></tr></thead>
            <tbody>
              {accounts.filter((a) => targets[a.id]).map((a) => {
                const t = targets[a.id];
                const info = accountInfo[a.id];
                const direct = isConnectable(a.channel);
                const link =
                  t.status === "listed" && t.external_id
                    ? a.channel === "ebay" ? `https://www.ebay.co.uk/itm/${t.external_id}`
                    : a.channel === "etsy" ? `https://www.etsy.com/listing/${t.external_id}`
                    : `https://sellercentral.amazon.co.uk/inventory?search=${encodeURIComponent(p.sku)}`
                    : null;
                return (
                  <tr key={a.id}>
                    <td>{a.channelLabel}: {a.name}</td>
                    <td><span className={`badge ${t.publishing ? "publishing" : t.status}`}>{t.publishing ? "Publishing..." : t.status === "listed" ? "Live" : t.status === "error" ? "Problem" : t.queued ? "Waiting for account" : "Not published"}</span></td>
                    <td className={t.status === "error" && !t.publishing ? "error" : "muted"}>
                      {t.publishing ? "Sending the listing, its photos and every variation. This page updates by itself." : null}
                      {!t.publishing && t.status === "error" && t.error}
                      {!t.publishing && t.status === "listed" && <>Published {t.published_at} UTC {link && <a href={link} target="_blank" rel="noreferrer">View</a>}{t.error && <span className="error" style={{ display: "block" }}>Last update failed: {t.error}</span>}</>}
                      {!t.publishing && t.status !== "listed" && t.status !== "error" && (!direct ? "No direct connection: use Export." : !info?.connected ? <a href={`/accounts/${a.id}`}>Connect this account first</a> : "Ready")}
                    </td>
                    <td>
                      {direct && !!info?.connected && !t.publishing && (
                        <form action={publishOneAction}>
                          <input type="hidden" name="product_id" value={p.id} />
                          <input type="hidden" name="account_id" value={a.id} />
                          <SubmitButton className="secondary" pending="Publishing...">{t.status === "listed" ? "Update" : "Publish"}</SubmitButton>
                        </form>
                      )}
                      {a.channel === "amazon" && !!info?.connected && (t.status === "listed" || t.status === "error") && (
                        <form action={checkAmazonAction} style={{ marginTop: 4 }}>
                          <input type="hidden" name="product_id" value={p.id} />
                          <input type="hidden" name="account_id" value={a.id} />
                          <SubmitButton className="secondary" pending="Asking Amazon...">Check on Amazon</SubmitButton>
                        </form>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <form action={publishAllAction} className="row">
            <input type="hidden" name="product_id" value={p.id} />
            <SubmitButton pending="Listing...">List on the ticked accounts</SubmitButton>
            <span className="hint">Approve each marketplace&apos;s listing above first. Stock then stays in step on every account by itself.</span>
          </form>
          {accounts.some((a) => targets[a.id] && a.channel === "amazon") && <AmazonDetails productId={p.id} raw={p.amazon_attrs} />}
          {accounts.some((a) => targets[a.id] && ["amazon", "ebay", "tiktok"].includes(a.channel)) && (
            <details>
              <summary>Marketplace required details</summary>
              <form action={saveChannelFieldsAction} className="stack">
                <input type="hidden" name="product_id" value={p.id} />
                <ChannelFields mode="product" productId={p.id} categoryId={p.category_id ?? null} accountIds={accounts.filter((a) => targets[a.id]).map((a) => a.id)} hasVariations={variants.length > 0} />
                <div><SubmitButton className="secondary" pending="Saving...">Save details</SubmitButton></div>
              </form>
            </details>
          )}
        </div>
      )}

      <form action={regenerate} className="card stack">
        <h2 style={{ marginTop: 0 }}>Rewrite with AI</h2>
        <input type="hidden" name="id" value={p.id} />
        <label>
          Notes and instructions
          <textarea name="notes" rows={5} defaultValue={p.notes ?? ""} />
          <span className="hint">Change these, then rewrite. This replaces the channel listings, including your edits.</span>
        </label>
        <h3>Category</h3>
        <ProductCategoryPicker {...categoryPickerProps(p.category_id)} />
        <h3>Size chart</h3>
        <SizeChartPicker variant="product" charts={chartsForPicker()} selected={p.category_id ?? null} current={parseChart(p.size_chart)} room={roomForPicker()} />
        <h3>AI instructions</h3>
        <PromptPicker {...pickerProps(choice)} />
        <div><SubmitButton pending="Rewriting... about a minute">Rewrite all listings</SubmitButton></div>
      </form>

              </>
            ) },
            { key: "details", todo: tabTodo.details, label: "Details & stock", content: (
              <>
      <form action={updateProduct} className="card stack" id="details">
        <h2 style={{ marginTop: 0 }}>Product details</h2>
        {basics && (
          <p className="hint" style={{ margin: 0 }}>
            Basics: {[basics.condition, basics.material, basics.size && `${[basics.size.l, basics.size.w, basics.size.h].filter(Boolean).join(" × ")} ${basics.size.unit}`, basics.item_weight && `${basics.item_weight.value} ${basics.item_weight.unit}`, basics.target, basics.origin && `Made in ${basics.origin}`, basics.handling_days && `Dispatch ${basics.handling_days} day(s)`].filter(Boolean).join(" · ")}
          </p>
        )}
        <input type="hidden" name="id" value={p.id} />
        <div className="grid2">
          <label>SKU<input name="sku" defaultValue={p.sku} required /></label>
          <label>Title (your own reference)<input name="title" defaultValue={p.title ?? ""} /></label>
          <label>
            Supplier
            <select name="supplier_id" defaultValue={p.supplier_id ?? ""}>
              <option value="">None</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          <label>Supplier's code<input name="supplier_sku" defaultValue={p.supplier_sku ?? ""} /></label>
          <label>Cost price (£)<input name="cost_price" defaultValue={p.cost_price ?? ""} /></label>
          <label>Selling price (£)<input name="sell_price" defaultValue={p.sell_price ?? ""} /></label>
          <label>Stock in hand<input name="stock_qty" defaultValue={p.stock_qty} /></label>
          <label>Stockroom row<input name="stock_location" defaultValue={p.stock_location ?? ""} placeholder="e.g. Row 4" /></label>
          <label>Weight with packaging (g)<input name="weight_g" defaultValue={p.weight_g ?? ""} /></label>
          <label>Shipping cost (£) <span className="hint">optional: leave empty to use the Evri band for its weight</span><input name="ship_cost" defaultValue={p.ship_cost ?? ""} /></label>
        </div>
        <div><SubmitButton className="secondary" pending="Saving...">Save details</SubmitButton></div>
      </form>

      {m && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Master product record</h2>
          {checks.length > 0 && (
            <div className="warn" style={{ marginBottom: 12 }}>
              <strong>Check before publishing:</strong>
              <ul className="plain">{checks.map((n, i) => <li key={i}>{n}</li>)}</ul>
            </div>
          )}
          {hiddenChecks > 0 && (
            <p className="hint" style={{ marginTop: 0 }}>
              Brand and barcode are filled from your <a href="/accounts">account defaults</a> and <a href="/settings/misc#listing-defaults">listing defaults</a>, so {hiddenChecks === 1 ? "1 note about them is" : `${hiddenChecks} notes about them are`} not shown.
            </p>
          )}
          <p>{m.summary}</p>
          <div className="grid2">
            <div>
              <h3>Key features</h3>
              <ul className="plain">{m.key_features.map((f, i) => <li key={i}>{f}</li>)}</ul>
              {m.package_contents.length > 0 && (
                <>
                  <h3>In the box</h3>
                  <ul className="plain">{m.package_contents.map((f, i) => <li key={i}>{f}</li>)}</ul>
                </>
              )}
            </div>
            <div>
              <h3>Specifications</h3>
              <table>
                <tbody>
                  {[["Brand", m.brand], ["MPN", m.mpn], ["Barcode", m.gtin], ["Condition", m.condition], ...m.specifications.map((s) => [s.name, s.value])]
                    .filter(([, v]) => v)
                    .map(([k, v], i) => <tr key={i}><th>{k}</th><td>{v}</td></tr>)}
                </tbody>
              </table>
              {m.suggested_price_gbp != null && <p className="muted">AI price idea: £{m.suggested_price_gbp.toFixed(2)}</p>}
            </div>
          </div>
        </div>
      )}

      <form action={deleteProduct}>
        <input type="hidden" name="id" value={p.id} />
        <button className="danger" type="submit">Delete product</button>
      </form>
              </>
            ) },
            { key: "photos", todo: tabTodo.photos, label: "Photos", badge: p.images.length || undefined, content: (
              <>
      <div className="card" id="photos">
        <h2 style={{ marginTop: 0 }}>Photos</h2>
        <div className="photos">
          {p.images.map((img) => (
            <form key={img} action={removePhoto} style={{ position: "relative" }}>
              <input type="hidden" name="id" value={p.id} />
              <input type="hidden" name="name" value={img} />
              <a href={`/files/${img}`} target="_blank"><img src={`/files/${img}`} alt="" /></a>
              <button className="secondary" style={{ position: "absolute", top: 4, right: 4, padding: "0 7px" }} title="Remove photo">×</button>
            </form>
          ))}
          {!p.images.length && <p className="muted">No photos.</p>}
        </div>
        <form action={addPhotos} className="row" style={{ marginTop: 10 }}>
          <input type="hidden" name="id" value={p.id} />
          <input type="file" name="photos" accept="image/*" multiple style={{ width: "auto" }} />
          <SubmitButton className="secondary" pending="Uploading...">Add photos</SubmitButton>
        </form>
        <div id="studio" className="stack" style={{ marginTop: 14, padding: 14, border: "1px solid var(--line)", borderRadius: 10 }}>
          {studioJob?.status === "running" && <AutoRefresh every={5000} />}
          <div className="spread">
            <h3 style={{ margin: 0 }}>Make images with Gemini</h3>
            <a className="hint" href="/studio#skill">Your Gemini instructions</a>
          </div>
          {msg && /Gemini|picture/.test(msg) && <p className={/^Gemini is making/.test(msg) ? "ok" : "warn"} style={{ margin: 0 }}>{msg}</p>}
          {studioJob && (
            <div className="stack" style={{ gap: 6 }}>
              <span className="hint">
                {studioJob.status === "running"
                  ? `Gemini is making ${studioJob.kinds.length} picture(s): ${studioJob.results.filter((r) => r.file).length} ready so far. ${studioJob.keep ? "They are added to the photos when all are done." : "They appear under AI photo drafts when all are done."}`
                  : `Last run: ${studioJob.results.filter((r) => r.file).length} of ${studioJob.results.length} made${studioJob.keep ? " and added to the photos" : ""}.`}
              </span>
              {studioJob.results.filter((r) => r.error || r.note?.startsWith("Still")).map((r) => (
                <form key={r.kind} action={redoStudioAction} className="row warn" style={{ margin: 0 }}>
                  <input type="hidden" name="job_id" value={studioJob.id} />
                  <input type="hidden" name="kind" value={r.kind} />
                  <span><strong>{kindLabel(r.kind)}:</strong> {r.error ?? r.note}</span>
                  {studioJob.status !== "running" && <SubmitButton className="secondary" pending="Starting...">Try again</SubmitButton>}
                </form>
              ))}
            </div>
          )}
          {studioReady() ? (
            <form action={productStudioAction} className="stack">
              <input type="hidden" name="id" value={p.id} />
              <span className="hint" style={{ margin: 0 }}>Made from this product&apos;s photos and its listing facts. The main image is pure white with no text; the eBay hero (with flag and badges) goes to eBay only.</span>
              <StudioKinds selected={studioKinds} />
              <div className="grid2">
                <label>
                  Extra reference photos or screenshots (optional)
                  <input type="file" name="ref_photos" accept="image/*" multiple />
                </label>
                <label>
                  Anything else for these pictures (optional)
                  <textarea name="extra" rows={2} placeholder="e.g. Christmas feel. Lifestyle with a boy aged 8." />
                </label>
              </div>
              <label className="check">
                <input type="checkbox" name="keep" value="1" />
                <span><strong>Add them straight to the photos</strong><span className="hint">Otherwise they wait under AI photo drafts for you to keep.</span></span>
              </label>
              <div><SubmitButton pending="Sending to Gemini..." >{studioJob?.status === "running" ? "Make more" : "Make the pictures"}</SubmitButton></div>
            </form>
          ) : <p className="hint" style={{ margin: 0 }}>Add a Gemini key on <a href="/settings/ai#gemini">Settings → AI keys</a> to make the main image, infographics, lifestyle and more here.</p>}
        </div>
        {draftImgs.length > 0 && (
        <div id="drafts" className="stack" style={{ marginTop: 14 }}>
          <h3 style={{ margin: 0 }}>AI photo drafts</h3>
          {msg && !bad && /draft/.test(msg) && <p className="ok" style={{ margin: 0 }}>{msg}</p>}
          {draftImgs.length > 0 ? (
            <>
              <div className="draft-row">
                {draftImgs.map((img) => (
                  <div key={img} className="draft-thumb">
                    <a href={`/files/${img}`} target="_blank"><img src={`/files/${img}`} alt="" /></a>
                    <div className="row" style={{ gap: 4 }}>
                      <form action={keepDraftAction}><input type="hidden" name="id" value={p.id} /><input type="hidden" name="name" value={img} /><button className="secondary" style={{ padding: "2px 8px" }}>Keep</button></form>
                      <form action={dropDraftAction}><input type="hidden" name="id" value={p.id} /><input type="hidden" name="name" value={img} /><button className="danger-outline" style={{ padding: "2px 8px" }}>×</button></form>
                    </div>
                  </div>
                ))}
              </div>
              <div className="row">
                <form action={keepDraftAction}><input type="hidden" name="id" value={p.id} /><input type="hidden" name="name" value="*" /><SubmitButton className="secondary" pending="Adding...">Keep all</SubmitButton></form>
                <form action={dropDraftAction}><input type="hidden" name="id" value={p.id} /><input type="hidden" name="name" value="*" /><SubmitButton className="danger-outline" pending="Removing...">Remove all drafts</SubmitButton></form>
                <span className="hint">Kept drafts join your photos and go to the channels.</span>
              </div>
            </>
          ) : <p className="hint" style={{ margin: 0 }}>No drafts waiting.</p>}
        </div>
        )}
        {p.images.length > 0 && (
          <>
            <div className="spread">
              <h3>Photos for each channel <a className="hint" href="/settings/photos">(default settings)</a></h3>
              <form action={setPhotoModeAction} className="row">
                <input type="hidden" name="id" value={p.id} />
                <select key={p.photo_mode} name="photo_mode" defaultValue={p.photo_mode} style={{ width: 330 }}>
                  <option value="auto">Make channel-ready versions</option>
                  <option value="original">Keep my original photos as they are</option>
                </select>
                <SubmitButton className="secondary" pending="Saving">Save</SubmitButton>
              </form>
            </div>
            <MainPhotoPicker
              productId={p.id}
              sku={p.sku}
              images={p.images}
              mode={p.photo_mode}
              mains={mains}
              rows={photoRows.map((c) => ({ ...c, images: imagesForChannel(p, c.key) }))}
            />
            {colours.length > 1 && <VariationPhotos productId={p.id} colours={colours} images={sharedImages} skuPhotos={skuPhotos} initial={colourPhotos} />}
          </>
        )}
      </div>

              </>
            ) },
            { key: "variations", todo: tabTodo.variations, label: "Variations", badge: variants.length || undefined, content: (
              <>
      {!p.parent_id && (
        <div className="card stack" id="variations">
          <h2 style={{ marginTop: 0 }}>Variations {variants.length > 0 && <span className="muted">({variants.length})</span>}</h2>
          {msg && !bad && <p className="ok">{msg}</p>}
          {variants.length > 0 && (
            <form action={saveVariantsAction} className="stack">
              <input type="hidden" name="id" value={p.id} />
              <p className="hint" style={{ margin: 0 }}>SKU, EAN, photo, quantity and price are set in <a href="#skus">SKUs, stock and prices</a> on the Listing &amp; publish tab.</p>
              <table>
                <thead><tr><th>Variation</th><th>SKU</th><th>Supplier code</th><th>Cost (£)</th><th>Row</th><th></th></tr></thead>
                <tbody>
                  {variants.map((v) => (
                    <tr key={v.id}>
                      <td><strong>{variantLabel(v.options)}</strong></td>
                      <td className="muted">{v.sku}</td>
                      <td><input name={`supplier_sku_${v.id}`} defaultValue={v.supplier_sku ?? ""} /></td>
                      <td><input name={`cost_${v.id}`} defaultValue={v.cost_price ?? ""} style={{ width: 80 }} /></td>
                      <td><input name={`row_${v.id}`} defaultValue={v.stock_location ?? ""} style={{ width: 90 }} /></td>
                      <td><button formAction={deleteVariantAction} name="variant_id" value={v.id} className="danger-outline" title="Delete this variation">×</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div><SubmitButton className="secondary" pending="Saving...">Save supplier codes and costs</SubmitButton></div>
            </form>
          )}
          <form action={createVariantsAction} className="stack">
            <input type="hidden" name="id" value={p.id} />
            <p className="hint">{variants.length ? "Add more options or values. Existing variations are kept." : "Sold in sizes, colours or other options? Add them here and the app makes one variation for each combination."}</p>
            {[1, 2, 3].map((i) => (
              <div key={i} className="grid2">
                <label>Option {i}<input name={`opt_name_${i}`} placeholder={i === 1 ? "e.g. Size" : i === 2 ? "e.g. Colour" : "optional"} /></label>
                <label>Values<input name={`opt_values_${i}`} placeholder={i === 1 ? "e.g. S, M, L, XL" : i === 2 ? "e.g. Black, Grey" : ""} /></label>
              </div>
            ))}
            <div><SubmitButton className="secondary" pending="Adding...">Add variations</SubmitButton></div>
          </form>
        </div>
      )}

              </>
            ) },
            ...(amazonAccounts.length ? [{ key: "aplus", todo: tabTodo.aplus, label: "A+ content", badge: aplusRows.some((r) => r.amazon.status === "APPROVED") ? "live" : undefined, content: (
      <div className="card stack" id="aplus">
        <div className="spread">
          <h2 style={{ margin: 0 }}>Amazon A+ content</h2>
          <Link className="button" href={`/products/${p.id}/aplus`}>Open the A+ builder</Link>
        </div>
        <p className="hint" style={{ margin: 0 }}>Designed banners under &quot;Product description&quot; and a &quot;From the brand&quot; Brand Story: the AI writes them, ListFlow draws them from your photos and sends them to Amazon for approval.</p>
        <table>
          <thead><tr><th>Account</th><th>A+ banners</th><th>Brand Story</th><th>Next step</th><th></th></tr></thead>
          <tbody>
            {amazonAccounts.map((a) => {
              const r = aplusRows.find((x) => x.account_id === a.id);
              const st = (s?: string | null, key?: string | null) => (!key ? (r?.doc.modules.some((m) => m.image) ? "Drawn, not sent" : "Not made yet") : s === "APPROVED" ? "Approved" : s === "REJECTED" ? "Rejected" : s === "SUBMITTED" ? "Waiting for review" : s || "Saved");
              const next = aplusNextStep(r, !!targets[a.id]);
              return (
                <tr key={a.id} className={`step-${next.level}`}>
                  <td>{next.level === "todo" && <span className="ptab-dot" aria-hidden /> } {a.name}</td>
                  <td>{st(r?.amazon.status, r?.amazon.key)}</td>
                  <td>{r?.doc.brand.on ? st(r?.brand_amazon.status, r?.brand_amazon.key) : "Off"}</td>
                  <td>{next.text}</td>
                  <td><Link className={next.level === "todo" ? "button" : ""} href={`/products/${p.id}/aplus?account=${a.id}`}>{next.level === "todo" ? "Do it" : "Open"}</Link></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
            ) }] : []),
            { key: "profit", todo: tabTodo.profit, label: "Profit", content: (
              <>
      <div className="card stack" id="profit">
        <div className="spread">
          <h2 style={{ margin: 0 }}>Profit on each account</h2>
          <a href="/profit?tab=fees" className="hint">Fees and postage costs</a>
        </div>
        {msg && /^(Prices saved|No price changed)/.test(msg) && <p className="ok" style={{ margin: 0 }}>{msg}</p>}
        {p.cost_price == null && <p className="warn" style={{ margin: 0 }}>Add the cost price on the Details tab to see profit.</p>}
        {p.sell_price == null && <p className="warn" style={{ margin: 0 }}>Add a selling price on the Details tab to see profit.</p>}
        <ProfitTable
          productId={p.id}
          action={saveProductPricesAction}
          rows={productProfit(p).map((r) => ({ id: r.account.id, label: r.label, active: !!r.account.active, price: r.price, markup: r.markup, mode: r.mode, target: r.target, ticked: !!targets[r.account.id], calc: r.calc }))}
        />
        <p className="hint" style={{ margin: 0 }}>For each ticked account, set the price by the account markup, a price in £, or a target profit in % or £ (like Add product). Profit and margin update as you type, and Save prices keeps it for this product on that account. Variations with their own cost get their own price from a target profit. Postage: {p.ship_cost != null ? `£${p.ship_cost.toFixed(2)} typed on this product` : `Evri band from the weight (${p.weight_g ?? "default"}g) and package size`}.</p>
      </div>

              </>
            ) },
          ]}
        />
      )}
      {!isParent && (
        <>
      <div className="card" id="photos">
        <h2 style={{ marginTop: 0 }}>Photos</h2>
        <div className="photos">
          {p.images.map((img) => (
            <form key={img} action={removePhoto} style={{ position: "relative" }}>
              <input type="hidden" name="id" value={p.id} />
              <input type="hidden" name="name" value={img} />
              <a href={`/files/${img}`} target="_blank"><img src={`/files/${img}`} alt="" /></a>
              <button className="secondary" style={{ position: "absolute", top: 4, right: 4, padding: "0 7px" }} title="Remove photo">×</button>
            </form>
          ))}
          {!p.images.length && <p className="muted">No photos.</p>}
        </div>
        <form action={addPhotos} className="row" style={{ marginTop: 10 }}>
          <input type="hidden" name="id" value={p.id} />
          <input type="file" name="photos" accept="image/*" multiple style={{ width: "auto" }} />
          <SubmitButton className="secondary" pending="Uploading...">Add photos</SubmitButton>
        </form>
        {draftImgs.length > 0 && (
        <div id="drafts" className="stack" style={{ marginTop: 14 }}>
          <h3 style={{ margin: 0 }}>AI photo drafts</h3>
          {msg && !bad && /draft/.test(msg) && <p className="ok" style={{ margin: 0 }}>{msg}</p>}
          {draftImgs.length > 0 ? (
            <>
              <div className="draft-row">
                {draftImgs.map((img) => (
                  <div key={img} className="draft-thumb">
                    <a href={`/files/${img}`} target="_blank"><img src={`/files/${img}`} alt="" /></a>
                    <div className="row" style={{ gap: 4 }}>
                      <form action={keepDraftAction}><input type="hidden" name="id" value={p.id} /><input type="hidden" name="name" value={img} /><button className="secondary" style={{ padding: "2px 8px" }}>Keep</button></form>
                      <form action={dropDraftAction}><input type="hidden" name="id" value={p.id} /><input type="hidden" name="name" value={img} /><button className="danger-outline" style={{ padding: "2px 8px" }}>×</button></form>
                    </div>
                  </div>
                ))}
              </div>
              <div className="row">
                <form action={keepDraftAction}><input type="hidden" name="id" value={p.id} /><input type="hidden" name="name" value="*" /><SubmitButton className="secondary" pending="Adding...">Keep all</SubmitButton></form>
                <form action={dropDraftAction}><input type="hidden" name="id" value={p.id} /><input type="hidden" name="name" value="*" /><SubmitButton className="danger-outline" pending="Removing...">Remove all drafts</SubmitButton></form>
                <span className="hint">Kept drafts join your photos and go to the channels.</span>
              </div>
            </>
          ) : <p className="hint" style={{ margin: 0 }}>No drafts waiting.</p>}
        </div>
        )}
        {p.images.length > 0 && (
          <>
            <div className="spread">
              <h3>Photos for each channel <a className="hint" href="/settings/photos">(default settings)</a></h3>
              <form action={setPhotoModeAction} className="row">
                <input type="hidden" name="id" value={p.id} />
                <select key={p.photo_mode} name="photo_mode" defaultValue={p.photo_mode} style={{ width: 330 }}>
                  <option value="auto">Make channel-ready versions</option>
                  <option value="original">Keep my original photos as they are</option>
                </select>
                <SubmitButton className="secondary" pending="Saving">Save</SubmitButton>
              </form>
            </div>
            <MainPhotoPicker
              productId={p.id}
              sku={p.sku}
              images={p.images}
              mode={p.photo_mode}
              mains={mains}
              rows={photoRows.map((c) => ({ ...c, images: imagesForChannel(p, c.key) }))}
            />
          </>
        )}
      </div>

      <form action={updateProduct} className="card stack" id="details">
        <h2 style={{ marginTop: 0 }}>Product details</h2>
        {basics && (
          <p className="hint" style={{ margin: 0 }}>
            Basics: {[basics.condition, basics.material, basics.size && `${[basics.size.l, basics.size.w, basics.size.h].filter(Boolean).join(" × ")} ${basics.size.unit}`, basics.item_weight && `${basics.item_weight.value} ${basics.item_weight.unit}`, basics.target, basics.origin && `Made in ${basics.origin}`, basics.handling_days && `Dispatch ${basics.handling_days} day(s)`].filter(Boolean).join(" · ")}
          </p>
        )}
        <input type="hidden" name="id" value={p.id} />
        <div className="grid2">
          <label>SKU<input name="sku" defaultValue={p.sku} required /></label>
          <label>Title (your own reference)<input name="title" defaultValue={p.title ?? ""} /></label>
          <label>
            Supplier
            <select name="supplier_id" defaultValue={p.supplier_id ?? ""}>
              <option value="">None</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          <label>Supplier's code<input name="supplier_sku" defaultValue={p.supplier_sku ?? ""} /></label>
          <label>Cost price (£)<input name="cost_price" defaultValue={p.cost_price ?? ""} /></label>
          <label>Selling price (£)<input name="sell_price" defaultValue={p.sell_price ?? ""} /></label>
          <label>Stock in hand<input name="stock_qty" defaultValue={p.stock_qty} /></label>
          <label>Stockroom row<input name="stock_location" defaultValue={p.stock_location ?? ""} placeholder="e.g. Row 4" /></label>
          <label>Weight with packaging (g)<input name="weight_g" defaultValue={p.weight_g ?? ""} /></label>
          <label>Shipping cost (£) <span className="hint">optional: leave empty to use the Evri band for its weight</span><input name="ship_cost" defaultValue={p.ship_cost ?? ""} /></label>
        </div>
        <div><SubmitButton className="secondary" pending="Saving...">Save details</SubmitButton></div>
      </form>

      <div className="card stack" id="profit">
        <div className="spread">
          <h2 style={{ margin: 0 }}>Profit on each account</h2>
          <a href="/profit?tab=fees" className="hint">Fees and postage costs</a>
        </div>
        {p.cost_price == null && <p className="warn" style={{ margin: 0 }}>Add the cost price on the Details tab to see profit.</p>}
        {p.sell_price == null && <p className="warn" style={{ margin: 0 }}>Add a selling price on the Details tab to see profit.</p>}
        <table className="profit-table">
          <thead><tr><th>Account</th><th>Price</th><th>Fees</th><th>VAT</th><th>Cost</th><th>Postage + pack</th><th>Profit</th><th>Margin</th></tr></thead>
          <tbody>
            {productProfit(p).map(({ account, label, price, line }) => (
              <tr key={account.id} className={account.active ? "" : "muted"}>
                <td>{label}{!account.active && " (not in use)"}</td>
                <td>{price == null ? "-" : `£${price.toFixed(2)}`}{line && line.revenue !== price ? <span className="muted"> +£{(line.revenue - (price ?? 0)).toFixed(2)} post</span> : null}</td>
                <td>{line ? `£${line.fees.toFixed(2)}` : "-"}</td>
                <td>{line && line.vat ? `£${line.vat.toFixed(2)}` : "-"}</td>
                <td>{line?.cost != null ? `£${line.cost.toFixed(2)}` : "-"}</td>
                <td>{line ? `£${(line.postage + line.packaging).toFixed(2)}` : "-"}</td>
                <td className={line?.profit != null && line.profit < 0 ? "error" : ""}><b>{line?.profit != null ? `£${line.profit.toFixed(2)}` : "-"}</b></td>
                <td className={line?.margin != null && line.margin < 0 ? "error" : ""}>{line?.margin != null ? `${line.margin}%` : "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="hint" style={{ margin: 0 }}>For each ticked account, set the price by the account markup, a price in £, or a target profit in % or £ (like Add product). Profit and margin update as you type, and Save prices keeps it for this product on that account. Variations with their own cost get their own price from a target profit. Postage: {p.ship_cost != null ? `£${p.ship_cost.toFixed(2)} typed on this product` : `Evri band from the weight (${p.weight_g ?? "default"}g) and package size`}.</p>
      </div>

      {m && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Master product record</h2>
          {checks.length > 0 && (
            <div className="warn" style={{ marginBottom: 12 }}>
              <strong>Check before publishing:</strong>
              <ul className="plain">{checks.map((n, i) => <li key={i}>{n}</li>)}</ul>
            </div>
          )}
          {hiddenChecks > 0 && (
            <p className="hint" style={{ marginTop: 0 }}>
              Brand and barcode are filled from your <a href="/accounts">account defaults</a> and <a href="/settings/misc#listing-defaults">listing defaults</a>, so {hiddenChecks === 1 ? "1 note about them is" : `${hiddenChecks} notes about them are`} not shown.
            </p>
          )}
          <p>{m.summary}</p>
          <div className="grid2">
            <div>
              <h3>Key features</h3>
              <ul className="plain">{m.key_features.map((f, i) => <li key={i}>{f}</li>)}</ul>
              {m.package_contents.length > 0 && (
                <>
                  <h3>In the box</h3>
                  <ul className="plain">{m.package_contents.map((f, i) => <li key={i}>{f}</li>)}</ul>
                </>
              )}
            </div>
            <div>
              <h3>Specifications</h3>
              <table>
                <tbody>
                  {[["Brand", m.brand], ["MPN", m.mpn], ["Barcode", m.gtin], ["Condition", m.condition], ...m.specifications.map((s) => [s.name, s.value])]
                    .filter(([, v]) => v)
                    .map(([k, v], i) => <tr key={i}><th>{k}</th><td>{v}</td></tr>)}
                </tbody>
              </table>
              {m.suggested_price_gbp != null && <p className="muted">AI price idea: £{m.suggested_price_gbp.toFixed(2)}</p>}
            </div>
          </div>
        </div>
      )}

      <div className="card" id="edit">
        <h2 style={{ marginTop: 0 }}>Channel listings</h2>
        <ListingEditor productId={p.id} listings={listings} channels={channelsList} required={required} />
      </div>

      <form action={setTargets} className="card stack">
        <h2 style={{ marginTop: 0 }}>Where to list it</h2>
        <input type="hidden" name="id" value={p.id} />
        <AccountPicker key={Object.keys(targets).join(",")} accounts={accounts} selected={Object.keys(targets).map(Number)} />
        {Object.keys(targets).length > 0 && (
          <div className="row">
            <span className="hint">Change settings for one account (price, brand, title...):</span>
            {accounts.filter((a) => targets[a.id]).map((a) => (
              <a key={a.id} className="button secondary" style={{ padding: "4px 10px" }} href={`/products/${p.id}/account/${a.id}`}>{a.name}</a>
            ))}
          </div>
        )}
        <p className="hint">Each account uses the listing for its marketplace above, plus that account&apos;s default settings. Save, then publish below.</p>
        <div><SubmitButton className="secondary" pending="Saving...">Save accounts</SubmitButton></div>
      </form>

      {Object.keys(targets).length > 0 && (
        <div className="card stack" id="where">
          <h2 style={{ marginTop: 0 }}>{isParent ? "Step 3: Start listing" : "Publish"}</h2>
          {Object.values(targets).some((t) => t.publishing) && <AutoRefresh />}
          {!skuOk && <p className="warn">Approve the SKUs in step 1 first. Nothing is listed until then.</p>}
          {msg && <p className={bad ? "warn" : "ok"}>{msg}</p>}
          <table>
            <thead><tr><th>Account</th><th>Status</th><th>Details</th><th></th></tr></thead>
            <tbody>
              {accounts.filter((a) => targets[a.id]).map((a) => {
                const t = targets[a.id];
                const info = accountInfo[a.id];
                const direct = isConnectable(a.channel);
                const link =
                  t.status === "listed" && t.external_id
                    ? a.channel === "ebay" ? `https://www.ebay.co.uk/itm/${t.external_id}`
                    : a.channel === "etsy" ? `https://www.etsy.com/listing/${t.external_id}`
                    : `https://sellercentral.amazon.co.uk/inventory?search=${encodeURIComponent(p.sku)}`
                    : null;
                return (
                  <tr key={a.id}>
                    <td>{a.channelLabel}: {a.name}</td>
                    <td><span className={`badge ${t.publishing ? "publishing" : t.status}`}>{t.publishing ? "Publishing..." : t.status === "listed" ? "Live" : t.status === "error" ? "Problem" : t.queued ? "Waiting for account" : "Not published"}</span></td>
                    <td className={t.status === "error" && !t.publishing ? "error" : "muted"}>
                      {t.publishing ? "Sending the listing, its photos and every variation. This page updates by itself." : null}
                      {!t.publishing && t.status === "error" && t.error}
                      {!t.publishing && t.status === "listed" && <>Published {t.published_at} UTC {link && <a href={link} target="_blank" rel="noreferrer">View</a>}{t.error && <span className="error" style={{ display: "block" }}>Last update failed: {t.error}</span>}</>}
                      {!t.publishing && t.status !== "listed" && t.status !== "error" && (!direct ? "No direct connection: use Export." : !info?.connected ? <a href={`/accounts/${a.id}`}>Connect this account first</a> : "Ready")}
                    </td>
                    <td>
                      {direct && !!info?.connected && !t.publishing && (
                        <form action={publishOneAction}>
                          <input type="hidden" name="product_id" value={p.id} />
                          <input type="hidden" name="account_id" value={a.id} />
                          <SubmitButton className="secondary" pending="Publishing...">{t.status === "listed" ? "Update" : "Publish"}</SubmitButton>
                        </form>
                      )}
                      {a.channel === "amazon" && !!info?.connected && (t.status === "listed" || t.status === "error") && (
                        <form action={checkAmazonAction} style={{ marginTop: 4 }}>
                          <input type="hidden" name="product_id" value={p.id} />
                          <input type="hidden" name="account_id" value={a.id} />
                          <SubmitButton className="secondary" pending="Asking Amazon...">Check on Amazon</SubmitButton>
                        </form>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <form action={publishAllAction} className="row">
            <input type="hidden" name="product_id" value={p.id} />
            <SubmitButton pending="Listing...">List on the ticked accounts</SubmitButton>
            <span className="hint">Approve each marketplace&apos;s listing above first. Stock then stays in step on every account by itself.</span>
          </form>
          {accounts.some((a) => targets[a.id] && a.channel === "amazon") && <AmazonDetails productId={p.id} raw={p.amazon_attrs} />}
          {accounts.some((a) => targets[a.id] && ["amazon", "ebay", "tiktok"].includes(a.channel)) && (
            <details>
              <summary>Marketplace required details</summary>
              <form action={saveChannelFieldsAction} className="stack">
                <input type="hidden" name="product_id" value={p.id} />
                <ChannelFields mode="product" productId={p.id} categoryId={p.category_id ?? null} accountIds={accounts.filter((a) => targets[a.id]).map((a) => a.id)} hasVariations={variants.length > 0} />
                <div><SubmitButton className="secondary" pending="Saving...">Save details</SubmitButton></div>
              </form>
            </details>
          )}
        </div>
      )}

      <form action={regenerate} className="card stack">
        <h2 style={{ marginTop: 0 }}>Rewrite with AI</h2>
        <input type="hidden" name="id" value={p.id} />
        <label>
          Notes and instructions
          <textarea name="notes" rows={5} defaultValue={p.notes ?? ""} />
          <span className="hint">Change these, then rewrite. This replaces the channel listings, including your edits.</span>
        </label>
        <h3>Category</h3>
        <ProductCategoryPicker {...categoryPickerProps(p.category_id)} />
        <h3>Size chart</h3>
        <SizeChartPicker variant="product" charts={chartsForPicker()} selected={p.category_id ?? null} current={parseChart(p.size_chart)} room={roomForPicker()} />
        <h3>AI instructions</h3>
        <PromptPicker {...pickerProps(choice)} />
        <div><SubmitButton pending="Rewriting... about a minute">Rewrite all listings</SubmitButton></div>
      </form>

      <form action={deleteProduct}>
        <input type="hidden" name="id" value={p.id} />
        <button className="danger" type="submit">Delete product</button>
      </form>
        </>
      )}
    </>
  );
}
