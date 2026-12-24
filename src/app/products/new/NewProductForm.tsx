"use client";
import { useActionState, useRef, useState } from "react";
import Link from "next/link";
import { createProduct, type FormState } from "@/app/actions";
import { SubmitButton } from "@/components/SubmitButton";
import { AccountPicker } from "@/components/AccountPicker";
import { ProductCategoryPicker } from "@/components/ProductCategoryPicker";
import { SizeChartPicker } from "@/components/SizeChartPicker";
import { PromptPicker } from "@/components/PromptPicker";
import { PhotoDrop, type RoomGroup } from "@/components/PhotoDrop";
import { KeepOriginal, setField } from "./FillFromPhotos";
import { SkuBoxes } from "./SkuBoxes";
import { clearFormMemory, formNotSent, FormMemory, markFormSent, wasFormSent } from "@/components/FormMemory";
import { useRouter } from "next/navigation";
import { stampSent } from "@/lib/keepDraft";
import { LAST_MADE } from "./StartNewProduct";
import { useEffect } from "react";
import { CONDITIONS, HANDLING_DAYS, fitsParcelType, PARCEL_TYPES, parcelType, toGrams } from "@/lib/basics";
import type { ProductDefaults } from "@/lib/settings";
import { saveProductDefaultsAction } from "@/app/workflow-actions";
import { isStaleAppError, reloadForUpdate } from "@/components/staleApp";
import { RequiredFields, type ReqAccount } from "./RequiredFields";
import { ChannelFields } from "@/components/ChannelFields";
import { VariationBuilder } from "./VariationBuilder";
import { AudienceCheck } from "./AudienceCheck";
import { AiReadAll } from "./AiReadAll";
import { ReviewBeforeCreate, REVIEW_APPLY, type ReviewData, type ReviewResult } from "./ReviewBeforeCreate";
import { ProfitSummary, type SummaryAccount } from "./ProfitSummary";
import { toCm, type PostageTable } from "@/lib/profitCalc";
import { StudioKinds } from "@/components/StudioKinds";
import type { StudioKind } from "@/lib/studioKinds";

type StudioProps = { ready: boolean; kinds: StudioKind[]; on: boolean; fromStudio: boolean; notes: string };

type Acc = Parameters<typeof AccountPicker>[0]["accounts"];

const COUNTRIES = ["United Kingdom", "China", "Turkey", "Bangladesh", "India", "Pakistan", "Vietnam", "Portugal", "Italy", "Poland", "Romania", "Sri Lanka", "Cambodia"];
const TARGETS = ["Men", "Women", "Unisex Adults", "Boys", "Girls", "Unisex Kids", "Baby", "Teens"];

type Size = { l: string; w: string; h: string; unit: string };

/** L × W × H boxes. */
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

/** Picks a Royal Mail parcel type and fills the size boxes with it. It stays picked when a smaller real size is typed. */
function ParcelTypePicker({ type, onType, size, onChange }: { type: string; onType: (t: string) => void; size: Size; onChange: (s: Size) => void }) {
  // The size typed before a type was picked, put back by "My own size".
  const own = useRef<Size | null>(null);
  return (
    <select
      name="pkg_type"
      aria-label="Parcel type"
      value={type}
      onChange={(e) => {
        const t = parcelType(e.target.value);
        onType(t?.key ?? "");
        if (!type) own.current = size;
        if (t) onChange({ l: String(t.cm[0]), w: String(t.cm[1]), h: String(t.cm[2]), unit: "cm" });
        else onChange(own.current ?? { l: "", w: "", h: "", unit: "cm" });
      }}
    >
      <option value="">My own size, Evri price</option>
      {PARCEL_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label} · {t.cm.join(" × ")} cm, {t.maxG < 1000 ? `${t.maxG}g` : `${t.maxG / 1000}kg`}</option>)}
    </select>
  );
}

type Wt = { value: string; unit: string };

