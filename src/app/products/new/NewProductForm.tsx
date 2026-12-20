"use client";
import { useActionState, useState } from "react";
import Link from "next/link";
import { createProduct, type FormState } from "@/app/actions";
import { SubmitButton } from "@/components/SubmitButton";
import { AccountPicker } from "@/components/AccountPicker";
import { ProductCategoryPicker } from "@/components/ProductCategoryPicker";
import { SizeChartPicker } from "@/components/SizeChartPicker";
import { PromptPicker } from "@/components/PromptPicker";
import { PhotoDrop, type Item, type RoomGroup } from "@/components/PhotoDrop";
import { StudioPanel } from "./StudioPanel";
import { KeepOriginal } from "./FillFromPhotos";
import { SkuBoxes } from "./SkuBoxes";
import { clearFormMemory, formNotSent, FormMemory, markFormSent } from "@/components/FormMemory";
import { useEffect } from "react";
import { StepBar, StepNav, useSteps, STEP_KEY } from "./Steps";
import { CONDITIONS, HANDLING_DAYS } from "@/lib/basics";
import type { ProductDefaults } from "@/lib/settings";
import { saveProductDefaultsAction } from "@/app/workflow-actions";
import { isStaleAppError, reloadForUpdate } from "@/components/staleApp";
import { RequiredFields, type ReqAccount } from "./RequiredFields";
import { ChannelFields } from "@/components/ChannelFields";
import { VariationBuilder } from "./VariationBuilder";
import { ProfitSummary, type SummaryAccount } from "./ProfitSummary";
import type { PostageTable } from "@/lib/profitCalc";
import { StudioKinds } from "@/components/StudioKinds";
import type { StudioKind } from "@/lib/studioKinds";

type StudioProps = { ready: boolean; kinds: StudioKind[]; on: boolean; fromStudio: boolean; notes: string };

type Acc = Parameters<typeof AccountPicker>[0]["accounts"];

const COUNTRIES = ["United Kingdom", "China", "Turkey", "Bangladesh", "India", "Pakistan", "Vietnam", "Portugal", "Italy", "Poland", "Romania", "Sri Lanka", "Cambodia"];
const TARGETS = ["Boys", "Girls", "Kids (unisex)", "Baby", "Men", "Women", "Adults (unisex)", "Teens"];

type Size = { l: string; w: string; h: string; unit: string };

/** L × W × H boxes. Product basics and Shipping & compliance share one size, so it is typed once and can be changed in either place. */
function Dims({ prefix, units, size, onChange }: { prefix: string; units: string[]; size: Size; onChange: (s: Size) => void }) {
  return (
    <div className="dims">
      <input name={`${prefix}_l`} inputMode="decimal" placeholder="L" value={size.l} onChange={(e) => onChange({ ...size, l: e.target.value })} />
      <span>×</span>
      <input name={`${prefix}_w`} inputMode="decimal" placeholder="W" value={size.w} onChange={(e) => onChange({ ...size, w: e.target.value })} />
      <span>×</span>
      <input name={`${prefix}_h`} inputMode="decimal" placeholder="H" value={size.h} onChange={(e) => onChange({ ...size, h: e.target.value })} />
      <select name={`${prefix}_unit`} value={size.unit} onChange={(e) => onChange({ ...size, unit: e.target.value })}>{units.map((u) => <option key={u}>{u}</option>)}</select>
    </div>
  );
}

type Wt = { value: string; unit: string };

/** Weight box. Product basics and Shipping & compliance share one weight, like the size. */
function Weight({ name, wt, onChange }: { name: string; wt: Wt; onChange: (w: Wt) => void }) {
  return (
    <div className="wt">
      <input name={name} inputMode="decimal" placeholder="e.g. 350" value={wt.value} onChange={(e) => onChange({ ...wt, value: e.target.value })} />
      <select name={`${name}_unit`} value={wt.unit} onChange={(e) => onChange({ ...wt, unit: e.target.value })}>{["g", "kg", "oz", "lb"].map((u) => <option key={u}>{u}</option>)}</select>
    </div>
  );
}

