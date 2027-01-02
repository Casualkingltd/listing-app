import { withoutSupplierBrand } from "../supplierBrand";
import { db, type Account } from "../db";
import { getListings, getProduct, type Product } from "../products";
import { listVariants } from "../variants";
import { forAmazon } from "../amazonPhotos";
import { accountSku, getAccountSettings } from "../accountSettings";
import { parseJson } from "../basics";
import { log } from "../connectors/common";
import { amazonAsins } from "../connectors/amazon";
import {
  AplusError, aplusReady, aplusStatus, linkAsins, localeOf, saveAplus, submitAplus, uploadAplusImage, validateAplus,
  type AplusMessage, type ContentDocument,
} from "../connectors/amazonAplus";
import { applyCopy, writeAplusCopy } from "./ai";
import { makePictures, PicturesError } from "./design";
import { withFix } from "./fix";
import { blankDoc, emptyAmazon, MODULE_KEYS, type AmazonSide, type AplusDoc, type Module } from "./types";

export type AplusRow = {
  product_id: number;
  account_id: number;
  doc: AplusDoc;
  amazon: AmazonSide;
  brand_amazon: AmazonSide;
  instructions: string;
  error: string | null;
  busy: boolean;
  updated_at: string;
};

type Raw = { product_id: number; account_id: number; doc: string; amazon: string | null; brand_amazon: string | null; instructions: string | null; error: string | null; busy_at: string | null; updated_at: string };

/** Fills fields an older saved document may lack. */
function normalise(d: Partial<AplusDoc> | null): AplusDoc {
  const b = blankDoc();
  if (!d) return b;
  return {
    engine: d.engine ?? null,
    style: d.style ?? "",
    theme: { ...b.theme, ...d.theme },
    modules: MODULE_KEYS.map((k) => {
      const blank = b.modules.find((m) => m.key === k)!;
      const m = d.modules?.find((x) => x.key === k);
      return m ? { ...blank, ...m, items: blank.items.map((it, i) => ({ ...it, ...m.items?.[i] })) } : blank;
    }),
    brand: { ...b.brand, ...d.brand, images: { ...b.brand.images, ...d.brand?.images } },
    made: d.made ?? [],
    notes: d.notes ?? [],
  };
}

const hydrate = (r: Raw): AplusRow => ({
  product_id: r.product_id,
  account_id: r.account_id,
  doc: normalise(parseJson<AplusDoc>(r.doc)),
  amazon: { ...emptyAmazon(), ...parseJson<AmazonSide>(r.amazon) },
  brand_amazon: { ...emptyAmazon(), ...parseJson<AmazonSide>(r.brand_amazon) },
  instructions: r.instructions ?? "",
  error: r.error,
  // A background job counts as running for up to 30 minutes (Gemini takes a while per picture) (after a restart it is simply over).
  busy: !!r.busy_at && Date.parse(r.busy_at + "Z") > Date.now() - 30 * 60_000,
  updated_at: r.updated_at,
});

export function getAplus(productId: number, accountId: number): AplusRow {
  const r = db().prepare(`SELECT * FROM aplus WHERE product_id = ? AND account_id = ?`).get(productId, accountId) as Raw | undefined;
  if (r) return hydrate(r);
  return { product_id: productId, account_id: accountId, doc: blankDoc(), amazon: emptyAmazon(), brand_amazon: emptyAmazon(), instructions: "", error: null, busy: false, updated_at: "" };
}

/** Every A+ record of a product, for the product page summary. */
export function listAplus(productId: number): AplusRow[] {
  return (db().prepare(`SELECT * FROM aplus WHERE product_id = ?`).all(productId) as Raw[]).map(hydrate);
}

export function saveAplusRow(productId: number, accountId: number, patch: Partial<Pick<AplusRow, "doc" | "amazon" | "brand_amazon" | "instructions" | "error">>) {
  const cur = getAplus(productId, accountId);
  const next = { ...cur, ...patch };
  db()
    .prepare(
      `INSERT INTO aplus (product_id, account_id, doc, amazon, brand_amazon, instructions, error, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(product_id, account_id) DO UPDATE SET doc = excluded.doc, amazon = excluded.amazon, brand_amazon = excluded.brand_amazon,
       instructions = excluded.instructions, error = excluded.error, updated_at = excluded.updated_at`,
    )
    .run(productId, accountId, JSON.stringify(next.doc), JSON.stringify(next.amazon), JSON.stringify(next.brand_amazon), next.instructions, next.error);
}

