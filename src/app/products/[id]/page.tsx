import { notFound } from "next/navigation";
import { getListings, getProduct, getTargets, imagesForChannel, listAccounts, listSuppliers } from "@/lib/products";
import { isConnectable } from "@/lib/connectors";
import { onbuyWaiting } from "@/lib/connectors/onbuy";
import { approveAllListingsAction, approveAndPublishAction, checkAmazonAction, publishOneAction, updateLiveListingsAction } from "@/app/connector-actions";
import { accountOptions } from "@/lib/pickers";
import { AccountPicker } from "@/components/AccountPicker";
import { addPhotos, deleteProduct, regenerate, removePhoto, setTargets, updateProduct } from "@/app/actions";
import { StockModeFields } from "@/components/StockModeFields";
import { defaultQty, inHand } from "@/lib/stockControl";
import { saveStockRowAction, setPhotoModeAction } from "@/app/workflow-actions";
import { ForgetChange, RememberMade } from "@/app/products/new/StartNewProduct";
import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { ListingEditor } from "./ListingEditor";
import { PHOTO_CHANNELS } from "@/lib/imagePresets";
import { listingChannels, pickerProps, requiredFor, type PromptChoice } from "@/lib/prompts";
import { listVariants, syncSkuPhotosToColours } from "@/lib/variants";
import { PromptPicker } from "@/components/PromptPicker";
import { ProductCategoryPicker } from "@/components/ProductCategoryPicker";
import { categoryPickerProps } from "@/lib/categories";
import { SizeChartPicker } from "@/components/SizeChartPicker";
import { chartsForPicker, parseChart } from "@/lib/sizeCharts";
import { roomForPicker } from "@/lib/photoRoom";
import { ConfirmButton } from "@/components/ConfirmButton";
import { productProfit, skuPriceOn } from "@/lib/profit";
import { createVariantsAction, dropDraftAction, keepDraftAction } from "@/app/product-actions";
import { parseJson, type Basics } from "@/lib/basics";
import { SkuTable } from "./SkuTable";
import { AutoRefresh } from "@/components/AutoRefresh";
import { OpenForHash } from "@/components/OpenForHash";
import { AmazonDetails } from "./AmazonDetails";
import { ValueCheck } from "./ValueCheck";
import { ChannelFields } from "@/components/ChannelFields";
import { saveChannelFieldsAction } from "@/app/channel-fields-actions";
import { ProfitTable } from "./ProfitTable";
import { saveProductPricesAction } from "@/app/profit-actions";
import { aplusNextStep } from "@/lib/productTabs";
import { listAplus } from "@/lib/aplus/store";
import { getSettings } from "@/lib/settings";
import { getKeywords, KEYWORD_LABEL } from "@/lib/keywords";
import { findKeywordsAction } from "@/app/keyword-actions";
import { getAccountSettings, priceGap } from "@/lib/accountSettings";
import { ListingPreview } from "./ListingPreview";
import { MainPhotoPicker } from "./MainPhotoPicker";
import { offAmazon } from "@/lib/amazonPhotos";
import { VariationPhotos } from "./VariationPhotos";
import { parseColourPhotos, skuPhotosByColour } from "@/lib/colourPhotos";
import { listingKeyFor } from "@/lib/channels";
import { missingBarcodes } from "@/lib/onbuyBarcodes";
import { shopCode, uniqueSku, withCode } from "@/lib/skus";
import { coveredField, coveredNote, defaultsCover } from "@/lib/listingDefaults";
import { kindLabel, productJob, studioReady, studioSettings } from "@/lib/studio";
import { StudioKinds } from "@/components/StudioKinds";
import { productStudioAction, redoStudioAction } from "@/app/studio-actions";

export const dynamic = "force-dynamic";

