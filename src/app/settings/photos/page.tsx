import Link from "next/link";
import { db } from "@/lib/db";
import { getPresets, PHOTO_CHANNELS } from "@/lib/imagePresets";
import { resetPhotoPresetAction, savePhotoPresetAction } from "@/app/workflow-actions";
import { SubmitButton } from "@/components/SubmitButton";
import { getSettings } from "@/lib/settings";
import { DEFAULT_EBAY_BANNERS } from "@/lib/autoPhotos";
import { saveSettingsAction } from "@/app/workflow-actions";

export const dynamic = "force-dynamic";

export default async function PhotoSettingsPage({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  const { saved } = await searchParams;
  const presets = getPresets();
  const st = getSettings();
  const sample = db().prepare(`SELECT images FROM products WHERE images != '[]' ORDER BY updated_at DESC LIMIT 1`).get() as { images: string } | undefined;
  const sampleImg = sample ? (JSON.parse(sample.images) as string[])[0] : null;
  return (
    <>
      <h1><Link href="/settings">Settings</Link> <span className="muted">/</span> Photo settings</h1>
      {saved && <p className="muted">Saved. Channel photos are remade with the new settings.</p>}
      <p className="muted">
        Every photo you add gets a ready-made version for each channel, using these settings: plain borders trimmed, colours and contrast improved, sharpened,
        resized and centred on a white background, and compressed under the size limit. Your original photos are never changed. Turn a channel off to send it your original photos, or choose "Keep my original photos" on any single product.
      </p>
      <form action={saveSettingsAction} className="card stack" id="auto-main">
        <input type="hidden" name="back" value="/settings/photos" />
        <h2 style={{ margin: 0 }}>Automatic main photos</h2>
        <p className="hint" style={{ margin: 0 }}>Made for every new product. Each one goes to its own channel only and becomes that channel&apos;s main photo; you can change it on the product page.</p>
        <div className="grid2">
          <label>
            Amazon main photo
            <select name="auto_amazon_grid" defaultValue={st.auto_amazon_grid === "0" ? "0" : "1"}>
              <option value="1">A grid of every colour on pure white (no text, no logos)</option>
              <option value="0">Off: use my first photo</option>
            </select>
            <span className="hint">Made when a product has 2 or more colours with pictures. It is the main photo for the whole listing; each colour variation keeps its own single-colour photo, as Amazon requires.</span>
          </label>
          <label>
            eBay main photo
            <select name="auto_ebay_banner" defaultValue={st.auto_ebay_banner === "0" ? "0" : "main"}>
              <option value="main">Product with banners and a UK flag</option>
              <option value="0">Off: use my first photo</option>
            </select>
            <span className="hint">eBay&apos;s photo rules say photos should not have added text or artwork, so a listing could be flagged. Turn this off if eBay asks you to change it.</span>
          </label>
          <label>
            eBay banners (one per line, first one goes next to the flag)
            <textarea name="ebay_banners" rows={4} defaultValue={st.ebay_banners || DEFAULT_EBAY_BANNERS} />
          </label>
        </div>
        <div><SubmitButton pending="Saving...">Save automatic main photos</SubmitButton></div>
      </form>
      {PHOTO_CHANNELS.map((c) => {
        const p = presets[c.key];
        return (
          <form key={c.key} action={savePhotoPresetAction} className="card stack">
            <input type="hidden" name="channel" value={c.key} />
            <div className="spread">
              <h2 style={{ margin: 0 }}>{c.label}</h2>
              <label className="row" style={{ flexDirection: "row" }}>
                <input type="checkbox" name="enabled" defaultChecked={p.enabled} style={{ width: "auto" }} /> Make channel-ready photos for {c.label}
              </label>
              <span className="hint">{c.note}</span>
            </div>
            <div className="row" style={{ alignItems: "flex-start", gap: 20 }}>
              <div className="grid2" style={{ flex: 1 }}>
                <label>Width (px)<input name="width" type="number" defaultValue={p.width} /></label>
                <label>Height (px)<input name="height" type="number" defaultValue={p.height} /></label>
                <label>Product fills (%)<input name="fill" type="number" min={50} max={100} defaultValue={p.fill} /></label>
                <label>Background<input name="background" type="color" defaultValue={p.background} style={{ height: 38 }} /></label>
                <label>Brightness<input name="brightness" type="number" step="0.01" defaultValue={p.brightness} /><span className="hint">1 = unchanged</span></label>
                <label>Colour strength<input name="saturation" type="number" step="0.01" defaultValue={p.saturation} /><span className="hint">1 = unchanged</span></label>
                <label>Sharpen<input name="sharpen" type="number" step="0.1" min={0} max={3} defaultValue={p.sharpen} /><span className="hint">0 = off, 1 = normal</span></label>
                <label>JPEG quality<input name="quality" type="number" min={50} max={100} defaultValue={p.quality} /></label>
                <label>Largest file size (KB)<input name="maxKb" type="number" defaultValue={p.maxKb} /></label>
                <label className="row" style={{ flexDirection: "row", fontWeight: 400 }}>
                  <input type="checkbox" name="trim" defaultChecked={p.trim} style={{ width: "auto" }} /> Trim plain borders
                </label>
                <label className="row" style={{ flexDirection: "row", fontWeight: 400 }}>
                  <input type="checkbox" name="whiten" defaultChecked={p.whiten} style={{ width: "auto" }} /> Make a plain background white
                </label>
                <label className="row" style={{ flexDirection: "row", fontWeight: 400 }}>
                  <input type="checkbox" name="enhance" defaultChecked={p.enhance} style={{ width: "auto" }} /> Auto-improve contrast
                </label>
              </div>
              {sampleImg && (
                <div className="photos" style={{ flexDirection: "column", alignItems: "center" }}>
                  <div className="row">
                    <figure style={{ margin: 0, textAlign: "center" }}><img src={`/files/${sampleImg}`} alt="" /><figcaption className="hint">Original</figcaption></figure>
                    <figure style={{ margin: 0, textAlign: "center" }}><img src={`/files/${c.key}/${sampleImg}`} alt="" style={{ objectFit: "contain", background: "#fff" }} /><figcaption className="hint">{c.label}</figcaption></figure>
                  </div>
                </div>
              )}
            </div>
            <div className="row">
              <SubmitButton pending="Saving...">Save {c.label} settings</SubmitButton>
              <button className="secondary" formAction={resetPhotoPresetAction}>Back to recommended</button>
            </div>
          </form>
        );
      })}
    </>
  );
}