export function NewProductForm({ suppliers, accounts, prompts, categories, charts, room, preRoom = [], studio, summary, defaults, reqAccounts }: { suppliers: { id: number; name: string; short_code: string | null }[]; accounts: Acc; prompts: React.ComponentProps<typeof PromptPicker>; categories: React.ComponentProps<typeof ProductCategoryPicker>; charts: Record<number, { image: string | null; text: string | null; from: string }>; room: RoomGroup[]; preRoom?: { id: number; file: string }[]; studio?: StudioProps; summary: { accounts: SummaryAccount[]; postage: PostageTable }; defaults: ProductDefaults; reqAccounts: ReqAccount[] }) {
  const [studioOn, setStudioOn] = useState(!!studio?.on);
  // Keep my original photos: no picture edits and no Gemini pictures for this product.
  const [keepOriginal, setKeepOriginal] = useState(defaults.photo_mode === "original");
  const [photoItems, setPhotoItems] = useState<Item[]>([]);
  const [addMade, setAddMade] = useState<{ files: string[]; seq: number }>({ files: [], seq: 0 });
  const [state, action] = useActionState<FormState, FormData>(createProduct, undefined);
  const [supplierId, setSupplierId] = useState("");
  const [sellPrice, setSellPrice] = useState("");
  const [costPrice, setCostPrice] = useState("");
  // New products start with the saved Product defaults (Settings → Defaults and cut-offs); a half-typed product restores over them.
  const [size, setSize] = useState<Size>(defaults.size);
  const [wt, setWt] = useState<Wt>(defaults.weight);
  const [savedMsg, setSavedMsg] = useState("");
  const [tooBig, setTooBig] = useState("");
  // One step at a time with Back and Next. Every box stays in the form (only hidden), so nothing typed is lost.
  const steps = useSteps();
  const show = (n: number) => (steps.all || steps.step === n ? undefined : { display: "none" });
  const saveDefaults = async () => {
    const el = document.querySelector("form.add-product") as HTMLFormElement | null;
    if (!el) return;
    const fd = new FormData(el);
    const keep = ["stock_qty", "b_condition", "b_material", "b_target", "b_care", "b_origin", "b_handling_days", "b_size_l", "b_size_w", "b_size_h", "b_size_unit", "b_weight", "b_weight_unit"];
    const d = Object.fromEntries(keep.map((k) => [k, String(fd.get(k) ?? "")]));
    setSavedMsg("Saving...");
    try {
      await saveProductDefaultsAction(d);
      setSavedMsg("Saved. Every new product starts with these.");
    } catch (e) {
      if (isStaleAppError(e) && reloadForUpdate()) return;
      setSavedMsg("Could not save. Try again.");
    }
  };
  // Sending failed (the page stayed): keep what was typed for next time.
  useEffect(() => {
    if (state?.error) formNotSent("addproduct");
  }, [state]);
  const sup = suppliers.find((x) => String(x.id) === supplierId);
  const short = sup ? (sup.short_code?.trim() || sup.name.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w[0]).join("").toUpperCase()) : "";
  return (
    <form action={action} className="stack add-product" onKeyDown={(e) => {
      // Enter in a box does not send the form half-way through: it goes to the next step instead.
      const t = e.target as HTMLElement;
      if (e.key === "Enter" && !steps.all && steps.step < 5 && t.tagName === "INPUT") {
        e.preventDefault();
        steps.go(steps.step + 1);
      }
    }} onSubmit={(e) => {
      // The server takes up to 60 MB in one go. Photos are made smaller when added, but a big saved page or many HEIC photos can still be too much.
      const total = [...e.currentTarget.querySelectorAll<HTMLInputElement>("input[type=file]")].reduce((t, i) => t + [...(i.files ?? [])].reduce((u, f) => u + f.size, 0), 0);
      if (total > 55 * 1024 * 1024) {
        e.preventDefault();
        window.scrollTo({ top: 0, behavior: "smooth" });
        setTooBig(`The photos and files add up to ${Math.round(total / 1024 / 1024)} MB, more than the 55 MB that can be sent at once. Remove a few photos (or pick them from Photo room instead) and try again.`);
        return;
      }
      setTooBig("");
      markFormSent("addproduct");
    }}>
      <StepBar {...steps} />
      {state?.error && <p className="warn">{state.error}</p>}
      {tooBig && <p className="warn">{tooBig}</p>}
      <p className="hint" style={{ margin: 0 }}>Boxes marked <span className="req-key">Needed by …</span> must be filled for ListFlow or for the channels you list on; they stay red until they are.</p>

      <div className="card stack" data-step={1} style={show(1)}>
        <h2 style={{ marginTop: 0 }}>1. Photos and source</h2>
        {studio?.fromStudio && <p className="ok" style={{ margin: 0 }}>Your Image studio pictures are added below, main image first. Fill in the rest and press Create listings.</p>}
        <div data-field="photos"><PhotoDrop room={room} preselect={preRoom} onChange={setPhotoItems} add={addMade} canMarkRef /></div>
        <input type="hidden" name="photo_mode" value={keepOriginal ? "original" : "auto"} />
        <KeepOriginal on={keepOriginal} onChange={(on) => { setKeepOriginal(on); if (on) setStudioOn(false); }} />
        {!keepOriginal && <StudioPanel ready={!!studio?.ready} kinds={studio?.kinds ?? []} items={photoItems} onAdd={(files) => { setAddMade((c) => ({ files, seq: c.seq + 1 })); setStudioOn(false); }} />}
        {!keepOriginal && <p className="hint" style={{ margin: 0 }}>Each channel gets a ready version of your photos (sharpened, resized, white background). Tick Keep my original photos above to send them as they are.</p>}
        <div className="grid2">
          <label data-field="source">
            Supplier or product link
            <input type="url" name="source_url" placeholder="https://..." />
          </label>
          <label>
            Supplier
            <select name="supplier_id" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
              <option value="">None</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <span className="hint">{short ? <>SKUs will start with <strong>{short}-</strong>, e.g. {short}-Hoodie-BLK-S. You approve them before listing.</> : <>For the SKU shop code. <Link href="/suppliers">Suppliers</Link></>}</span>
          </label>
        </div>
        <label className="row" style={{ flexDirection: "row", fontWeight: 400 }}>
          <input type="checkbox" name="use_page_images" defaultChecked style={{ width: "auto" }} /> Also take photos from the link or saved page
        </label>
        <details>
          <summary className="hint" style={{ cursor: "pointer" }}>The site blocks the link? Upload the saved page instead</summary>
          <label style={{ marginTop: 8 }}>
            Saved webpage
            <input type="file" name="page_file" accept=".html,.htm,text/html" />
            <span className="hint">Open the page, press Ctrl+S (Cmd+S on Mac), and upload the saved .html file here.</span>
          </label>
        </details>
        <StepNav {...steps} n={1} />
      </div>

      <div className="card stack" data-step={2} style={show(2)}>
        <h2 style={{ marginTop: 0 }}>2. Product basics</h2>
        <p className="hint" style={{ margin: 0 }}>The same on every channel. The AI uses these as facts.</p>
        <fieldset className="box price-profit">
          <legend>Price and profit on each channel</legend>
          <div className="grid2">
            <label>
              Cost price inc. VAT (£)
              <input name="b_cost" inputMode="decimal" value={costPrice} onChange={(e) => setCostPrice(e.target.value)} placeholder="What you pay the supplier per item" />
              <span className="hint">Variations take this cost unless you change theirs.</span>
            </label>
            <label data-field="price">
              Selling price (£)
              <input name="b_price" inputMode="decimal" value={sellPrice} onChange={(e) => setSellPrice(e.target.value)} placeholder="e.g. 19.99" />
              <span className="hint">Type it once here. Each account&apos;s own markup is added on top. Variations take this price unless you change theirs.</span>
            </label>
          </div>
          <label style={{ maxWidth: 260 }}>
            Quantity
            <input name="stock_qty" inputMode="numeric" defaultValue={defaults.quantity} />
            <span className="hint">Shown on every channel and kept topped up to it: each sale goes on the supplier&apos;s purchase order. Variations start at it too.</span>
          </label>
          <ProfitSummary accounts={summary.accounts} postage={summary.postage} />
        </fieldset>
        <VariationBuilder code={short} supplierId={supplierId} sellPrice={sellPrice} costPrice={costPrice} defaultQty={defaults.quantity} room={room} weight={wt} skuBox={<SkuBoxes code={short} />} />
        <div className="grid2">
          <label data-field="condition">
            Condition
            <select name="b_condition" defaultValue={defaults.condition}>
              <option value="">Account default</option>
              {CONDITIONS.map((c) => <option key={c}>{c}</option>)}
            </select>
          </label>
          <label>Material<input name="b_material" defaultValue={defaults.material} placeholder="e.g. 80% cotton, 20% polyester" /></label>
          <label data-field="size">
            Parcel size (L × W × H)
            <Dims prefix="b_size" units={["cm", "mm", "in"]} size={size} onChange={setSize} />
            <span className="hint">Size and weight also fill Shipping &amp; compliance.</span>
          </label>
          <label data-field="weight">
            Item weight
            <Weight name="b_weight" wt={wt} onChange={setWt} />
          </label>
          <label>
            Target customer
            <input name="b_target" list="targets" defaultValue={defaults.target} placeholder="e.g. Boys aged 5 to 13" />
            <datalist id="targets">{TARGETS.map((t) => <option key={t} value={t} />)}</datalist>
          </label>
          <label data-field="origin">
            Country of origin
            <input name="b_origin" list="countries" defaultValue={defaults.origin} placeholder="e.g. Turkey" />
            <datalist id="countries">{COUNTRIES.map((c) => <option key={c} value={c} />)}</datalist>
          </label>
          <label>
            Key features
            <textarea name="b_features" rows={4} placeholder={"One per line, e.g.\nBrushed fleece lining\nFront kangaroo pocket"} />
          </label>
          <label>
            Washing and care
            <textarea name="b_care" rows={4} defaultValue={defaults.care} placeholder="e.g. Machine wash at 30°C. Do not tumble dry." />
          </label>
          <label data-field="handling">
            Handling time
            <select name="b_handling_days" defaultValue={defaults.handling_days}>
              <option value="">Account default</option>
              {HANDLING_DAYS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
        </div>
        <div className="row">
          <button type="button" className="secondary" onClick={saveDefaults}>Save as my defaults</button>
          <span className="hint">{savedMsg || <>Keeps quantity, condition, material, parcel size, weight, target customer, country of origin, care and handling time for every new product. Also in <Link href="/settings/misc#product-defaults">Settings → Product defaults</Link>.</>}</span>
        </div>

        <fieldset className="box">
          <legend>Shipping &amp; compliance</legend>
          <label data-field="size">
            Package (L × W × H) and weight
            <Dims prefix="pkg" units={["cm", "mm", "in"]} size={size} onChange={setSize} />
          </label>
          <div data-field="weight"><Weight name="pkg_weight" wt={wt} onChange={setWt} /></div>
          <span className="hint">Size and weight are the same as in Product basics; change them here or there. Used for postage (Evri band) and sent to channels that ask for it.</span>
        </fieldset>


        <label>
          Anything else for the AI
          <textarea name="notes" rows={3} defaultValue={studio?.notes || undefined} placeholder="e.g. Pack of 3. Mention it is a great gift. Price £12.99." />
        </label>
        <StepNav {...steps} n={2} />
      </div>

      <div className="card stack" data-step={3} style={show(3)}>
        <h2 style={{ marginTop: 0 }}>3. Category, size chart and AI prompt</h2>
        <p className="hint">Both stay selected for your next product until you pick others.</p>
        <ProductCategoryPicker {...categories} />
        <h3 style={{ margin: "8px 0 0" }}>Size chart</h3>
        <SizeChartPicker variant="product" charts={charts} selected={categories.selected} room={room} />
        <PromptPicker {...prompts} />
        {keepOriginal && <StepNav {...steps} n={3} />}
      </div>

      {!keepOriginal && <div className="card stack" id="studio" data-step={3} style={show(3)}>
        <h2 style={{ marginTop: 0 }}>Or make the Gemini images after the listing is written</h2>
        {studio?.ready ? (
          <>
            <label className="check">
              <input type="checkbox" name="studio_on" value="1" checked={studioOn} onChange={(e) => setStudioOn(e.target.checked)} />
              <span>
                <strong>Make listing pictures with Gemini once the listing is written</strong>
                <span className="hint">Leave this off if you made them in step 1.</span>
                <span className="hint">Made from your photos and the listing&apos;s facts, in the style of your <Link href="/studio#skill">Gemini instructions</Link>. They are added to the product (main image on pure white first) and go to every channel and A+. Remove any you do not like on the product&apos;s Photos tab.</span>
              </span>
            </label>
            {studioOn && (
              <>
                <StudioKinds selected={studio.kinds} />
                <label>
                  Anything else for the pictures (optional)
                  <textarea name="studio_extra" rows={2} placeholder="e.g. Christmas feel. Lifestyle with a girl aged 6. Navy and gold." />
                </label>
              </>
            )}
          </>
        ) : (
          <p className="hint" style={{ margin: 0 }}>Add a Gemini key on <Link href="/settings/ai#gemini">Settings → AI keys</Link> to have Gemini make the main image, infographics, lifestyle, size chart and more. Or use the <Link href="/studio">Image studio</Link>.</p>
        )}
        <StepNav {...steps} n={3} />
      </div>}

      <div className="card stack" data-step={4} style={show(4)}>
        <h2 style={{ marginTop: 0 }}>4. Where to list it</h2>
        <div data-field="accounts"><AccountPicker accounts={accounts} selected={accounts.map((a) => a.id)} /></div>
        <StepNav {...steps} n={4} />
      </div>

      <div className="card stack" data-step={5} style={show(5)}>
        <h2 style={{ marginTop: 0 }}>5. Marketplace required details</h2>
        <p className="hint" style={{ margin: 0 }}>What each marketplace requires for this category, e.g. Amazon&apos;s Fabric Type and Country of Origin. Your last values for the category are filled in; change them when they differ.</p>
        <ChannelFields mode="new" form="form.add-product" />
      </div>

      <div style={show(5)}><RequiredFields form="form.add-product" accounts={reqAccounts} /></div>
      <div className="row">
        {!steps.all && steps.step === 5 && <button type="button" className="secondary" onClick={() => steps.go(4)}>← Back to Where to list it</button>}
        {(steps.all || steps.step === 5) && <SubmitButton pending="Writing listings... this takes about a minute">Create listings with AI</SubmitButton>}
        <button type="button" className="secondary" onClick={() => { clearFormMemory("addproduct"); clearFormMemory("addproduct:variations"); clearFormMemory("addproduct:sku"); clearFormMemory(STEP_KEY); window.location.reload(); }}>Clear the form</button>
        <span className="hint">Next: approve the SKUs, prices and stock, check each channel, then list. Postage and returns come from each account&apos;s Default settings.</span>
      </div>
      <FormMemory form="form.add-product" storageKey="addproduct" extraKeys={["addproduct:variations", "addproduct:sku", STEP_KEY]} skip={["prompt_category_text"]} />
    </form>
  );
}