function setBusy(productId: number, accountId: number, busy: boolean) {
  db().prepare(`INSERT OR IGNORE INTO aplus (product_id, account_id, doc) VALUES (?, ?, ?)`).run(productId, accountId, JSON.stringify(blankDoc()));
  db().prepare(`UPDATE aplus SET busy_at = ? WHERE product_id = ? AND account_id = ?`).run(busy ? new Date().toISOString().slice(0, 19).replace("T", " ") : null, productId, accountId);
}

/** Runs a slow step in the background (AI, drawing, sending), keeping its error on the record. */
export function inBackground(productId: number, accountId: number, job: () => Promise<void>) {
  setBusy(productId, accountId, true);
  saveAplusRow(productId, accountId, { error: null });
  job()
    .catch((e) => {
      const msg = e instanceof AplusError ? `${e.message} ${e.messages.map((m) => m.message).join(" | ")}` : e instanceof Error ? e.message : String(e);
      saveAplusRow(productId, accountId, { error: msg.slice(0, 2000) });
    })
    .finally(() => setBusy(productId, accountId, false));
}

// ---------- What the AI and the pictures work from ----------

/** The seller's A+ instructions used for every product that has none of its own. */
export function defaultInstructions(): string {
  return (db().prepare(`SELECT value FROM settings WHERE key = 'aplus_prompt'`).get() as { value: string } | undefined)?.value ?? "";
}

