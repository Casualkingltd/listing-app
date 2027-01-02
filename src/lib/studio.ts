import { withoutSupplierBrand } from "./supplierBrand";
import sharp from "sharp";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { db, UPLOAD_DIR } from "./db";
import { geminiReady } from "./aplus/gemini";
import { whitenBackground, PHOTO_CHANNELS } from "./imagePresets";
import { getProduct, type Product } from "./products";
import { parseJson, type Basics } from "./basics";
import { listVariants, variantLabel } from "./variants";
import { parseChart } from "./sizeCharts";
import { faithfulRaw } from "./aplus/gemini";
import { FAITHFUL_RULES } from "./imageCheck";

// Image studio: Gemini makes a full set of listing pictures (main photo on pure white,
// infographic, feature callouts, lifestyle, on a model, dimensions, size chart...) from reference
// photos, screenshots and the product's details, following the seller's own instructions (their
// "skill"). The pictures go into the product's photos, and from there to every channel, A+ and publish.
// Files are saved as gs_<kind>_....jpg so channels know which are finished designs.

export { STUDIO_KINDS, isKind, kindLabel, DEFAULT_KINDS, type StudioKind } from "./studioKinds";
import { STUDIO_KINDS, isKind, kindLabel, DEFAULT_KINDS, CHANNEL_ONLY, type StudioKind } from "./studioKinds";

/** What each picture should be (from the seller's Listing-gallery skill). The seller can change any of them on the Image studio page. */
export const KIND_PROMPTS: Record<StudioKind, string> = {
  main: `SLOT 1 - MAIN IMAGE (Amazon, eBay and TikTok Shop main photo).
Pure white background (#FFFFFF) to every edge. The product (all listed colourways side by side or fanned when there is more than one colour) fills about 85% of the frame, with soft studio shadows.
ZERO text, icons, badges, flags, logos, watermarks, borders or props. Only what the buyer receives.`,
  infographic: `SLOT 2 - HERO INFOGRAPHIC (used on Amazon and A+ too).
Pure white background, the product centred showing all colourways, a bold dark navy headline, and 3 to 4 icon feature callouts on the left, taken only from the facts.
NO flags, NO shipping or delivery badges, NO dispatch ribbons, NO seals: Amazon does not allow them.`,
  ebayhero: `SLOT 2 - eBAY HERO INFOGRAPHIC.
Pure white background, the product centred showing all colourways, a bold dark navy headline, 3 to 4 icon feature callouts on the left (only from the facts), a UK flag in the top-left, a round metallic gold "FREE SHIPPING" badge in the top-right, and stacked red "FAST DISPATCH" and blue "FAST DELIVERY" ribbon tags on the right.`,
  lifestyle: `SLOT 3 - LIFESTYLE SCENE.
A photorealistic in-use photo of the target customer(s) wearing or using the product (all listed colourways together when there is more than one) in natural daylight, in a bright, tidy UK setting.
The product is the clear hero. Every person's whole head and face stays inside the frame. Zero text or watermarks.`,
  features: `SLOT 4 - FEATURE CALLOUTS.
The product centred, showing all colourways, on a pure white background, with 3 to 4 clean pointer lines from short labels (2 to 5 words) to visible design, fit, colour range and size features. Every pointer touches the real part it names. Labels only from the facts or what the photo clearly shows.`,
  model: `ON A MODEL.
A realistic photo of a person of the right age and gender for this product (from the facts) wearing or holding it, full product visible, in a clean studio or a simple bright setting. Natural pose, friendly expression, whole head and face inside the frame. No text.`,
  dimensions: `DIMENSIONS.
Pure white background with a clear dimension or scale diagram: thin measurement lines and arrows labelled with the measurements from the facts (with units).
Use ONLY the measurements given. Leave out any measurement that is not given; never guess a number.`,
  sizechart: `SIZE CHART.
A clean, easy-to-read size chart table headed "Size Guide" on white, using ONLY the sizes and measurements in the facts (or in an attached size chart picture), exactly as given, with units.
Large dark navy lettering, light alternating row colours, plenty of space. A small outline of the product may sit beside the table. Never invent or change a number.`,
  care: `SLOT 7 - CARE INSTRUCTIONS.
Pure white background infographic: clean circular laundry care icons, each with a short label, beside a neatly folded stack showing all listed colourways.
Use only the care instructions in the facts (if none are given, use only the icons the product label in the photo clearly shows).`,
  closeup: `SLOT 5 - CLOSE-UP DETAIL.
A macro studio crop of the stitching, waistband, collar or seam construction and the surface texture (all listed colourways fanned together when there is more than one), with 2 minimal callout pointers with very short labels.`,
  inbox: `SLOT 6 - WHAT'S IN THE PACK.
An organised flat-lay grid on pure white of every item included (from the facts: package contents and pack quantity), each clearly numbered, with a short heading "What's in the pack".
Show only the items in the facts, the exact quantity.`,
  colours: `SLOT 6 - ALL VARIANTS.
An organised flat-lay grid on pure white of every listed colour variant, same size and angle, each clearly colour-labelled underneath. Use the attached photos for each colour's true look; show only the colours in the facts.`,
  angles: `ANOTHER ANGLE.
The same product from a different side (back or side view, or laid flat), on a pure white background, filling about 85% of the frame. Only show sides you can see in the reference photos; otherwise a three-quarter view. No text, no props.`,
};

