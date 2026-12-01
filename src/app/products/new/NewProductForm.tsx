"use client";
import { useActionState, useState } from "react";
import Link from "next/link";
import { createProduct, type FormState } from "@/app/actions";
import { SubmitButton } from "@/components/SubmitButton";
import { AccountPicker } from "@/components/AccountPicker";
import { PromptPicker } from "@/components/PromptPicker";
import { PhotoDrop } from "@/components/PhotoDrop";
import { CONDITIONS, PHOTO_DRAFT_KINDS, VARIATION_TYPES } from "@/lib/basics";

type Acc = Parameters<typeof AccountPicker>[0]["accounts"];
export type Policy = { id: number; label: string; postage: string; returns: string; days: string };

const COUNTRIES = ["United Kingdom", "China", "Turkey", "Bangladesh", "India", "Pakistan", "Vietnam", "Portugal", "Italy", "Poland", "Romania", "Sri Lanka", "Cambodia"];
const TARGETS = ["Boys", "Girls", "Kids (unisex)", "Baby", "Men", "Women", "Adults (unisex)", "Teens"];

function Dims({ prefix, units, defUnit }: { prefix: string; units: string[]; defUnit: string }) {
  return (
    <div className="dims">
      <input name={`${prefix}_l`} inputMode="decimal" placeholder="L" />
      <span>×</span>
      <input name={`${prefix}_w`} inputMode="decimal" placeholder="W" />
      <span>×</span>
      <input name={`${prefix}_h`} inputMode="decimal" placeholder="H" />
      <select name={`${prefix}_unit`} defaultValue={defUnit}>{units.map((u) => <option key={u}>{u}</option>)}</select>
    </div>
  );
}

function Weight({ name, defUnit }: { name: string; defUnit: string }) {
  return (
    <div className="wt">
      <input name={name} inputMode="decimal" placeholder="e.g. 350" />
      <select name={`${name}_unit`} defaultValue={defUnit}>{["g", "kg", "oz", "lb"].map((u) => <option key={u}>{u}</option>)}</select>
    </div>
  );
}

