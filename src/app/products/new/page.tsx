import { getProduct, getTargets, listSuppliers } from "@/lib/products";
import { listVariants } from "@/lib/variants";
import { getAccountSettings, getTargetOverrides } from "@/lib/accountSettings";
import { parseJson, type Basics, type Package } from "@/lib/basics";
import type { PromptChoice } from "@/lib/prompts";
import { StartNewProduct } from "./StartNewProduct";
import Link from "next/link";
import { NewProductForm } from "./NewProductForm";
import { accountOptions } from "@/lib/pickers";
import { pickerProps } from "@/lib/prompts";
import { categoryPickerProps, lastProductCategory } from "@/lib/categories";
import { chartsForPicker } from "@/lib/sizeCharts";
import { roomForPicker } from "@/lib/photoRoom";
import { activeAccounts, feesFor, postageCosts } from "@/lib/profit";
import { marketplaceLabel } from "@/lib/channels";
import { productDefaults } from "@/lib/settings";
import { listRoomPhotos } from "@/lib/photoRoom";
import { getJob, studioReady, studioSettings } from "@/lib/studio";

export const dynamic = "force-dynamic";

export default async function NewProductPage({ searchParams }: { searchParams: Promise<{ room?: string; studio?: string; edit?: string }> }) {
  const sp = await searchParams;
  // "← Back to Add product" from a product page: the same form, filled with that product, saves into it.
  const ep = sp.edit ? getProduct(Number(sp.edit)) : null;
  const editing = ep && !ep.parent_id ? (() => {
    const b = parseJson<Basics>(ep.basics) ?? {};
    const pkg = parseJson<Package>(ep.package);
    const kids = listVariants(ep.id);
    const targets = getTargets(ep.id);
    const values: Record<string, string> = {
      source_url: ep.source_url ?? "",
      supplier_id: ep.supplier_id ? String(ep.supplier_id) : "",
      b_target: b.target ?? "",
      b_features: b.features ?? "",
      notes: ep.notes ?? "",
      b_cost: ep.cost_price != null ? String(ep.cost_price) : "",
      b_price: ep.sell_price != null ? ep.sell_price.toFixed(2) : "",
      stock_qty: String(ep.keep_qty ? ep.keep_min ?? ep.keep_qty : ep.stock_qty ?? ""),
      b_condition: b.condition ?? "",
      b_handling_days: b.handling_days ?? "",
      b_material: b.material ?? "",
      b_origin: b.origin ?? "",
      b_care: b.care ?? "",
      ref_text: ep.ref_text ?? "",
      pkg_type: pkg?.type ?? "",
      b_size_unit: b.size?.unit ?? pkg?.unit ?? "",
      b_size_l: b.size?.l ?? pkg?.l ?? "",
      b_size_w: b.size?.w ?? pkg?.w ?? "",
      b_size_h: b.size?.h ?? pkg?.h ?? "",
      b_weight_unit: b.item_weight?.unit ?? pkg?.weight_unit ?? "",
      b_weight: b.item_weight?.value ?? pkg?.weight ?? "",
    };
    // The price picked (or the target) on each account, as Price and profit keeps it.
    const prices: Record<number, { pct: string; gbp: string; price: string; last: "pct" | "gbp" | "price" }> = {};
    for (const id of Object.keys(targets).map(Number)) {
      const o = getTargetOverrides(ep.id, id) as { price?: string; target_pct?: string; target_gbp?: string };
      if (o.target_pct) prices[id] = { pct: o.target_pct, gbp: "", price: "", last: "pct" };
      else if (o.target_gbp) prices[id] = { pct: "", gbp: o.target_gbp, price: "", last: "gbp" };
      else if (o.price) prices[id] = { pct: "", gbp: "", price: o.price, last: "price" };
    }
    return {
      id: ep.id,
      sku: ep.sku,
      ownStock: ep.keep_qty === 0,
      values,
      accounts: Object.keys(targets).map(Number),
      prices,
      photos: ep.images.length,
      images: ep.images.slice(0, 12),
      rows: kids.map((k) => ({ id: k.id, options: k.options, supplier_sku: k.supplier_sku ?? "", sku: k.sku, cost: k.cost_price != null ? String(k.cost_price) : "", price: k.sell_price != null ? k.sell_price.toFixed(2) : "", qty: String(k.keep_qty ? k.keep_min ?? k.keep_qty : k.stock_qty ?? ""), weight: k.weight_g != null ? String(k.weight_g) : "", image: k.image ?? "" })),
    };
  })() : null;
  const choice = ep?.prompt_choice ? (JSON.parse(ep.prompt_choice) as PromptChoice) : null;
  // Opened from the Image studio: its pictures (main first) are already picked, and its details become the notes.
  const preRoom = sp.room ? listRoomPhotos(Number(sp.room)).map((p) => ({ id: p.id, file: p.file })) : [];
  const job = sp.studio ? getJob(Number(sp.studio)) : null;
  const st = studioSettings();
  const studio = { ready: studioReady(), kinds: st.kinds, on: st.auto && !preRoom.length && !sp.edit, fromStudio: !!job, notes: job?.details ?? "" };
  const suppliers = listSuppliers().map((s) => ({ id: s.id, name: s.name, short_code: s.short_code }));
  const accounts = accountOptions();
  return (
    <>
      {editing ? (
        <>
          <h1>Change {editing.sku}</h1>
          <p className="hint" style={{ marginTop: -8 }}>Everything you entered for this product is filled in. Change anything, then press Save changes and rewrite listings at the bottom: the SKUs, prices, variations and accounts are updated and every listing is written again. <Link href={`/products/${editing.id}`}>Back to the product without changing anything</Link></p>
          <StartNewProduct />
        </>
      ) : <h1>Add product</h1>}
      <NewProductForm editing={editing} suppliers={suppliers} accounts={accounts} prompts={pickerProps(choice)} categories={categoryPickerProps(editing ? ep?.category_id ?? null : lastProductCategory())} charts={chartsForPicker()} room={roomForPicker()} preRoom={preRoom} studio={studio}
        defaults={productDefaults()}
        reqAccounts={accounts.map((a) => {
          const s = getAccountSettings(a.id);
          return { id: a.id, channel: a.channel, label: marketplaceLabel(a.channel), hasCondition: !!s.condition, hasHandling: !!s.handling_days };
        })}
        summary={{
          postage: postageCosts(),
          accounts: activeAccounts().filter((a) => a.active).map((a) => {
            const s = getAccountSettings(a.id);
            return { id: a.id, channel: a.channel, label: `${marketplaceLabel(a.channel)}: ${a.name}`, fees: feesFor(a), markup: { pct: Number(s.price_markup_pct) || 0, add: Number(s.price_add) || 0, ending: s.price_ending || "", addVat: s.vat_inclusive === "No" ? Number(s.vat_rate) || 0 : 0 } };
          }),
        }} />
    </>
  );
}