/** The seller's house style, used for every picture: their Gemini "Listing-gallery" skill, made for ListFlow. */
export const DEFAULT_SKILL = `LISTING GALLERY
Cohesive, marketplace-safe 1:1 eBay and Amazon listing gallery images, made as one set, without inventing product claims.

Inspect the inputs: study the product image and the listed details to preserve the exact product geometry, colours, pack quantity, fabric/material texture, stitching and proportions.

Multi-colour rule: whenever the product image or the details list more than one colour, show ALL listed colourways together on EVERY image of the set (not just the variants image), side by side, fanned or stacked.

No invented claims: show only benefits, quantities, colours and construction details visibly supported by the product photo or stated in the details. Never make up material percentages, certifications or unverified specs. No pricing, VAT, minimum order or wholesale wording.

Visual consistency: pure solid white background (#FFFFFF) with soft studio shadows; bold modern dark navy sans-serif headlines; large, mobile-readable lettering on every infographic; 1:1 square.

Preserve the product exactly as in the reference photo; never redesign it.`;

const RULES = `RULES FOR EVERY IMAGE
- The attached images show the real product. Show THIS exact product: the same shape, colour, pattern, print, fabric, logos, stitching and parts. Never redesign it, add features, change colours or show a different product.
- Some attached images may be screenshots of a listing, a supplier page or a competitor. Use them only for facts and style ideas; never copy their photos, brand names or logos.
- Use only the facts given. Never invent claims, certificates, awards, materials, measurements, prices or ratings.
- No marketplace logos, no "Best seller", "Amazon's Choice", "No.1" or sale badges, no prices, no star ratings, no website addresses, no watermarks.
- Spell every word exactly as written in the facts, in UK English.
- Square image (1:1), high resolution, nothing important near the edges.`;

const setting = (k: string) => (db().prepare(`SELECT value FROM settings WHERE key = ?`).get(k) as { value: string } | undefined)?.value ?? "";
const put = (k: string, v: string) => db().prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(k, v);

export type StudioSettings = { skill: string; prompts: Record<StudioKind, string>; kinds: StudioKind[]; auto: boolean };