/** An account's markup as the browser needs it to work out a price as it is typed. */
function markupRule(accountId: number) {
  const s = getAccountSettings(accountId);
  return { pct: Number(s.price_markup_pct) || 0, add: Number(s.price_add) || 0, gap: priceGap(s), ending: s.price_ending || "", addVat: s.vat_inclusive === "No" ? Number(s.vat_rate) || 0 : 0 };
}

export default async function ProductPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; msg?: string; bad?: string; skumsg?: string; reprice?: string; saved?: string; made?: string }>;
}) {
  const { id } = await params;
  const { error, msg, bad, skumsg, reprice, saved, made } = await searchParams;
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
  // Every SKU shows its colour's main photo (Add variation photos).
  if (!p.parent_id) syncSkuPhotosToColours(p.id);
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
  const noBarcode = missingBarcodes(p.id);
  const accounts = accountOptions().map((a) => ({ ...a, status: targets[a.id]?.status }));
  const accountInfo = Object.fromEntries(listAccounts(true).map((a) => [a.id, a]));
  const isParent = !p.parent_id;
  const draftImgs = parseJson<string[]>(p.draft_images) ?? [];
  const basics = parseJson<Basics>(p.basics);
  const settings = getSettings();
  const keywords = isParent ? getKeywords(p.id) : null;
  const skuOk = p.sku_ok !== 0;
  const code = shopCode(p.supplier_id);
  const supplierName = suppliers.find((s) => s.id === p.supplier_id)?.name;
  const aiSku = m?.sku_words ? uniqueSku(withCode(code, m.sku_words), p.id) : null;
  const listingKeys = Object.keys(listings);
  const approvedCount = listingKeys.filter((k) => listings[k].status === "approved").length;
  // Each ticked account's price, as it will be listed, for the channel previews.
  const profitRows = productProfit(p);
  const accountPrices: Record<string, { id: number; name: string; price: number | null }[]> = {};
  for (const r of profitRows.filter((r) => targets[r.account.id])) (accountPrices[listingKeyFor(r.account.channel)] ??= []).push({ id: r.account.id, name: r.account.name, price: r.price });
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

  // After a price change: the live listings still show the old price until they are updated.
  const liveCount = accounts.filter((a) => targets[a.id]?.status === "listed").length;
  const repriceBanner = reprice && liveCount > 0 ? (
    <form action={updateLiveListingsAction} className="row reprice">
      <input type="hidden" name="product_id" value={p.id} />
      <span><strong>New prices saved.</strong> Your {liveCount} live listing{liveCount > 1 ? "s still show" : " still shows"} the old price.</span>
      <SubmitButton className="save-dirty" pending="Updating...">Update live listings</SubmitButton>
    </form>
  ) : null;

  return (
    <>
      <OpenForHash />
      {made && <RememberMade id={p.id} />}
      {saved && <ForgetChange id={p.id} />}
      <div className="spread">
        <h1>{p.title || p.sku}</h1>
        <span className={`badge ${p.status}`}>{p.status}</span>
      </div>
      {isParent && (
        <div className="edit-again">
          <Link className="button" href={`/products/new?edit=${p.id}`}>← Back to Add product: change anything</Link>
          <span className="muted">Opens the form you filled in, with this product in it. Change any box and save: SKUs, prices, variations, channels and the listings all follow.</span>
        </div>
      )}
      {saved && <p className="ok">Changes saved. SKUs, prices and variations are updated, and the listings were written again from them.</p>}
      {error && <p className="warn">{error}</p>}
      {p.ai_error && <p className="warn">{p.ai_error}</p>}
      {!isParent && <p className="hint">This is one variation. <Link href={`/products/${p.parent_id}`}>Open the main product</Link></p>}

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
        {isParent && (
        <details id="studio" className="stack" open={studioJob?.status === "running" || undefined} style={{ marginTop: 14, padding: 14, border: "1px solid var(--line)", borderRadius: 10 }}>
          <summary><strong>Make images with Gemini</strong></summary>
          {studioJob?.status === "running" && <AutoRefresh every={5000} />}
          <a className="hint" href="/studio#skill">Your Gemini instructions</a>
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
        </details>
        )}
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
              offAmazon={offAmazon(sharedImages)}
              rows={photoRows.map((c) => ({ ...c, images: imagesForChannel(p, c.key) }))}
            />
            {colours.length > 1 && <VariationPhotos productId={p.id} colours={colours} images={sharedImages} skuPhotos={skuPhotos} initial={colourPhotos} />}
          </>
        )}
      </div>

      {isParent && (
        <div className="card stack" id="skus">
          <h2 style={{ marginTop: 0 }}>SKUs, stock and prices</h2>
          {skumsg && bad && <p className="warn">{skumsg}</p>}
          {skumsg && !bad && <p className="ok">{skumsg}</p>}
          {skumsg && !bad && repriceBanner}
          <p className="hint" style={{ margin: 0 }}>
            {code ? <>SKUs start with <strong>{code}-</strong>, the shop code of {supplierName ?? "this supplier"}. </> : <>No supplier picked, so there is no shop code. </>}
            
            {p.supplier_id ? <a href={`/suppliers/${p.supplier_id}`}>Change the shop code</a> : null}
          </p>
          <SkuTable
            key={`${p.updated_at}-${variants.length}-${variants.map((v) => v.image ?? "").join(",")}`}
            productId={p.id}
            approved
            hasVariants={variants.length > 0}
            main={{ id: p.id, sku: p.sku, ean: p.ean ?? "" }}
            rows={(variants.length ? variants : [{ ...p, options: {} as Record<string, string> }]).map((v) => ({ id: v.id, sku: v.sku, ean: v.ean ?? "", image: v.image ?? "", qty: String(inHand(v)), price: v.sell_price != null ? v.sell_price.toFixed(2) : "", options: v.options, weight: v.weight_g != null ? String(v.weight_g) : "", supplier_sku: v.supplier_sku ?? "", cost: v.cost_price != null ? String(v.cost_price) : "", row: v.stock_location ?? "" }))}
            optionNames={[...new Set(variants.flatMap((v) => Object.keys(v.options)))]}
            images={p.images}
            aiSku={aiSku}
            eanDefault={settings.ean_default || "Does not apply"}
            mainCost={p.cost_price != null ? String(p.cost_price) : ""}
            accountPrices={accounts.filter((a) => targets[a.id]).map((a) => ({
              label: a.name,
              channel: a.channel,
              rows: Object.fromEntries((variants.length ? variants : [p]).map((v) => [v.id, skuPriceOn(p.id, a, { id: v.id, sell_price: v.sell_price ?? p.sell_price, cost_price: v.cost_price ?? p.cost_price, weight_g: v.weight_g ?? p.weight_g, package: p.package, ship_cost: p.ship_cost })])),
            }))}
          />
          <form action={saveStockRowAction} className="row stock-control-row">
            <input type="hidden" name="id" value={p.id} />
            <input type="hidden" name="back" value={`/products/${p.id}#skus`} />
            <input type="hidden" name="has_oos" value="1" />
            <StockModeFields
              key={`${p.keep_qty}-${p.keep_min}-${p.stock_qty}`}
              pickup={p.keep_qty !== 0}
              count={p.stock_qty}
              min={p.keep_min || p.keep_qty || defaultQty(settings) || 10}
              level={variants.length ? 0 : p.keep_qty ?? 0}
              defaultMin={defaultQty(settings) || 10}
              askCount={!variants.length}
            />
            <label className="row" style={{ flexDirection: "row", fontWeight: 400 }}>
              <input type="checkbox" name="supplier_oos" defaultChecked={!!p.supplier_oos} style={{ width: "auto" }} /> Supplier out of stock, show
              <input name="show_qty" inputMode="numeric" defaultValue={p.manual_qty ?? 0} style={{ width: 60 }} />
            </label>
            <button className="secondary">Save stock control</button>
            <span className="hint">
              {variants.length ? "For every variation. " : ""}I have stock: channels show the exact count. Pick up from supplier: never less than the minimum, more when it sells fast, and each sale is reordered.
              Supplier out of stock: channels show your number, nothing is ordered. <Link href={`/stock?q=${encodeURIComponent(p.sku)}`}>Each SKU on the Stock page</Link>
            </span>
          </form>
          <details id="variations">
            <summary className="hint" style={{ cursor: "pointer" }}>{variants.length ? "Add more sizes, colours or other options" : "Sold in sizes, colours or other options? Add them"}</summary>
            <form action={createVariantsAction} className="stack" style={{ marginTop: 8 }}>
              <input type="hidden" name="id" value={p.id} />
              <p className="hint" style={{ margin: 0 }}>{variants.length ? "Existing variations are kept; one is made for each new combination." : "One variation is made for each combination."}</p>
              {[1, 2, 3].map((i) => (
                <div key={i} className="grid2">
                  <label>Option {i}<input name={`opt_name_${i}`} placeholder={i === 1 ? "e.g. Size" : i === 2 ? "e.g. Colour" : "optional"} /></label>
                  <label>Values<input name={`opt_values_${i}`} placeholder={i === 1 ? "e.g. S, M, L, XL" : i === 2 ? "e.g. Black, Grey" : ""} /></label>
                </div>
              ))}
              <div><SubmitButton className="secondary" pending="Adding...">Add variations</SubmitButton></div>
            </form>
          </details>
        </div>
      )}

      <div className="card stack" id="profit">
        <div className="spread">
          <h2 style={{ margin: 0 }}>Price and profit on each account</h2>
          <a href="/profit?tab=fees" className="hint">Fees and postage costs</a>
        </div>
        {msg && /^(Prices saved|No price changed)/.test(msg) && <p className="ok" style={{ margin: 0 }}>{msg}</p>}
        {msg && /^Prices saved/.test(msg) && repriceBanner}
        {p.cost_price == null && <p className="warn" style={{ margin: 0 }}>Add the cost price under More, Product details, to see profit.</p>}
        {p.sell_price == null && <p className="warn" style={{ margin: 0 }}>Add a selling price under More, Product details, to see profit.</p>}
        <ProfitTable
          productId={p.id}
          action={saveProductPricesAction}
          rows={profitRows.map((r) => ({ id: r.account.id, label: r.label, active: !!r.account.active, price: r.price, markup: r.markup, mode: r.mode, target: r.target, ticked: !!targets[r.account.id], calc: r.calc, rule: markupRule(r.account.id) }))}
        />
        <p className="hint" style={{ margin: 0 }}>For each ticked account, set the price by the account markup, a price in £, or a target profit in % or £. Profit and margin update as you type, and Save prices keeps it for this product on that account. Variations with their own cost get their own price from a target profit. Postage: {p.ship_cost != null ? `£${p.ship_cost.toFixed(2)} typed on this product` : `Evri band from the weight (${p.weight_g ?? "default"}g) and package size`}.</p>
      </div>

      {isParent && (
        <div className="card stack" id="preview">
          <div className="spread">
            <h2 style={{ margin: 0 }}>Check every channel</h2>
            {listingKeys.length > 0 && (
              <form action={approveAllListingsAction}>
                <input type="hidden" name="product_id" value={p.id} />
                <SubmitButton className={skuOk && approvedCount === listingKeys.length ? "secondary" : undefined} pending="Approving...">
                  {skuOk && approvedCount === listingKeys.length ? "All channels approved" : approvedCount === listingKeys.length ? "Approve all channels (SKUs to do)" : `Approve all channels (${listingKeys.length - approvedCount} to do)`}
                </SubmitButton>
              </form>
            )}
          </div>
          {skumsg && !bad && /approved/.test(skumsg) && <p className="ok">{skumsg}</p>}
          <p className="hint" style={{ margin: 0 }}>This is how each listing will read. Press Change to edit one, or Approve all channels to approve the SKUs and every listing as they read now. Nothing is published until you press Publish below.</p>
          <ListingPreview channels={channelsList} listings={listings} images={previewImages} price={p.sell_price} sku={p.sku} accountsFor={accountsFor} accountPrices={accountPrices} />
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
        <p className="hint">Each account uses the listing for its marketplace above, plus that account&apos;s default settings.</p>
        <div><SubmitButton className="secondary" pending="Saving...">Save accounts</SubmitButton></div>
      </form>

      {Object.keys(targets).length > 0 && (
        <div className="card stack" id="where">
          <h2 style={{ marginTop: 0 }}>Publish</h2>
          {Object.values(targets).some((t) => t.publishing) && <AutoRefresh />}
          {msg && <p className={bad ? "warn" : "ok"}>{msg}</p>}
          <table>
            <thead><tr><th>Account</th><th>Status</th><th>Details</th><th></th></tr></thead>
            <tbody>
              {accounts.filter((a) => targets[a.id]).map((a) => {
                const t = targets[a.id];
                const info = accountInfo[a.id];
                const direct = isConnectable(a.channel);
                const waiting = t.status === "listed" && onbuyWaiting(t.external_id);
                const codes = a.channel === "onbuy" ? noBarcode.length : 0; // sizes and colours OnBuy cannot take yet
                const standby = codes > 0 && !!t.queued && t.status !== "listed" && t.status !== "error";
                const link =
                  t.status === "listed" && t.external_id
                    ? a.channel === "ebay" ? `https://www.ebay.co.uk/itm/${t.external_id}`
                    : a.channel === "etsy" ? `https://www.etsy.com/listing/${t.external_id}`
                    : a.channel !== "amazon" ? null
                    : `https://sellercentral.amazon.co.uk/inventory?search=${encodeURIComponent(p.sku)}`
                    : null;
                return (
                  <tr key={a.id}>
                    <td>{a.channelLabel}: {a.name}</td>
                    <td><span className={`badge ${t.publishing || waiting ? "publishing" : t.status}`}>{t.publishing ? "Publishing..." : waiting ? "Being made" : t.status === "listed" ? "Live" : t.status === "error" ? "Problem" : standby ? "Waiting for barcode" : t.queued ? "Waiting for account" : "Not published"}</span></td>
                    <td className={t.status === "error" && !t.publishing ? "error" : "muted"}>
                      {t.publishing ? "Sending the listing, its photos and every variation. This page updates by itself." : null}
                      {!t.publishing && t.status === "error" && <>{t.error} <ErrorFixLink error={t.error} channel={a.channel} /></>}
                      {!t.publishing && t.status === "listed" && <>{waiting ? "OnBuy is making this product, usually within 30 minutes. ListFlow then sends its price and stock to put it on sale. Sent" : "Published"} {t.published_at} UTC {link && <a href={link} target="_blank" rel="noreferrer">View</a>}{t.error && <span className="error" style={{ display: "block" }}>Last update failed: {t.error}</span>}{codes > 0 && <span style={{ display: "block" }}>{codes} size(s) or colour(s) are left out until they have a barcode. <a href={`/accounts/${a.id}/barcodes`}>Add barcodes</a></span>}</>}
                      {!t.publishing && t.status !== "listed" && t.status !== "error" && (!direct ? "No direct connection: use Export." : !info?.connected ? <a href={`/accounts/${a.id}`}>Connect this account first</a> : standby ? <>Ready. It goes to OnBuy by itself once {codes === 1 ? "its barcode is" : `its ${codes} barcodes are`} added. <a href={`/accounts/${a.id}/barcodes`}>Add barcodes</a></> : "Ready")}
                    </td>
                    <td>
                      {direct && !!info?.connected && !t.publishing && !standby && (
                        <form action={publishOneAction}>
                          <input type="hidden" name="product_id" value={p.id} />
                          <input type="hidden" name="account_id" value={a.id} />
                          <SubmitButton className="secondary" pending="Publishing...">{t.status === "listed" ? "Update" : a.channel === "onbuy" && noBarcode.length ? "Get ready" : "Publish"}</SubmitButton>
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
          <form action={approveAndPublishAction} className="row">
            <input type="hidden" name="product_id" value={p.id} />
            <SubmitButton pending="Publishing...">{skuOk && approvedCount === listingKeys.length ? "Publish to the ticked accounts" : "Approve and publish"}</SubmitButton>
            <span className="hint">Approves the SKUs and every channel&apos;s listing as they are now, then lists on every ticked, connected account. Stock then stays in step by itself.</span>
          </form>
          {accounts.some((a) => targets[a.id] && (a.channel === "amazon" || a.channel === "ebay")) && <ValueCheck productId={p.id} />}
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

      {isParent && amazonAccounts.length > 0 && (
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
      )}

      <details className="card stack more-details" id="more">
        <summary><strong>More</strong> <span className="hint">Product details, rewrite with AI, delete</span></summary>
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
          <label>Stock in hand<input name="stock_qty" defaultValue={variants.length ? p.stock_qty : inHand(p)} /></label>
          <input type="hidden" name="stock_was" value={variants.length ? p.stock_qty : inHand(p)} />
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

      {isParent && (
        <div className="card stack" id="keywords">
          <h2 style={{ marginTop: 0 }}>Competitor keywords</h2>
          <p className="hint" style={{ margin: 0 }}>Phrases that competing sellers use on eBay and Amazon, and searches a month from Semrush when its product type has been researched. The AI uses the ones that are true of this product each time it writes the listings.</p>
          {!keywords?.words.some((w) => w.volume != null) && <p className="hint" style={{ margin: 0 }}>No Semrush words for this type of product yet. Ask Claude to research it, then rewrite the listings to use them.</p>}
          {keywords?.note && <p className="warn" style={{ margin: 0 }}>{keywords.note}</p>}
          {keywords && keywords.words.length > 0 && (
            <table>
              <thead><tr><th>Keyword</th><th>Found on</th><th>Searches a month</th><th>Sellers using it</th></tr></thead>
              <tbody>{keywords.words.map((w) => <tr key={`${w.source}-${w.word}`}><td>{w.word}</td><td>{KEYWORD_LABEL[w.source]}</td><td>{w.volume?.toLocaleString("en-GB") ?? ""}</td><td>{w.sellers ?? ""}</td></tr>)}</tbody>
            </table>
          )}
          {keywords && keywords.rivals.length > 0 && (
            <details>
              <summary>Competing listings</summary>
              <ul>{keywords.rivals.map((r, i) => <li key={i}>{KEYWORD_LABEL[r.source]}: {/^https:\/\//.test(r.url) ? <a href={r.url} target="_blank" rel="noreferrer">{r.title}</a> : r.title}</li>)}</ul>
            </details>
          )}
          <form action={findKeywordsAction} className="row">
            <input type="hidden" name="id" value={p.id} />
            <input name="query" defaultValue={keywords?.query ?? ""} placeholder="What a buyer would search for" aria-label="What a buyer would search for" />
            <SubmitButton className="secondary" pending="Searching...">{keywords ? "Find again" : "Find keywords"}</SubmitButton>
          </form>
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
      </details>
    </>
  );
}

/** A link from a publish problem straight to the part of this page that fixes it. */
function ErrorFixLink({ error, channel }: { error: string | null; channel: string }) {
  if (!error) return null;
  if (/\bSKUs?\b/.test(error)) return <a href="#skus">Fix the SKUs</a>;
  if (/Approve the listing/.test(error)) return <a href={`#edit-${listingKeyFor(channel)}`}>Open the listing</a>;
  return null;
}
