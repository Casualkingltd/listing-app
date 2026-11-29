"use client";
import { useActionState } from "react";
import Link from "next/link";
import { createProduct, type FormState } from "@/app/actions";
import { SubmitButton } from "@/components/SubmitButton";
import { AccountPicker } from "@/components/AccountPicker";

type Acc = Parameters<typeof AccountPicker>[0]["accounts"];

export function NewProductForm({ suppliers, accounts }: { suppliers: { id: number; name: string }[]; accounts: Acc }) {
  const [state, action] = useActionState<FormState, FormData>(createProduct, undefined);
  return (
    <form action={action} className="stack">
      {state?.error && <p className="warn">{state.error}</p>}
      <div className="card stack">
        <h2 style={{ marginTop: 0 }}>1. What is the product?</h2>
        <p className="hint">Give any mix of these. More information gives better listings.</p>
        <label>
          Photos
          <input type="file" name="photos" accept="image/*" multiple />
          <span className="hint">Your own product photos. Up to 8 are sent to the AI.</span>
        </label>
        <label>
          Photos for each channel
          <select name="photo_mode" defaultValue="auto">
            <option value="auto">Make channel-ready versions (sharpen, enhance, resize, white background)</option>
            <option value="original">Keep my original photos as they are</option>
          </select>
          <span className="hint">You can change this later on the product page. Defaults are in Settings, Photo settings.</span>
        </label>
        <label>
          Supplier or product link
          <input type="url" name="source_url" placeholder="https://..." />
        </label>
        <label className="row" style={{ flexDirection: "row", fontWeight: 400 }}>
          <input type="checkbox" name="use_page_images" defaultChecked style={{ width: "auto" }} /> Also take photos from the link or saved page
        </label>
        <label>
          Saved webpage
          <input type="file" name="page_file" accept=".html,.htm,text/html" />
          <span className="hint">If a site blocks the link, open the page, press Ctrl+S (Cmd+S on Mac), and upload the saved .html file here.</span>
        </label>
        <label>
          Your notes and instructions for the AI
          <textarea name="notes" rows={6} placeholder="For example: brand is Acme, pack of 3, colour black, 25cm long. Mention it is dishwasher safe. Price £12.99." />
        </label>
      </div>

      <div className="card stack">
        <h2 style={{ marginTop: 0 }}>2. Your details</h2>
        <div className="grid2">
          <label>SKU<input name="sku" placeholder="Leave blank to create one" /></label>
          <label>
            Supplier
            <select name="supplier_id" defaultValue="">
              <option value="">None yet</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            {suppliers.length === 0 && <span className="hint"><Link href="/suppliers">Add suppliers</Link> to pick one here.</span>}
          </label>
          <label>Supplier's code for it<input name="supplier_sku" /></label>
          <label>Cost price (£)<input name="cost_price" inputMode="decimal" /></label>
          <label>Selling price (£)<input name="sell_price" inputMode="decimal" /></label>
          <label>Stock in hand<input name="stock_qty" inputMode="numeric" defaultValue="0" /></label>
          <label>Stockroom row<input name="stock_location" placeholder="e.g. Row 4" /></label>
        </div>
      </div>

      <div className="card stack">
        <h2 style={{ marginTop: 0 }}>3. Where to list it</h2>
        <AccountPicker accounts={accounts} selected={accounts.map((a) => a.id)} />
      </div>

      <div className="row">
        <SubmitButton pending="Writing listings... this takes about a minute">Create listings with AI</SubmitButton>
      </div>
    </form>
  );
}