export function studioSettings(): StudioSettings {
  const saved = parseJson<Partial<Record<string, string>>>(setting("studio_prompts")) ?? {};
  const kinds = (parseJson<string[]>(setting("studio_kinds")) ?? DEFAULT_KINDS).filter(isKind);
  return {
    skill: setting("studio_skill") || DEFAULT_SKILL,
    prompts: Object.fromEntries(STUDIO_KINDS.map((k) => [k.key, saved[k.key]?.trim() || KIND_PROMPTS[k.key]])) as Record<StudioKind, string>,
    kinds: kinds.length ? kinds : DEFAULT_KINDS,
    auto: setting("studio_auto") === "1",
  };
}

export function saveStudioSettings(s: { skill?: string; prompts?: Partial<Record<string, string>>; kinds?: string[]; auto?: boolean }) {
  if (s.skill !== undefined) put("studio_skill", s.skill.trim() === DEFAULT_SKILL.trim() ? "" : s.skill.trim());
  if (s.prompts) {
    // Only the ones changed from the ready-made text are kept, so later improvements still reach the rest.
    const own = Object.fromEntries(Object.entries(s.prompts).filter(([k, v]) => isKind(k) && v && v.trim() !== KIND_PROMPTS[k].trim()).map(([k, v]) => [k, v!.trim()]));
    put("studio_prompts", JSON.stringify(own));
  }
  if (s.kinds) put("studio_kinds", JSON.stringify(s.kinds.filter(isKind)));
  if (s.auto !== undefined) put("studio_auto", s.auto ? "1" : "0");
}

// ---------- Facts ----------

/** Everything known about a product, as plain lines Gemini can use for its lettering. */
export function productFacts(p: Product): string {
  const m = p.master;
  const b = parseJson<Basics>(p.basics) ?? {};
  const kids = listVariants(p.id);
  const lines: string[] = [];
  const add = (label: string, v: string | null | undefined) => v && v.trim() && lines.push(`${label}: ${v.trim()}`);
  add("Product", m?.product_name || p.title || p.sku);
  add("Brand", m?.brand ?? null);
  const feats = m?.key_features?.length ? m.key_features : (b.features ?? "").split("\n").map((x) => x.trim()).filter(Boolean);
  if (feats.length) lines.push(`Key features:\n${feats.slice(0, 8).map((f) => `- ${f}`).join("\n")}`);
  add("Material", b.material);
  if (b.size && (b.size.l || b.size.w || b.size.h)) add("Measurements", `${[b.size.l && `length ${b.size.l}`, b.size.w && `width ${b.size.w}`, b.size.h && `height ${b.size.h}`].filter(Boolean).join(", ")} ${b.size.unit}`);
  if (b.item_weight?.value) add("Weight", `${b.item_weight.value} ${b.item_weight.unit}`);
  add("For", b.target);
  add("Care", b.care);
  if (m?.package_contents?.length) add("In the box", m.package_contents.join("; "));
  const colours = [...new Set(kids.map((k) => Object.entries(k.options).find(([n]) => /colou?r/i.test(n))?.[1]).filter(Boolean))];
  if (colours.length) add("Colours", colours.join(", "));
  const sizes = [...new Set(kids.map((k) => Object.entries(k.options).find(([n]) => /size/i.test(n))?.[1]).filter(Boolean))];
  if (sizes.length) add("Sizes", sizes.join(", "));
  else if (kids.length) add("Options", kids.map((k) => variantLabel(k.options)).join("; "));
  const chart = parseChart(p.size_chart);
  if (chart?.text?.trim()) lines.push(`Size chart:\n${chart.text.trim()}`);
  if (m?.summary) add("About", m.summary.slice(0, 600));
  if (p.notes?.trim()) add("Seller's notes", withoutSupplierBrand(p.notes).slice(0, 800));
  return lines.join("\n");
}

/** Reference photos for a product: its own photos (not other studio designs), then one per colour. */
export function productRefs(p: Product): string[] {
  const own = p.images.filter((i) => !/^gs_(?!main_)[a-z]+_/.test(i));
  const kids = listVariants(p.id).map((k) => k.image).filter((i): i is string => !!i);
  const chart = parseChart(p.size_chart)?.image;
  return [...new Set([...own.slice(0, 4), ...kids.slice(0, 3), ...(chart ? [chart] : [])])].slice(0, 6);
}