export function NewProductForm({ suppliers, accounts, prompts, policies }: { suppliers: { id: number; name: string; short_code: string | null }[]; accounts: Acc; prompts: React.ComponentProps<typeof PromptPicker>; policies: Policy[] }) {
  const [state, action] = useActionState<FormState, FormData>(createProduct, undefined);
  const [supplierId, setSupplierId] = useState("");
  const [varType, setVarType] = useState("");
  const sup = suppliers.find((x) => String(x.id) === supplierId);
  const short = sup ? (sup.short_code?.trim() || sup.name.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w[0]).join("").toUpperCase()) : "";
  return (
    <form action={action} className="stack">
      {state?.error && <p className="warn">{state.error}</p>}

      <div className="card stack">
        <h2 style={{ marginTop: 0 }}>1. Photos and source</h2>
        <PhotoDrop />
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
        <div className="grid2">
          <label>
            Condition
            <select name="b_condition" defaultValue="New">{CONDITIONS.map((c) => <option key={c}>{c}</option>)}</select>
          </label>
          <label>Material<input name="b_material" placeholder="e.g. 80% cotton, 20% polyester" /></label>
          <label>
            Size (L × W × H)
            <Dims prefix="b_size" units={["cm", "mm", "in"]} defUnit="cm" />
          </label>
          <label>
            Item weight
            <Weight name="b_weight" defUnit="g" />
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
              <option value="">Each account&apos;s own setting</option>
              {["0", "1", "2", "3", "5", "10"].map((d) => <option key={d} value={d}>{d === "0" ? "Same day" : `${d} working day${d === "1" ? "" : "s"}`}</option>)}
            </select>
          </label>
        </div>

        <fieldset className="box">
          <legend>Variation</legend>
          <label>
            Does it come in options?
            <select name="var_type" value={varType} onChange={(e) => setVarType(e.target.value)}>
              {VARIATION_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          {(varType === "size" || varType === "size_colour") && <label>Sizes<input name="var_sizes" placeholder="e.g. 5-6 Years, 7-8 Years, 9-10 Years or S, M, L" /></label>}
          {(varType === "colour" || varType === "size_colour") && <label>Colours<input name="var_colours" placeholder="e.g. Black, Grey, Navy" /></label>}
          {varType === "other" && <label>Option name<input name="var_name" placeholder="e.g. Scent" /></label>}
          {["pack", "style", "material", "other"].includes(varType) && (
            <label>Values<input name="var_values" placeholder={varType === "pack" ? "e.g. 1 pack, 2 pack, 3 pack" : "Separate with commas"} /></label>
          )}
          {varType && <span className="hint">One SKU is made for each combination. After the AI has written the listings you set each one&apos;s EAN, quantity and price in the SKU table.</span>}
        </fieldset>

        <fieldset className="box">
          <legend>Shipping &amp; compliance</legend>
          <label>
            Package (L × W × H) and weight
            <Dims prefix="pkg" units={["cm", "in"]} defUnit="cm" />
          </label>
          <Weight name="pkg_weight" defUnit="g" />
          <span className="hint">Weight with packaging. Used for postage (Evri band) and sent to channels that ask for it.</span>
        </fieldset>

        <fieldset className="box">
          <legend>Postage and returns</legend>
          <p className="hint" style={{ margin: 0 }}>Each account uses its own policies. Usually that is free postage and 30-day returns.</p>
          {policies.length ? (
            <table>
              <thead><tr><th>Account</th><th>Postage</th><th>Returns</th><th>Dispatch</th><th></th></tr></thead>
              <tbody>
                {policies.map((p) => (
                  <tr key={p.id}>
                    <td>{p.label}</td>
                    <td className={p.postage ? "" : "muted"}>{p.postage || "Not set"}</td>
                    <td className={p.returns ? "" : "muted"}>{p.returns || "Not set"}</td>
                    <td className={p.days ? "" : "muted"}>{p.days ? `${p.days} day(s)` : "Not set"}</td>
                    <td><a href={`/accounts/${p.id}#settings`}>Change</a></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="hint">No selling accounts yet.</p>}
        </fieldset>

        <fieldset className="box">
          <legend>AI photo drafts</legend>
          <label style={{ maxWidth: 260 }}>
            How many (main image included)
            <select name="drafts_count" defaultValue="5">
              <option value="0">None</option>
              {[2, 3, 4, 5, 6, 7, 8, 9].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <div>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>Include</div>
            <div className="checks">
              {PHOTO_DRAFT_KINDS.map(([k, l]) => (
                <label key={k}><input type="checkbox" name="drafts_include" value={k} defaultChecked={["infographic", "features", "inbox", "dimensions"].includes(k)} /> {l}</label>
              ))}
            </div>
          </div>
          <span className="hint">Made from your main photo and the product details. They appear as drafts on the product page and you keep the ones you like. Lifestyle scenes need an AI that makes pictures, which the app does not have yet.</span>
        </fieldset>

        <label>
          Anything else for the AI
          <textarea name="notes" rows={3} placeholder="e.g. Pack of 3. Mention it is a great gift. Price £12.99." />
        </label>
      </div>

      <div className="card stack">
        <h2 style={{ marginTop: 0 }}>3. AI instructions</h2>
        <p className="hint">Pick the category. Its prompts go to every channel. It stays selected for your next product until you pick another.</p>
        <PromptPicker {...prompts} />
      </div>

      <div className="card stack">
        <h2 style={{ marginTop: 0 }}>4. Where to list it</h2>
        <AccountPicker accounts={accounts} selected={accounts.map((a) => a.id)} />
      </div>

      <div className="row">
        <SubmitButton pending="Writing listings... this takes about a minute">Create listings with AI</SubmitButton>
        <span className="hint">Next: approve the SKUs, prices and stock, check each channel, then list.</span>
      </div>
    </form>
  );
}