export function saveDefaultInstructions(text: string) {
  db().prepare(`INSERT INTO settings (key, value) VALUES ('aplus_prompt', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(text);
}

export function productPhotos(p: Product, doc?: AplusDoc): string[] {
  const kids = listVariants(p.id).map((k) => k.image).filter((i): i is string => !!i);
  // Pictures made for one other channel (e.g. the Image studio's eBay hero with badges) never go into A+.
  let only: Record<string, string> = {};
  try {
    only = p.channel_only ? JSON.parse(p.channel_only) : {};
  } catch {}
  // Nor do photos with seller or delivery badges, which Amazon refuses.
  return [...new Set([...forAmazon([...p.images.filter((i) => !only[i] || only[i] === "amazon"), ...kids]), ...(doc?.made ?? [])])];
}

function brandFor(p: Product, accountId: number) {
  const own = getAccountSettings(accountId).brand?.trim();
  const amazon = (db().prepare(`SELECT value FROM settings WHERE key = 'amazon_brand'`).get() as { value: string } | undefined)?.value?.trim();
  return own || amazon || p.master?.brand || "";
}

function categoryName(p: Product) {
  if (!p.category_id) return null;
  const r = db().prepare(`SELECT name FROM product_categories WHERE id = ?`).get(p.category_id) as { name: string } | undefined;
  return r?.name ?? null;
}

/** The AI writes all the words (and picks colours), then every picture is drawn. */
export async function writeAndDraw(productId: number, accountId: number) {
  const p = getProduct(productId);
  if (!p) throw new Error("Product not found.");
  const row = getAplus(productId, accountId);
  const amazon = getListings(p.id).amazon?.parsed as { title?: string; bullet_points?: string[]; description?: string } | undefined;
  const photos = productPhotos(p, row.doc);
  const copy = await writeAplusCopy({
    brand: brandFor(p, accountId),
    title: amazon?.title || p.title || p.master?.product_name || p.sku,
    category: categoryName(p),
    bullets: amazon?.bullet_points ?? p.master?.key_features ?? [],
    description: amazon?.description ?? p.master?.summary ?? "",
    facts: (p.master?.specifications ?? []).map((s) => `${s.name}: ${s.value}`),
    notes: p.notes && withoutSupplierBrand(p.notes),
    instructions: row.instructions.trim() || defaultInstructions(),
    photos: p.images,
  });
  const doc = applyCopy(row.doc, copy, p.images);
  saveAplusRow(productId, accountId, { doc });
  // New words: every picture is made again.
  await redraw(productId, accountId, doc, new Set(["hero", "features", "closeups", "audience", "closing", "brand"]));
}

/** Makes the pictures (Gemini: only those that changed, or those in `force`), saving after each one. */
export async function redraw(productId: number, accountId: number, doc: AplusDoc, force: Set<string> = new Set()) {
  const p = getProduct(productId);
  if (!p) throw new Error("Product not found.");
  saveAplusRow(productId, accountId, { doc });
  try {
    const done = await makePictures(doc, productPhotos(p, doc), brandFor(p, accountId), force, (d) => saveAplusRow(productId, accountId, { doc: d }));
    saveAplusRow(productId, accountId, { doc: done });
  } catch (e) {
    if (e instanceof PicturesError) saveAplusRow(productId, accountId, { doc: e.doc });
    throw e;
  }
}

/** New products: A+ is written and made on each ticked Amazon account, when the seller has switched it on. */
export function autoAplus(productId: number) {
  if (getSettingValue("aplus_auto") !== "1") return;
  const accounts = db()
    .prepare(`SELECT a.id FROM listing_targets t JOIN accounts a ON a.id = t.account_id WHERE t.product_id = ? AND a.channel = 'amazon' AND a.active = 1`)
    .all(productId) as { id: number }[];
  for (const a of accounts) {
    if (getAplus(productId, a.id).doc.modules.some((m) => m.headline)) continue; // already made: never overwrite the seller's work
    inBackground(productId, a.id, () => writeAndDraw(productId, a.id));
  }
}

export const getSettingValue = (key: string) => (db().prepare(`SELECT value FROM settings WHERE key = ?`).get(key) as { value: string } | undefined)?.value ?? "";
export const setSettingValue = (key: string, value: string) =>
  db().prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, value);

// ---------- Amazon ----------

/** The SKUs of this product on the account: the main SKU and each variation's. */
function skusOn(p: Product, accountId: number) {
  const t = db().prepare(`SELECT sku_prefix FROM listing_targets WHERE product_id = ? AND account_id = ?`).get(p.id, accountId) as { sku_prefix: string | null } | undefined;
  const prefix = t?.sku_prefix ?? getAccountSettings(accountId).sku_prefix ?? "";
  return [accountSku(p.sku, prefix), ...listVariants(p.id).map((k) => accountSku(k.sku, prefix))];
}

/** Asks Amazon for the ASINs of this product's SKUs on the account. */
export async function findAsins(productId: number, accountId: number): Promise<{ asins: string[]; missing: string[] }> {
  const p = getProduct(productId);
  if (!p) throw new Error("Product not found.");
  const found = await amazonAsins(accountId, skusOn(p, accountId));
  return {
    asins: [...new Set(Object.values(found).filter((a): a is string => !!a))],
    missing: Object.entries(found).filter(([, a]) => !a).map(([s]) => s),
  };
}

const crop = (w: number, h: number) => ({ size: { width: { value: w, units: "pixels" }, height: { value: h, units: "pixels" } }, offset: { x: { value: 0, units: "pixels" }, y: { value: 0, units: "pixels" } } });
const img = (id: string, alt: string, w: number, h: number) => ({ uploadDestinationId: id, imageCropSpecification: crop(w, h), altText: (alt || "Product picture").slice(0, 100) });
const txt = (value: string) => ({ value });
const para = (value: string) => ({ textList: [{ value }] });

/** One full-width banner: Amazon's "Standard image header with text" module with the drawn picture
 *  (970 x 600) and no extra text, so it looks exactly like the preview. */
function bannerModule(m: Module, upload: string) {
  return { contentModuleType: "STANDARD_HEADER_IMAGE_TEXT", standardHeaderImageText: { block: { image: img(upload, m.alt || m.headline, 970, 600) } } };
}

async function uploadAll(accountId: number, names: string[], side: AmazonSide) {
  const uploads = { ...side.uploads };
  for (const n of names) if (!uploads[n]) uploads[n] = await uploadAplusImage(accountId, n);
  return uploads;
}

function docName(p: Product, kind: "A+" | "Brand Story") {
  return `ListFlow ${kind} ${p.sku}`.slice(0, 100);
}

async function sendOne(
  accountId: number,
  side: AmazonSide,
  asins: string[],
  build: (uploads: Record<string, string>) => ContentDocument,
  pictures: string[],
  keep: (s: AmazonSide) => void,
): Promise<AmazonSide> {
  const uploads = await uploadAll(accountId, pictures, side);
  // Kept at once, so a later failure does not upload the pictures again or make a second document on Amazon.
  keep({ ...side, uploads });
  const doc = build(uploads);
  const problems = await validateAplus(accountId, doc, asins);
  if (problems.length) throw new AplusError("Amazon found problems before saving.", problems);
  const saved = await saveAplus(accountId, doc, side.key);
  keep({ ...side, uploads, key: saved.key, asins });
  const linkWarn = await linkAsins(accountId, saved.key, asins);
  const subWarn = await submitAplus(accountId, saved.key);
  const msgs = [...saved.warnings, ...linkWarn, ...subWarn].map((m: AplusMessage) => m.message);
  return { ...side, key: saved.key, uploads, asins, status: "SUBMITTED", messages: msgs, submitted_at: new Date().toISOString(), checked_at: new Date().toISOString(), retry: null };
}

/** Uploads the pictures, saves the A+ document (and the Brand Story if on), links the ASINs and submits both. */
export async function sendToAmazon(productId: number, accountId: number, asins: string[]) {
  const p = getProduct(productId);
  const a = db().prepare(`SELECT * FROM accounts WHERE id = ?`).get(accountId) as Account | undefined;
  if (!p || !a || a.channel !== "amazon") throw new Error("Pick an Amazon account.");
  if (!asins.length) {
    // Nothing typed: ask Amazon for the ASINs of this product's SKUs on the account.
    const found = await findAsins(productId, accountId);
    asins = found.asins;
    if (!asins.length) {
      const skus = found.missing.slice(0, 3).join(", ") + (found.missing.length > 3 ? ` and ${found.missing.length - 3} more` : "");
      const t = db().prepare(`SELECT status FROM listing_targets WHERE product_id = ? AND account_id = ?`).get(productId, accountId) as { status: string } | undefined;
      if (t?.status !== "listed")
        throw new Error(withFix("listing", "Publish it first", `This product is not listed on ${a.name} yet, so Amazon has no ASIN to put the A+ content on. Publish it to ${a.name} on the Listing & publish tab. Once Amazon shows it as live (from a few minutes to a few hours), come back and press Send again.`));
      throw new Error(withFix("#asins", "Type the ASINs", `Amazon has not given an ASIN yet for ${skus} on ${a.name}. Either Amazon is still processing the listing (wait a little and press Send again), or it is listed there under other SKUs. If you know the ASINs (Seller Central → Manage All Inventory), type them in the ASINs box and press Send.`));
    }
    saveAplusRow(productId, accountId, { amazon: { ...getAplus(productId, accountId).amazon, asins } });
  }
  const bad = asins.filter((x) => !/^[A-Z0-9]{10}$/.test(x));
  if (bad.length) throw new Error(`These are not ASINs (10 letters and numbers): ${bad.join(", ")}`);
  await aplusReady(accountId);
  const row = getAplus(productId, accountId);
  const mods = row.doc.modules.filter((m) => m.on);
  if (!mods.length) throw new Error("Switch on at least one banner.");
  if (mods.some((m) => !m.image)) throw new Error(withFix(`#m-${mods.find((m) => !m.image)!.key}`, "Show me", "Some banners have no picture yet. Press Save all changes at the bottom first."));
  if (mods.length > 7) throw new Error("Amazon takes at most 7 banners.");
  const locale = localeOf(accountId);

  const keepA = (s: AmazonSide) => saveAplusRow(productId, accountId, { amazon: s });
  const amazon = await sendOne(accountId, row.amazon, asins, (up) => ({
    name: docName(p, "A+"),
    contentType: "EBC",
    locale,
    contentModuleList: mods.map((m) => bannerModule(m, up[m.image!])),
  }), mods.map((m) => m.image!), keepA).catch((e) => explain(e, productId, accountId, a.name, asins, "amazon"));
  saveAplusRow(productId, accountId, { amazon });
  log(accountId, "aplus", `${p.sku}: A+ content sent for approval (${asins.join(", ")})`);

  const b = row.doc.brand;
  if (b.on) {
    if (!b.images.desktop || !b.images.mobile || !b.images.better) throw new Error(withFix("#brand", "Show me", "The Brand Story has no pictures yet. Press Save all changes at the bottom first."));
    if (!b.images.logo) throw new Error(withFix("#brand", "Add the logo", "The A+ banners were sent, but the Brand Story needs your brand logo. Upload it in the Brand Story card (or switch the Brand Story off), press Save all changes, then Send again."));
    const pics = [b.images.desktop, b.images.mobile, b.images.logo, b.images.better];
    const qa = b.qa.filter((x) => x.q.trim() && x.a.trim());
    const brand_amazon = await sendOne(accountId, row.brand_amazon, asins, (up) => ({
      name: docName(p, "Brand Story"),
      contentType: "BrandStory",
      locale,
      contentModuleList: [
        {
          contentModuleType: "BRAND_STORY_IMAGE_WITH_LOGO",
          brandStoryImageWithLogo: {
            ...(b.title.trim() ? { title: txt(b.title.slice(0, 30)) } : {}),
            ...(b.description.trim() ? { description: para(b.description.slice(0, 135)) } : {}),
            desktopImage: img(up[b.images.desktop!], `${b.title || "Brand"} background`, 1464, 625),
            mobileImage: img(up[b.images.mobile!], `${b.title || "Brand"} background`, 926, 1250),
          },
        },
        {
          contentModuleType: "BRAND_STORY_ABOUT",
          brandStoryAbout: {
            logoImage: img(up[b.images.logo!], "Brand logo", 630, 290),
            ...(b.about_title.trim() ? { title: txt(b.about_title.slice(0, 30)) } : {}),
            ...(b.slogan.trim() ? { slogan: para(b.slogan.slice(0, 450)) } : {}),
          },
        },
        {
          contentModuleType: "BRAND_STORY_MEDIA_ASSET",
          brandStoryMediaAsset: { ...(b.better_title.trim() ? { title: txt(b.better_title.slice(0, 30)) } : {}), image: img(up[b.images.better!], b.better.filter(Boolean).join(", ") || "Brand facts", 724, 906) },
        },
        ...(qa.length === 3
          ? [{ contentModuleType: "BRAND_STORY_QUESTIONS", brandStoryQuestions: { questionAnswerPairs: qa.map((x) => ({ questionAnswerPair: { question: txt(x.q.slice(0, 70)), answer: para(x.a.slice(0, 200)) } })) } }]
          : []),
      ],
    }), pics, (s) => saveAplusRow(productId, accountId, { brand_amazon: s })).catch((e) => explain(e, productId, accountId, a.name, asins, "brand_amazon"));
    saveAplusRow(productId, accountId, { brand_amazon });
    log(accountId, "aplus", `${p.sku}: Brand Story sent for approval`);
  }
}

const HOUR = 60 * 60_000;
const RETRY_FOR = 48 * HOUR;

/** Turns Amazon's raw problems into plain words with where to fix them. ASINs Amazon's catalog does not have yet
 *  (a listing published minutes ago) are not the seller's mistake: ListFlow sends again by itself every hour. */
export function explain(e: unknown, productId: number, accountId: number, account: string, asins: string[], side: "amazon" | "brand_amazon"): never {
  if (!(e instanceof AplusError)) throw e;
  const all = e.messages.map((m) => m.message);
  const tips = all.filter((m) => /^Recommendation/i.test(m)).map((m) => m.replace(/^Recommendation\s*-\s*/i, ""));
  const rest = all.filter((m) => !/^Recommendation/i.test(m));
  const notInCatalog = rest.find((m) => /do not exist in the catalog/i.test(m));
  const tip = tips.length ? ` Amazon's tip (not a problem): ${tips.join(" ")}` : "";
  if (notInCatalog) {
    const missing = (notInCatalog.match(/\b[A-Z0-9]{10}\b/g) ?? []).filter((x) => asins.includes(x));
    const cur = getAplus(productId, accountId)[side];
    const first = cur.retry?.until ? Date.parse(cur.retry.until) - RETRY_FOR : Date.now();
    const until = new Date(first + RETRY_FOR).toISOString();
    const tries = (cur.retry?.tries ?? 0) + 1;
    const giveUp = Date.now() >= Date.parse(until);
    saveAplusRow(productId, accountId, { [side]: { ...cur, retry: giveUp ? null : { asins, missing, next: new Date(Date.now() + HOUR).toISOString(), until, tries } } });
    const other = rest.filter((m) => m !== notInCatalog);
    const vague = other.filter((m) => /^Invalid Input$/i.test(m.trim())).length;
    const otherText = other.filter((m) => !/^Invalid Input$/i.test(m.trim()));
    throw new Error(
      withFix(
        "#asins",
        "See the ASINs",
        giveUp
          ? `Amazon's catalog still does not have ${missing.join(", ")} after 2 days of trying. Check in Seller Central that these listings are live on ${account}, or take them out of the ASINs box and press Send.${tip}`
          : `Not sent yet: Amazon's catalog does not have ${missing.join(", ") || "these ASINs"} yet. That is normal for a listing published on ${account} in the last few hours. ListFlow will send it again by itself every hour (for up to 2 days), so you do not need to do anything. To send now without them, take them out of the ASINs box and press Send.` +
              (vague ? ` Amazon also said "Invalid Input" ${vague} time${vague > 1 ? "s" : ""} without saying where. It most likely comes from the missing ASINs; if it is still there once Amazon knows them, the details will show here.` : "") +
              (otherText.length ? ` Other problems: ${otherText.join(" | ")}` : "") +
              tip,
      ),
    );
  }
  throw new Error(`${e.message} ${rest.join(" | ") || ""}${tip}`.trim());
}
const due = (s: AmazonSide, force: boolean) => !!s.key && (force || !s.checked_at || Date.now() - Date.parse(s.checked_at) >= HOUR);

/** Asks Amazon for the approval status. Amazon allows one check an hour per document. */
export async function checkStatus(productId: number, accountId: number, force = false) {
  const row = getAplus(productId, accountId);
  const patch: Partial<AplusRow> = {};
  for (const k of ["amazon", "brand_amazon"] as const) {
    const s = row[k];
    if (!due(s, force)) continue;
    const r = await aplusStatus(accountId, s.key!);
    patch[k] = { ...s, status: r.status, checked_at: new Date().toISOString(), messages: r.messages.length ? r.messages.map((m) => m.message) : s.status === r.status ? s.messages : [] };
  }
  if (Object.keys(patch).length) saveAplusRow(productId, accountId, patch);
}

export const minutesUntilCheck = (s: AmazonSide) => (s.checked_at ? Math.max(0, Math.ceil((HOUR - (Date.now() - Date.parse(s.checked_at))) / 60_000)) : 0);

/** Hourly: documents waiting for Amazon's review get their status refreshed. */
const tickState = globalThis as unknown as { __aplusTick?: number };

export async function aplusTick() {
  if (tickState.__aplusTick && Date.now() - tickState.__aplusTick < 10 * 60_000) return;
  tickState.__aplusTick = Date.now();
  // Sends that waited for Amazon's catalog to know new ASINs: try again once due.
  const waiting = (db().prepare(`SELECT * FROM aplus WHERE amazon LIKE '%"retry":{%' OR brand_amazon LIKE '%"retry":{%'`).all() as Raw[]).map(hydrate);
  for (const r of waiting) {
    const rt = r.amazon.retry ?? r.brand_amazon.retry;
    if (!rt || r.busy || Date.parse(rt.next) > Date.now()) continue;
    inBackground(r.product_id, r.account_id, () => sendToAmazon(r.product_id, r.account_id, rt.asins));
  }
  const rows = (db().prepare(`SELECT * FROM aplus WHERE amazon LIKE '%"SUBMITTED"%' OR brand_amazon LIKE '%"SUBMITTED"%'`).all() as Raw[]).map(hydrate);
  for (const r of rows) {
    try {
      await checkStatus(r.product_id, r.account_id);
    } catch (e) {
      console.error("[aplus] status check failed", e);
    }
  }
}