// ---------- Making the pictures ----------

async function saveAs(kind: string, buf: Buffer): Promise<string> {
  const name = `gs_${kind}_${Date.now()}-${crypto.randomBytes(6).toString("hex")}.jpg`;
  await fs.mkdir(UPLOAD_DIR, { recursive: true });
  await fs.writeFile(path.join(UPLOAD_DIR, name), buf);
  return name;
}

/**
 * Amazon's main image rules, made certain whatever Gemini sent: background exactly #FFFFFF to every
 * edge, product filling 85% of a 2000 x 2000 square (zoom needs 1000+).
 */
export async function pureWhiteMain(raw: Buffer): Promise<Buffer> {
  let buf: Buffer = await sharp(raw).rotate().flatten({ background: "#ffffff" }).png().toBuffer();
  buf = await whitenBackground(buf, "#ffffff");
  try {
    const t = await sharp(buf).trim({ background: "#ffffff", threshold: 10 }).png().toBuffer({ resolveWithObject: true });
    if (t.info.width > 80 && t.info.height > 80) buf = t.data;
  } catch {
    /* nothing to trim */
  }
  const box = 1700;
  const fitted = await sharp(buf).resize(box, box, { fit: "inside" }).png().toBuffer({ resolveWithObject: true });
  return sharp({ create: { width: 2000, height: 2000, channels: 3, background: "#ffffff" } })
    .composite([{ input: fitted.data, left: Math.floor((2000 - fitted.info.width) / 2), top: Math.floor((2000 - fitted.info.height) / 2) }])
    .jpeg({ quality: 92, chromaSubsampling: "4:4:4" })
    .toBuffer();
}

export function buildPrompt(kind: StudioKind, facts: string, extra: string, s = studioSettings()): string {
  return [
    `HOUSE STYLE\n${s.skill.trim()}`,
    RULES,
    FAITHFUL_RULES,
    `PRODUCT FACTS (the only facts you may use)\n${facts.trim() || "See the attached images."}`,
    `MAKE THIS IMAGE\n${s.prompts[kind].trim()}`,
    extra.trim() ? `THE SELLER ALSO ASKS (follow it unless it breaks the rules above)\n${extra.trim()}` : "",
  ].filter(Boolean).join("\n\n");
}

/** The seller's house style (their Gemini skill), also used for the A+ banners. */
export const houseStyle = () => setting("studio_skill") || DEFAULT_SKILL;

/** Makes one picture (checked against the reference photos and made again once if the product differs) and saves it. */
export async function makeOne(kind: StudioKind, refs: string[], facts: string, extra: string): Promise<{ file: string; note: string | null }> {
  const { raw, note } = await faithfulRaw(buildPrompt(kind, facts, extra), refs, "1:1", `the "${kindLabel(kind)}" listing picture`);
  const out = kind === "main" || kind === "angles"
    ? await pureWhiteMain(raw)
    : await sharp(raw).resize(2000, 2000, { fit: "cover", position: sharp.strategy.attention }).jpeg({ quality: 92, chromaSubsampling: "4:4:4" }).toBuffer();
  return { file: await saveAs(kind, out), note };
}

// ---------- Jobs ----------

export type StudioResult = { kind: StudioKind; file: string | null; error: string | null; note?: string | null };
export type StudioJob = {
  id: number;
  product_id: number | null;
  name: string | null;
  refs: string[];
  details: string | null;
  extra: string | null;
  kinds: StudioKind[];
  results: StudioResult[];
  keep: number;
  then_aplus: number;
  status: "running" | "done" | "error";
  error: string | null;
  created_at: string;
  updated_at: string;
};
type JobRow = Omit<StudioJob, "refs" | "kinds" | "results"> & { refs: string; kinds: string; results: string };

