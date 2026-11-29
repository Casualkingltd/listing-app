import { notFound } from "next/navigation";
import { getListings, getProduct, getTargets, listAccounts, listSuppliers } from "@/lib/products";
import { isConnectable } from "@/lib/connectors";
import { publishAllAction, publishOneAction } from "@/app/connector-actions";
import { accountOptions } from "@/lib/pickers";
import { AccountPicker } from "@/components/AccountPicker";
import { addPhotos, deleteProduct, regenerate, removePhoto, setTargets, updateProduct } from "@/app/actions";
import { setPhotoModeAction } from "@/app/workflow-actions";
import { SubmitButton } from "@/components/SubmitButton";
import { ListingEditor } from "./ListingEditor";
import { PHOTO_CHANNELS } from "@/lib/imagePresets";

export const dynamic = "force-dynamic";

export default async function ProductPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; msg?: string; bad?: string }>;
}) {
  const { id } = await params;
  const { error, msg, bad } = await searchParams;
  const p = getProduct(Number(id));
  if (!p) notFound();
  const suppliers = listSuppliers();
  const listings = Object.fromEntries(
    Object.entries(getListings(p.id)).map(([k, l]) => [k, { data: l.parsed, status: l.status, updated_at: l.updated_at }]),
  );
  const m = p.master;
  const targets = getTargets(p.id);
  const accounts = accountOptions().map((a) => ({ ...a, status: targets[a.id]?.status }));
  const accountInfo = Object.fromEntries(listAccounts(true).map((a) => [a.id, a]));

  return (
    <>
      <div className="spread">
        <h1>{p.title || p.sku}</h1>
        <span className={`badge ${p.status}`}>{p.status}</span>
      </div>
      {error && <p className="warn">{error}</p>}
      {p.ai_error && <p className="warn">{p.ai_error}</p>}

      <div className="card">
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
        {p.images.length > 0 && (
          <>
            <div className="spread">
              <h3>Photos for each channel <a className="hint" href="/settings/photos">(default settings)</a></h3>
              <form action={setPhotoModeAction} className="row">
                <input type="hidden" name="id" value={p.id} />
                <select name="photo_mode" defaultValue={p.photo_mode} style={{ width: 330 }}>
                  <option value="auto">Make channel-ready versions</option>
                  <option value="original">Keep my original photos as they are</option>
                </select>
                <SubmitButton className="secondary" pending="Saving">Save</SubmitButton>
              </form>
            </div>
            {PHOTO_CHANNELS.map((c) => (
              <div key={c.key} className="row" style={{ marginBottom: 8 }}>
                <span style={{ width: 150, fontWeight: 600 }}>{c.label}</span>
                <div className="photos">
                  {p.images.map((img) => (
                    <a key={img} href={`/files/${c.key}/${img}`} target="_blank" download={`${p.sku}-${c.key}-${p.images.indexOf(img) + 1}.jpg`}>
                      <img src={`/files/${c.key}/${img}?m=${p.photo_mode}`} alt="" loading="lazy" style={{ width: 80, height: 80, objectFit: "contain", background: "#fff" }} />
                    </a>
                  ))}
                </div>
              </div>
            ))}
            <p className="hint">Click a photo to download it. Exports and listings use these versions.</p>
          </>
        )}
      </div>

      <form action={updateProduct} className="card stack">
        <h2 style={{ marginTop: 0 }}>Product details</h2>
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
        </div>
        <div><SubmitButton className="secondary" pending="Saving...">Save details</SubmitButton></div>
      </form>

      {m && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Master product record</h2>
          {m.needs_checking.length > 0 && (
            <div className="warn" style={{ marginBottom: 12 }}>
              <strong>Check before publishing:</strong>
              <ul className="plain">{m.needs_checking.map((n, i) => <li key={i}>{n}</li>)}</ul>
            </div>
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

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Channel listings</h2>
        <ListingEditor productId={p.id} listings={listings} />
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
          <h2 style={{ marginTop: 0 }}>Publish</h2>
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
                    <td><span className={`badge ${t.status}`}>{t.status === "listed" ? "Live" : t.status === "error" ? "Problem" : "Not published"}</span></td>
                    <td className={t.status === "error" ? "error" : "muted"}>
                      {t.status === "error" && t.error}
                      {t.status === "listed" && <>Published {t.published_at} UTC {link && <a href={link} target="_blank" rel="noreferrer">View</a>}</>}
                      {t.status !== "listed" && t.status !== "error" && (!direct ? "No direct connection: use Export." : !info?.connected ? <a href={`/accounts/${a.id}`}>Connect this account first</a> : "Ready")}
                    </td>
                    <td>
                      {direct && !!info?.connected && (
                        <form action={publishOneAction}>
                          <input type="hidden" name="product_id" value={p.id} />
                          <input type="hidden" name="account_id" value={a.id} />
                          <SubmitButton className="secondary" pending="Publishing...">{t.status === "listed" ? "Update" : "Publish"}</SubmitButton>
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
            <SubmitButton pending="Publishing to all accounts...">Publish to all connected accounts</SubmitButton>
            <span className="hint">Approve each marketplace&apos;s listing above first. Stock then stays in step on every account by itself.</span>
          </form>
        </div>
      )}

      <form action={regenerate} className="card stack">
        <h2 style={{ marginTop: 0 }}>Rewrite with AI</h2>
        <input type="hidden" name="id" value={p.id} />
        <label>
          Notes and instructions
          <textarea name="notes" rows={5} defaultValue={p.notes ?? ""} />
          <span className="hint">Change these, then rewrite. This replaces the channel listings above, including your edits.</span>
        </label>
        <div><SubmitButton pending="Rewriting... about a minute">Rewrite all listings</SubmitButton></div>
      </form>

      <form action={deleteProduct}>
        <input type="hidden" name="id" value={p.id} />
        <button className="danger" type="submit">Delete product</button>
      </form>
    </>
  );
}