/** Weight box. */
function Weight({ name, wt, onChange }: { name: string; wt: Wt; onChange: (w: Wt) => void }) {
  return (
    <div className="wt">
      <input name={name} inputMode="decimal" placeholder="e.g. 350" value={wt.value} onChange={(e) => onChange({ ...wt, value: e.target.value })} />
      <select name={`${name}_unit`} value={wt.unit} onChange={(e) => onChange({ ...wt, unit: e.target.value })}>{["g", "kg", "oz", "lb"].map((u) => <option key={u}>{u}</option>)}</select>
    </div>
  );
}

/** A product opened again from its page ("← Back to Add product"): its entries, saved back into it. */
export type Editing = {
  id: number;
  sku: string;
  /** Kept as an exact count ("I have stock"). */
  ownStock?: boolean;
  values: Record<string, string>;
  accounts: number[];
  prices: Record<number, { pct: string; gbp: string; price: string; last: "pct" | "gbp" | "price" }>;
  photos: number;
  /** The product's photos, shown so the seller sees what it has. */
  images: string[];
  rows: { id: number; options: Record<string, string>; supplier_sku: string; sku: string; cost: string; price: string; qty: string; weight: string; image: string }[];
};

export function NewProductForm({ editing = null, suppliers, accounts, prompts, categories, charts, room, preRoom = [], studio, summary, defaults, reqAccounts }: { editing?: Editing | null; suppliers: { id: number; name: string; short_code: string | null }[]; accounts: Acc; prompts: React.ComponentProps<typeof PromptPicker>; categories: React.ComponentProps<typeof ProductCategoryPicker>; charts: Record<number, { image: string | null; text: string | null; from: string }>; room: RoomGroup[]; preRoom?: { id: number; file: string }[]; studio?: StudioProps; summary: { accounts: SummaryAccount[]; postage: PostageTable }; defaults: ProductDefaults; reqAccounts: ReqAccount[] }) {
  const [studioOn, setStudioOn] = useState(!!studio?.on);
  // Keep my original photos: no picture edits and no Gemini pictures for this product.
  const [keepOriginal, setKeepOriginal] = useState(defaults.photo_mode === "original");
  const [state, action] = useActionState<FormState, FormData>(createProduct, undefined);
  const [supplierId, setSupplierId] = useState("");
  const [sellPrice, setSellPrice] = useState("");
  const [costPrice, setCostPrice] = useState("");
  // The price picked in Price and profit (as a base), if any: the variation table shows it instead of your own price.
  const [priceInUse, setPriceInUse] = useState<number | null>(null);
  // New products start with the saved Product defaults (Settings → Defaults and cut-offs); a half-typed product restores over them.
  const [size, setSize] = useState<Size>(defaults.size);
  const [wt, setWt] = useState<Wt>(defaults.weight);
  const [pkgType, setPkgType] = useState<string>(defaults.parcel_type);
  const pType = parcelType(pkgType);
  const tooHeavy = !!pType && (toGrams(wt.value, wt.unit) ?? 0) > pType.maxG;
  const bigger = pType?.key === "medium_parcel" ? "Royal Mail has no bigger type here: pick My own size." : "Pick a bigger parcel type.";
  const cm = [size.l, size.w, size.h].map((x) => toCm(Number(x), size.unit));
  const tooLarge = !!pType && cm.every((x) => x > 0) && !fitsParcelType(pType, cm);
  const [savedMsg, setSavedMsg] = useState("");
  const [tooBig, setTooBig] = useState("");
  const saveDefaults = async () => {
    const el = document.querySelector("form.add-product") as HTMLFormElement | null;
    if (!el) return;
    const fd = new FormData(el);
    const keep = ["stock_qty", "b_condition", "b_material", "b_target", "b_care", "b_origin", "b_handling_days", "pkg_type", "b_size_l", "b_size_w", "b_size_h", "b_size_unit", "b_weight", "b_weight_unit"];
    // An exact count belongs to this product, so it is not saved as the quantity for new listings.
    const isCount = fd.get("stock_mode") === "own" || editing?.ownStock;
    const d = Object.fromEntries(keep.filter((k) => !(k === "stock_qty" && isCount)).map((k) => [k, String(fd.get(k) ?? "")]));
    setSavedMsg("Saving...");
    try {
      await saveProductDefaultsAction(d);
      setSavedMsg("Saved. Every new product starts with these.");
    } catch (e) {
      if (isStaleAppError(e) && reloadForUpdate()) return;
      setSavedMsg("Could not save. Try again.");
    }
  };
  // A product that was started but never written is brought back when the page opens. Say so, so its key
  // features, SKUs and variations are not taken into a different product by mistake.
  const [leftover, setLeftover] = useState<string[]>([]);
  // Where this form is kept in the browser while moving with Back and Next: one for a new product, one per product changed.
  const memKey = editing ? `addproduct:edit:${editing.id}` : "addproduct";
  // Just made a product and came back with Back: it opens again, filled in, until a new product is started.
  const router = useRouter();
  const [justMade] = useState(() => typeof window !== "undefined" && !editing && wasFormSent("addproduct"));
  useEffect(() => {
    if (editing) return;
    let popped = false;
    try {
      popped = sessionStorage.getItem("lf.popped") === "/products/new";
      sessionStorage.removeItem("lf.popped");
    } catch {}
    const last = (() => {
      try {
        return Number(localStorage.getItem(LAST_MADE)) || 0;
      } catch {
        return 0;
      }
    })();
    if (popped && justMade && last) router.replace(`/products/new?edit=${last}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (editing) return;
    try {
      const f = JSON.parse(localStorage.getItem("form:addproduct") || "{}") as Record<string, string>;
      const v = JSON.parse(localStorage.getItem("form:addproduct:variations") || "null") as { rows?: unknown[] } | null;
      const has = (k: string) => typeof f[k] === "string" && f[k].trim() !== "";
      setLeftover([
        has("supplier_sku") && `supplier SKU ${f.supplier_sku.trim()}`,
        has("source_url") && "the link",
        has("b_features") && "key features",
        has("b_cost") && "cost",
        has("b_price") && "price",
        has("notes") && "notes for the AI",
        v?.rows?.length ? `${v.rows.length} variation${v.rows.length > 1 ? "s" : ""}` : "",
      ].filter((x): x is string => !!x));
    } catch {
      /* storage off */
    }
  }, []);
  // Editing: put the product's entries in the boxes (the way typing would, so every box that depends on them follows),
  // and its variations into the table.
  useEffect(() => {
    if (!editing) return;
    const el = document.querySelector("form.add-product") as HTMLFormElement | null;
    if (!el) return;
    // Changes made here before, kept while moving with Back and Next: those are put back instead (by the form memory).
    const kept = (k: string) => {
      try {
        return !!localStorage.getItem(`form:${k}`);
      } catch {
        return false;
      }
    };
    if (kept(memKey)) {
      if (!kept(`${memKey}:variations`) && editing.rows.length) window.dispatchEvent(new CustomEvent("lf:load-rows", { detail: { main: editing.sku, rows: editing.rows } }));
      return;
    }
    const fill = () => {
      for (const [k, v] of Object.entries(editing.values)) if (v !== "") { setField(el, k, v); el.querySelector(`[name="${k}"]`)?.classList.remove("ai-filled"); }
    };
    fill();
    const t = setTimeout(fill, 300);
    if (editing.rows.length) window.dispatchEvent(new CustomEvent("lf:load-rows", { detail: { main: editing.sku, rows: editing.rows } }));
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const startFresh = () => {
    stampSent();
    clearFormMemory("addproduct");
    clearFormMemory("addproduct:variations");
    clearFormMemory("addproduct:sku");
    window.location.reload();
  };
  // Sending failed (the page stayed): keep what was typed for next time.
  useEffect(() => {
    if (state?.error) formNotSent(memKey);
  }, [state]);
  // Check before the SKUs are created: Write listings first opens the review; Create SKUs and write listings sends.
  const formRef = useRef<HTMLFormElement>(null);
  const reviewed = useRef(false);
  const [review, setReview] = useState<ReviewData | null>(null);
  const [reviewNotes, setReviewNotes] = useState("");
  const [reviewSku, setReviewSku] = useState("");
  const buildReview = (el: HTMLFormElement): ReviewData => {
    const fd = new FormData(el);
    const g = (k: string) => String(fd.get(k) ?? "").trim();
    const pickText = (name: string) => {
      const sel = el.querySelector<HTMLSelectElement>(`select[name="${name}"]`);
      return sel && sel.value ? sel.selectedOptions[0]?.text ?? "" : "";
    };
    let rows: { options: Record<string, string>; sku: string; price: string; qty: string }[] = [];
    try { rows = JSON.parse(g("var_rows") || "[]"); } catch {}
    const main = rows.length ? g("var_base") : g("sku") || (editing?.sku ?? "");
    const ai = g("ai_sku");
    const mainNote = main
      ? `${rows.length ? "Each variation's SKU starts with it." : "Used as the SKU."} A SKU already used in ListFlow gets -2, -3...`
      : ai ? `Empty: a short SKU is made from "${ai}" (e.g. ${ai.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w.slice(0, 3).toUpperCase()).join("-")}).` : "Empty: the AI makes a short SKU once it has read the product.";
    const ticked = fd.getAll("account_ids").map(Number);
    let picked: Record<string, { price?: number }> = {};
    try { picked = JSON.parse(g("target_prices") || "{}"); } catch {}
    const prices = summary.accounts.filter((a) => ticked.includes(a.id)).map((a): [string, string] => {
      const p = picked[String(a.id)]?.price;
      return [a.label, p ? `£${Number(p).toFixed(2)}` : g("b_price") ? `My price £${Number(g("b_price")).toFixed(2)} + markup` : "No price yet"];
    });
    return {
      main,
      mainNote,
      rows: rows.map((r) => ({ label: Object.values(r.options).join(" / "), sku: r.sku, price: r.price, qty: r.qty })),
      facts: [
        ["Category", pickText("product_category_id")],
        ["AI prompt", pickText("prompt_category_id")],
        ["Who it is for", g("b_target")],
        ["Supplier", pickText("supplier_id")],
        ["Cost price", g("b_cost") ? `£${g("b_cost")}` : ""],
        ["My selling price", g("b_price") ? `£${g("b_price")}` : ""],
        ["Quantity", g("stock_qty")],
        ["Weight", g("b_weight") ? `${g("b_weight")} ${g("b_weight_unit")}` : ""],
        ["Accounts", `${ticked.length} ticked`],
      ],
      prices,
    };
  };
  const confirmReview = (r: ReviewResult) => {
    setReviewNotes(r.notes);
    // SKU, price and quantity changes go to the variation table (or, without variations, the SKU goes as typed).
    if (r.rows.length) window.dispatchEvent(new CustomEvent(REVIEW_APPLY, { detail: { main: r.mainChanged ? r.main : null, rows: r.rows } }));
    else setReviewSku(r.mainChanged ? r.main : "");
    setReview(null);
    reviewed.current = true;
    // Sent once the table and the hidden boxes show the changes.
    requestAnimationFrame(() => requestAnimationFrame(() => formRef.current?.requestSubmit()));
  };
  const sup = suppliers.find((x) => String(x.id) === supplierId);
  const short = sup ? (sup.short_code?.trim() || sup.name.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w[0]).join("").toUpperCase()) : "";
  return (
    <form ref={formRef} action={action} className="stack add-product" onKeyDown={(e) => {
      // Enter in a one-line box does not send the form half-way through.
      if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") e.preventDefault();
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
      // First the check before the SKUs are created.
      if (!reviewed.current) {
        e.preventDefault();
        setReview(buildReview(e.currentTarget));
        return;
      }
      reviewed.current = false;
      markFormSent(memKey);
    }}>
      {editing && <input type="hidden" name="edit_id" value={editing.id} />}
      {editing && editing.photos > 0 && <input type="hidden" name="kept_photos" value={editing.photos} />}
      <input type="hidden" name="review_notes" value={reviewNotes} />
      <input type="hidden" name="review_sku" value={reviewSku} />
      {review && <ReviewBeforeCreate editing={!!editing} data={review} onBack={() => setReview(null)} onConfirm={confirmReview} />}
      {state?.error && <p className="warn">{state.error}</p>}
      {leftover.length > 0 && !state?.error && (
        <div className="warn row" style={{ justifyContent: "space-between" }}>
          <span>This form still has a product you started but did not write: {leftover.join(", ")}. Starting a different product? Start fresh so nothing from it goes into the new listing.</span>
          <span className="row">
            <button type="button" onClick={startFresh}>Start fresh</button>
            <button type="button" className="secondary" onClick={() => setLeftover([])}>Keep it, same product</button>
          </span>
        </div>
      )}
      {tooBig && <p className="warn">{tooBig}</p>}

      <div className="card stack">
        <h2 style={{ marginTop: 0 }}>1. Photos and link</h2>
        {studio?.fromStudio && <p className="ok" style={{ margin: 0 }}>Your Image studio pictures are added below, main image first. Fill in the rest and press Write listings.</p>}
        {editing && (
          <div className="stack" style={{ gap: 6 }}>
            {editing.images.length > 0 && <div className="kept-photos">{editing.images.map((n) => <img key={n} src={`/files/${n}`} alt="" />)}</div>}
            <p className="hint" style={{ margin: 0 }}>This product has {editing.photos} photo{editing.photos === 1 ? "" : "s"}{editing.photos ? " (above)" : ""}; they stay as they are. Photos added here are put after them. Arrange or remove photos on the product page.</p>
          </div>
        )}
        <div data-field="photos"><PhotoDrop room={room} preselect={preRoom} canMarkRef keepKey={`photos:${memKey}`} /></div>
        <input type="hidden" name="photo_mode" value={keepOriginal ? "original" : "auto"} />
        <KeepOriginal on={keepOriginal} onChange={(on) => { setKeepOriginal(on); if (on) setStudioOn(false); }} />
        {!keepOriginal && studio?.ready && (
          <label className="check">
            <input type="checkbox" name="studio_on" value="1" checked={studioOn} onChange={(e) => setStudioOn(e.target.checked)} />
            <span>
              <strong>Also make listing pictures with Gemini</strong>
              <span className="hint">Made once the listing is written, from your photos and its facts, in the style of your <Link href="/studio#skill">Gemini instructions</Link>, and added to the product.</span>
            </span>
          </label>
        )}
        {!keepOriginal && studio?.ready && studioOn && (
          <>
            <StudioKinds selected={studio.kinds} />
            <label>
              Anything else for the pictures (optional)
              <textarea name="studio_extra" rows={2} placeholder="e.g. Christmas feel. Lifestyle with a girl aged 6. Navy and gold." />
            </label>
          </>
        )}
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
            <span className="hint">{short ? <>SKUs will start with <strong>{short}-</strong>, e.g. {short}-Hoodie-BLK-S.</> : <>For the SKU shop code. <Link href="/suppliers">Suppliers</Link></>}</span>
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

      <div className="card stack" id="category">
        <h2 style={{ marginTop: 0 }}>2. Category, AI prompt and who it is for</h2>
        <p className="hint" style={{ margin: 0 }}>These decide each marketplace&apos;s category and details like eBay&apos;s Department, so a wrong one is the most common reason a listing is refused. They stay picked for your next product: check them each time.</p>
        <AiReadAll form="form.add-product" room={room} supplierId={supplierId} keepKey={`shots:${memKey}`} />
        <div className="grid2">
          <ProductCategoryPicker {...categories} />
          <label data-field="target">
            Who is it for
            <input name="b_target" defaultValue={defaults.target} placeholder="e.g. Men, Unisex Adults, or Boys aged 5 to 13" />
            <span className="target-chips">
              {TARGETS.map((t) => (
                <button key={t} type="button" className="chip" onClick={(e) => {
                  const box = (e.currentTarget.closest("label") as HTMLElement).querySelector<HTMLInputElement>('input[name="b_target"]');
                  if (box && setField(box.form!, "b_target", t)) box.classList.remove("ai-filled");
                }}>{t}</button>
              ))}
            </span>
            <span className="hint">Sets Department and gender on every channel. Unisex goes as eBay&apos;s &quot;Unisex Adults&quot; or &quot;Unisex Kids&quot;.</span>
          </label>
        </div>
        <PromptPicker {...prompts} />
        <AudienceCheck form="form.add-product" />
        <SizeChartPicker variant="product" charts={charts} selected={categories.selected} room={room} />
        <label>
          Key features
          <textarea name="b_features" rows={4} placeholder={"One per line, e.g.\nBrushed fleece lining\nFront kangaroo pocket\nElasticated waist with drawcord"} />
          <span className="hint">The AI builds the bullet points and description around these. Facts you know beat guesses from the photos.</span>
        </label>
        <h3 style={{ margin: "8px 0 0" }}>Marketplace required details</h3>
        <p className="hint" style={{ margin: 0 }}>What each marketplace needs for this category, e.g. Amazon&apos;s Fabric Type or eBay&apos;s Department. Your last values for the category are filled in. Filling them here means nothing stops the listing later.</p>
        <ChannelFields mode="new" form="form.add-product" />
      </div>

      <div className="card stack">
        <h2 style={{ marginTop: 0 }}>3. Price, stock and variations</h2>
        <fieldset className="box price-profit">
          <legend>Price and profit on each channel</legend>
          <div className="grid2">
            <label>
              Quantity
              <input name="stock_qty" inputMode="numeric" defaultValue={defaults.quantity} />
              <span className="hint">
                {editing?.ownStock ? "You hold this stock: change its exact count on the Stock page, not here." : "I have stock: your exact count. Pick up from supplier: the minimum channels show, more when it sells fast."}
              </span>
            </label>
            {!editing && (
              <label>
                How you stock it
                <select name="stock_mode" defaultValue="pickup">
                  <option value="pickup">Pick up from supplier</option>
                  <option value="own">I have stock</option>
                </select>
              </label>
            )}
            <label data-field="size">
              Parcel size (L × W × H)
              <ParcelTypePicker type={pkgType} onType={setPkgType} size={size} onChange={setSize} />
              <Dims prefix="b_size" units={["cm", "mm", "in"]} size={size} onChange={setSize} />
              {pType && !tooLarge && <span className="hint">Royal Mail&apos;s largest size is filled in. If yours is smaller, type its real size: it stays a {pType.label}.</span>}
              {pType && tooLarge && <span className="warn" style={{ fontWeight: 400 }}>Too big for a {pType.label} (up to {pType.cm.join(" × ")} cm). {bigger}</span>}
            </label>
            <label data-field="weight">
              Weight
              <Weight name="b_weight" wt={wt} onChange={setWt} />
              <span className="hint">{pType ? "Parcel type and weight set the Royal Mail postage." : "Size and weight set the postage (Evri band)."}</span>
              {pType && tooHeavy && <span className="warn" style={{ fontWeight: 400 }}>Too heavy for a {pType.label}: Royal Mail takes up to {pType.maxG < 1000 ? `${pType.maxG}g` : `${pType.maxG / 1000}kg`}. {bigger}</span>}
            </label>
          </div>
          {/* The parcel for shipping is the same size and weight. */}
          <input type="hidden" name="pkg_l" value={size.l} />
          <input type="hidden" name="pkg_w" value={size.w} />
          <input type="hidden" name="pkg_h" value={size.h} />
          <input type="hidden" name="pkg_unit" value={size.unit} />
          <input type="hidden" name="pkg_weight" value={wt.value} />
          <input type="hidden" name="pkg_weight_unit" value={wt.unit} />
          <ProfitSummary
            initialTargets={editing?.prices}
            keepKey={editing ? `p${editing.id}` : "new"}
            accounts={summary.accounts}
            postage={summary.postage}
            onPriceInUse={setPriceInUse}
            inputs={
              <div className="grid2 price-inputs">
                <label>
                  Cost price inc. VAT (£)
                  <input name="b_cost" inputMode="decimal" value={costPrice} onChange={(e) => setCostPrice(e.target.value)} placeholder="What you pay the supplier per item" />
                </label>
                <label data-field="price">
                  My selling price (£)
                  <input name="b_price" inputMode="decimal" value={sellPrice} onChange={(e) => setSellPrice(e.target.value)} placeholder="e.g. 19.99" />
                  <span className="hint">The price you have in mind. Each account&apos;s own markup is added on top. Below, pick for each account: your price, or the AI&apos;s cheaper end, AI price or dearer end.</span>
                </label>
              </div>
            }
          />
        </fieldset>
        <VariationBuilder memoryKey={memKey} productId={editing?.id} code={short} sellPrice={priceInUse != null ? priceInUse.toFixed(2) : sellPrice} costPrice={costPrice} defaultQty={defaults.quantity} weight={wt} skuBox={<SkuBoxes code={short} />} />
      </div>

      <div className="card stack">
        <h2 style={{ marginTop: 0 }}>4. Where to list it</h2>
        <div data-field="accounts"><AccountPicker accounts={accounts} selected={editing ? editing.accounts : accounts.map((a) => a.id)} /></div>
      </div>

      <details className="card stack more-details" id="more-details">
        <summary><strong>More details</strong> <span className="hint">Optional. Your saved defaults are already filled in, and the AI writes the rest from the photos and link.</span></summary>
        <div className="grid2">
          <label data-field="condition">
            Condition
            <select name="b_condition" defaultValue={defaults.condition}>
              <option value="">Account default</option>
              {CONDITIONS.map((c) => <option key={c}>{c}</option>)}
            </select>
          </label>
          <label data-field="handling">
            Handling time
            <select name="b_handling_days" defaultValue={defaults.handling_days}>
              <option value="">Account default</option>
              {HANDLING_DAYS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <label>Material<input name="b_material" defaultValue={defaults.material} placeholder="e.g. 80% cotton, 20% polyester" /></label>
          <label data-field="origin">
            Country of origin
            <input name="b_origin" list="countries" defaultValue={defaults.origin} placeholder="e.g. Turkey" />
            <datalist id="countries">{COUNTRIES.map((c) => <option key={c} value={c} />)}</datalist>
          </label>
          <label>
            Washing and care
            <textarea name="b_care" rows={4} defaultValue={defaults.care} placeholder="e.g. Machine wash at 30°C. Do not tumble dry." />
          </label>
        </div>
        <label>
          Anything else for the AI
          <textarea name="notes" rows={3} defaultValue={studio?.notes || undefined} placeholder="e.g. Pack of 3. Mention it is a great gift." />
        </label>
        <div className="row">
          <button type="button" className="secondary" onClick={saveDefaults}>Save as my defaults</button>
          <span className="hint">{savedMsg || "Keeps quantity, condition, material, size, weight, who it is for, origin, care and handling time for every new product."}</span>
        </div>
      </details>

      <RequiredFields form="form.add-product" accounts={reqAccounts} />
      <div className="row">
        {editing ? (
          <>
            <SubmitButton pending="Saving and writing the listings again... about a minute">Save changes and rewrite listings</SubmitButton>
            <Link className="button secondary" href={`/products/${editing.id}`}>Back to the product</Link>
            <span className="hint">The SKUs, prices, variations and accounts are updated, then every listing is written again with your changes.</span>
          </>
        ) : (
          <>
            <SubmitButton pending="Writing listings... this takes about a minute">Write listings with AI</SubmitButton>
            <button type="button" className="secondary" onClick={startFresh}>Clear the form</button>
            <span className="hint">Next: check each channel&apos;s listing, then publish. You can come back here from the product page to change anything.</span>
          </>
        )}
      </div>
      <FormMemory form="form.add-product" storageKey={memKey} extraKeys={editing ? [`${memKey}:variations`] : ["addproduct:variations", "addproduct:sku"]} skip={["prompt_category_text"]} />
    </form>
  );
}