const hydrate = (r: JobRow): StudioJob => {
  const job = { ...r, refs: JSON.parse(r.refs), kinds: JSON.parse(r.kinds), results: JSON.parse(r.results) } as StudioJob;
  // A run cut short by a restart is over: show it as stopped rather than running for ever.
  if (job.status === "running" && Date.parse(r.updated_at.replace(" ", "T") + "Z") < Date.now() - 20 * 60_000) {
    job.status = "error";
    job.error = job.error || "Stopped before it finished (the app restarted). Press Make again for the missing pictures.";
  }
  return job;
};

export function getJob(id: number): StudioJob | null {
  const r = db().prepare(`SELECT * FROM studio_jobs WHERE id = ?`).get(id) as JobRow | undefined;
  return r ? hydrate(r) : null;
}

export function recentJobs(limit = 12): StudioJob[] {
  return (db().prepare(`SELECT * FROM studio_jobs WHERE product_id IS NULL ORDER BY id DESC LIMIT ?`).all(limit) as JobRow[]).map(hydrate);
}

export function productJob(productId: number): StudioJob | null {
  const r = db().prepare(`SELECT * FROM studio_jobs WHERE product_id = ? ORDER BY id DESC LIMIT 1`).get(productId) as JobRow | undefined;
  return r ? hydrate(r) : null;
}

const setResults = (id: number, results: StudioResult[]) =>
  db().prepare(`UPDATE studio_jobs SET results = ?, updated_at = datetime('now') WHERE id = ?`).run(JSON.stringify(results), id);

