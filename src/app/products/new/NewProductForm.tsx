"use client";
import { useActionState, useState } from "react";
import Link from "next/link";
import { createProduct, type FormState } from "@/app/actions";
import { SubmitButton } from "@/components/SubmitButton";
import { AccountPicker } from "@/components/AccountPicker";
import { ProductCategoryPicker } from "@/components/ProductCategoryPicker";
import { SizeChartPicker } from "@/components/SizeChartPicker";
import { PromptPicker } from "@/components/PromptPicker";
import { PhotoDrop, type RoomGroup } from "@/components/PhotoDrop";
import { clearFormMemory, formNotSent, FormMemory, markFormSent } from "@/components/FormMemory";
import { useEffect } from "react";
import { CONDITIONS } from "@/lib/basics";
import { VariationBuilder } from "./VariationBuilder";
import { ProfitSummary, type SummaryAccount } from "./ProfitSummary";
import type { PostageTable } from "@/lib/profitCalc";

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

export function NewProductForm({ suppliers, accounts, prompts, categories, charts, room, summary }: { suppliers: { id: number; name: string; short_code: string | null }[]; accounts: Acc; prompts: React.ComponentProps<typeof PromptPicker>; categories: React.ComponentProps<typeof ProductCategoryPicker>; charts: Record<number, { image: string | null; text: string | null; from: string }>; room: RoomGroup[]; summary: { accounts: SummaryAccount[]; postage: PostageTable } }) {
  const [state, action] = useActionState<FormState, FormData>(createProduct, undefined);
  const [supplierId, setSupplierId] = useState("");
  const [sellPrice, setSellPrice] = useState("");
  const [size, setSize] = useState<Size>({ l: "", w: "", h: "", unit: "cm" });
  const [wt, setWt] = useState<Wt>({ value: "", unit: "g" });
  // Sending failed (the page stayed): keep what was typed for next time.
  useEffect(() => {
    if (state?.error) formNotSent("addproduct");
  }, [state]);
  const sup = suppliers.find((x) => String(x.id) === supplierId);
  const short = sup ? (sup.short_code?.trim() || sup.name.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w[0]).join("").toUpperCase()) : "";
  return (
    <form action={action} className="stack add-product" onSubmit={() => markFormSent("addproduct")}>
      {state?.error && <p className="warn">{state.error}</p>}

      <div className="card stack">
        <h2 style={{ marginTop: 0 }}>1. Photos and source</h2>
        <PhotoDrop room={room} />
        <label>
          Photos for each channel
          <select name="photo_mode" defaultValue="auto">
            <option value="auto">Make channel-ready versions (sharpen, enhance, resize, white background)</option>
            <option value="original">Keep my original photos as they are</option>
          </select>
        </label>
        <div className="grid2">
          <label>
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
      </div>

      <div className="card stack">
        <h2 style={{ marginTop: 0 }}>2. Product basics</h2>
        <p className="hint" style={{ margin: 0 }}>The same on every channel. The AI uses these as facts.</p>
        <fieldset className="box price-profit">
          <legend>Price and profit on each channel</legend>
          <div className="grid2">
            <label>
              Cost price inc. VAT (£)
              <input name="b_cost" inputMode="decimal" placeholder="What you pay the supplier per item" />
            </label>
            <label>
              Selling price (£)
              <input name="b_price" inputMode="decimal" value={sellPrice} onChange={(e) => setSellPrice(e.target.value)} placeholder="e.g. 19.99" />
              <span className="hint">Type it once here. Each account&apos;s own markup is added on top. Variations take this price unless you change theirs.</span>
            </label>
          </div>
          <ProfitSummary accounts={summary.accounts} postage={summary.postage} />
        </fieldset>
        <VariationBuilder code={short} supplierId={supplierId} sellPrice={sellPrice} room={room} />
        <div className="grid2">
          <label>
            Condition
            <select name="b_condition" defaultValue="">
              <option value="">Account default</option>
              {CONDITIONS.map((c) => <option key={c}>{c}</option>)}
            </select>
          </label>
          <label>Material<input name="b_material" placeholder="e.g. 80% cotton, 20% polyester" /></label>
          <label>
            Size (L × W × H)
            <Dims prefix="b_size" units={["cm", "mm", "in"]} size={size} onChange={setSize} />
            <span className="hint">Size and weight also fill Shipping &amp; compliance.</span>
          </label>
          <label>
            Item weight
            <Weight name="b_weight" wt={wt} onChange={setWt} />
          </label>
          <label>
            Target customer
            <input name="b_target" list="targets" placeholder="e.g. Boys aged 5 to 13" />
            <datalist id="targets">{TARGETS.map((t) => <option key={t} value={t} />)}</datalist>
          </label>
          <label>
            Country of origin
            <input name="b_origin" list="countries" placeholder="e.g. Turkey" />
            <datalist id="countries">{COUNTRIES.map((c) => <option key={c} value={c} />)}</datalist>
          </label>
          <label>
            Key features
            <textarea name="b_features" rows={4} placeholder={"One per line, e.g.\nBrushed fleece lining\nFront kangaroo pocket"} />
          </label>
          <label>
            Care
            <textarea name="b_care" rows={4} placeholder="e.g. Machine wash at 30°C. Do not tumble dry." />
          </label>
          <label>
            Handling time
            <select name="b_handling_days" defaultValue="">
              <option value="">Account default</option>
              {["0", "1", "2", "3", "5", "10"].map((d) => <option key={d} value={d}>{d === "0" ? "Same day" : `${d} working day${d === "1" ? "" : "s"}`}</option>)}
            </select>
          </label>
        </div>

        <fieldset className="box">
          <legend>Shipping &amp; compliance</legend>
          <label>
            Package (L × W × H) and weight
            <Dims prefix="pkg" units={["cm", "mm", "in"]} size={size} onChange={setSize} />
          </label>
          <Weight name="pkg_weight" wt={wt} onChange={setWt} />
          <span className="hint">Size and weight are the same as in Product basics; change them here or there. Used for postage (Evri band) and sent to channels that ask for it.</span>
        </fieldset>


        <label>
          Anything else for the AI
          <textarea name="notes" rows={3} placeholder="e.g. Pack of 3. Mention it is a great gift. Price £12.99." />
        </label>
      </div>

      <div className="card stack">
        <h2 style={{ marginTop: 0 }}>3. Category, size chart and AI prompt</h2>
        <p className="hint">Both stay selected for your next product until you pick others.</p>
        <ProductCategoryPicker {...categories} />
        <h3 style={{ margin: "8px 0 0" }}>Size chart</h3>
        <SizeChartPicker variant="product" charts={charts} selected={categories.selected} room={room} />
        <PromptPicker {...prompts} />
      </div>

      <div className="card stack">
        <h2 style={{ marginTop: 0 }}>4. Where to list it</h2>
        <AccountPicker accounts={accounts} selected={accounts.map((a) => a.id)} />
      </div>

      <div className="row">
        <SubmitButton pending="Writing listings... this takes about a minute">Create listings with AI</SubmitButton>
        <button type="button" className="secondary" onClick={() => { clearFormMemory("addproduct"); clearFormMemory("addproduct:variations"); window.location.reload(); }}>Clear the form</button>
        <span className="hint">Next: approve the SKUs, prices and stock, check each channel, then list. Postage and returns come from each account&apos;s Default settings.</span>
      </div>
      <FormMemory form="form.add-product" storageKey="addproduct" extraKeys={["addproduct:variations"]} skip={["prompt_category_text"]} />
    </form>
  );
}