/** Runs a few pictures at a time; each one is saved on the job as soon as it is made. */
async function run(id: number, only?: StudioKind[]) {
  const job = getJob(id);
  if (!job) return;
  const p = job.product_id ? getProduct(job.product_id) : null;
  const facts = [p ? productFacts(p) : "", job.details ?? ""].filter((x) => x.trim()).join("\n\n");
  const refs = job.refs.length ? job.refs : p ? productRefs(p) : [];
  const todo = only ?? job.kinds;
  let results: StudioResult[] = job.kinds.map((k) => job.results.find((r) => r.kind === k) ?? { kind: k, file: null, error: null });
  results = results.map((r) => (todo.includes(r.kind) ? { ...r, file: null, error: null } : r));
  setResults(id, results);
  const made: string[] = [];
  const queue = [...todo];
  const worker = async () => {
    for (let k = queue.shift(); k; k = queue.shift()) {
      const kind = k;
      try {
        if (kind === "sizechart" && !/size/i.test(facts) && !(p && parseChart(p.size_chart)?.image)) throw new Error("No size chart to draw from: add one to the product, or type the sizes in the details.");
        const { file, note } = await makeOne(kind, refs, facts, job.extra ?? "");
        made.push(file);
        results = results.map((r) => (r.kind === kind ? { kind, file, error: null, note } : r));
      } catch (e) {
        results = results.map((r) => (r.kind === kind ? { kind, file: null, error: (e instanceof Error ? e.message : String(e)).slice(0, 400) } : r));
      }
      setResults(id, results);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  const failed = results.filter((r) => r.error).length;
  db().prepare(`UPDATE studio_jobs SET status = ?, error = ?, updated_at = datetime('now') WHERE id = ?`).run(
    failed === results.length ? "error" : "done",
    failed ? `${failed} of ${results.length} picture(s) could not be made.` : null,
    id,
  );
  if (p && made.length) {
    // Made in order of the list, not of finishing.
    const ordered = results.map((r) => r.file).filter((f): f is string => !!f && made.includes(f));
    if (job.keep) addToProduct(p.id, ordered);
    else {
      const cur = parseJson<string[]>((db().prepare(`SELECT draft_images FROM products WHERE id = ?`).get(p.id) as { draft_images: string | null }).draft_images) ?? [];
      db().prepare(`UPDATE products SET draft_images = ? WHERE id = ?`).run(JSON.stringify([...cur, ...ordered]), p.id);
    }
  }
  if (p && job.then_aplus) {
    const { autoAplus } = await import("./aplus/store");
    autoAplus(p.id);
  }
}

export function startJob(o: { productId?: number | null; name?: string | null; refs: string[]; details?: string | null; extra?: string | null; kinds: StudioKind[]; keep?: boolean; thenAplus?: boolean; userId?: number | null }): number {
  if (!geminiReady()) throw new Error("Add a Gemini key on Settings → AI keys first.");
  if (!o.kinds.length) throw new Error("Tick at least one kind of picture.");
  const id = Number(
    db()
      .prepare(`INSERT INTO studio_jobs (product_id, name, refs, details, extra, kinds, results, keep, then_aplus, created_by) VALUES (?, ?, ?, ?, ?, ?, '[]', ?, ?, ?)`)
      .run(o.productId ?? null, o.name ?? null, JSON.stringify(o.refs), o.details ?? null, o.extra ?? null, JSON.stringify(o.kinds), o.keep ? 1 : 0, o.thenAplus ? 1 : 0, o.userId ?? null).lastInsertRowid,
  );
  background(id);
  return id;
}

/** Makes some pictures of a job again (or the ones that failed). */
export function redoJob(id: number, kinds: StudioKind[]) {
  const job = getJob(id);
  if (!job || !kinds.length) return;
  db().prepare(`UPDATE studio_jobs SET status = 'running', error = NULL, keep = 0, then_aplus = 0, updated_at = datetime('now') WHERE id = ?`).run(id);
  background(id, kinds);
}

function background(id: number, only?: StudioKind[]) {
  run(id, only).catch((e) => {
    db().prepare(`UPDATE studio_jobs SET status = 'error', error = ?, updated_at = datetime('now') WHERE id = ?`).run((e instanceof Error ? e.message : String(e)).slice(0, 500), id);
  });
}

// ---------- Into the product ----------

const kindOf = (file: string) => file.match(/^gs_([a-z]+)_/)?.[1] ?? null;

/**
 * Adds studio pictures to a product's photos in listing order: a new main photo on white goes first
 * (and becomes the main photo on every channel that has no channel-only main of its own), size charts
 * go last, everything else in between. Channels then get them through their usual photo settings.
 */
export function addToProduct(productId: number, files: string[]) {
  const row = db().prepare(`SELECT images, channel_main, channel_only FROM products WHERE id = ?`).get(productId) as { images: string; channel_main: string | null; channel_only: string | null } | undefined;
  if (!row || !files.length) return;
  const images = (JSON.parse(row.images || "[]") as string[]).filter((i) => !files.includes(i));
  const only: Record<string, string> = row.channel_only ? JSON.parse(row.channel_only) : {};
  const main: Record<string, string> = row.channel_main ? JSON.parse(row.channel_main) : {};
  const mains = files.filter((f) => kindOf(f) === "main");
  const charts = files.filter((f) => kindOf(f) === "sizechart");
  const rest = files.filter((f) => !mains.includes(f) && !charts.includes(f));
  // Existing photos stay; a size chart already at the end stays at the end.
  const tailCharts = images.filter((i) => kindOf(i) === "sizechart");
  const body = images.filter((i) => !tailCharts.includes(i));
  const next = [...mains, ...body, ...rest, ...tailCharts, ...charts];
  for (const f of files) {
    const k = kindOf(f);
    const ch = k && isKind(k) ? CHANNEL_ONLY[k] : undefined;
    if (ch) only[f] = ch;
  }
  if (mains[0]) {
    for (const c of PHOTO_CHANNELS) if (!main[c.key] || !only[main[c.key]]) main[c.key] = mains[0];
  }
  db().prepare(`UPDATE products SET images = ?, channel_main = ?, channel_only = ?, updated_at = datetime('now') WHERE id = ?`).run(JSON.stringify(next), JSON.stringify(main), JSON.stringify(only), productId);
}

export const studioReady = geminiReady;
