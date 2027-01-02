import crypto from "node:crypto";
import sharp from "sharp";
import { addAudit } from "./audit";
import { listingKeyFor } from "./channels";
import { ImportError, claudeShops, describe, importRow, shopName } from "./claudeImport";
import type { ClaudeCaller } from "./claudeKey";
import { COLOUR_PHOTO_MAX, parseColourPhotos } from "./colourPhotos";
import { startPublishTo } from "./connectors";
import { db } from "./db";
import { saveImage } from "./images";
import { hasWord } from "./listingChecks";
import { getListings, getProduct, getTargets } from "./products";
import { ensureTitleVariants, storedTitle, titleMax } from "./titleVariants";
import { listVariants } from "./variants";

// Changes Claude makes to a product that is already written, live ones too: its wording and its pictures.
// It takes the texts as they are, sends them back changed, and then sends the live listings again, all at the seller's word.
// Prices, stock, SKUs and options are not touched here.

type Json = Record<string, unknown>;
const object = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);
const parse = (raw: string | null | undefined): unknown => {
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

/** What ListFlow knows about the product and may write from again: kept in step with the listings. */
const FACTS = ["title", "notes", "master", "basics", "channel_fields", "amazon_attrs"] as const;
type Fact = (typeof FACTS)[number];
const TEXT_FACTS = new Set<Fact>(["title", "notes"]);

function ready(id: number) {
  const row = importRow(id);
  if (row.state !== "ready" || !row.product_id) throw new ImportError("This product is not ready.", 409);
  return { row, productId: row.product_id, meta: JSON.parse(row.meta) as Json & { details?: string; notes?: string; hidden?: string[] } };
}

/** Everything written for a product, and its pictures by name. */
export function parts(id: number) {
  const { row, productId, meta } = ready(id);
  const p = getProduct(productId)! as unknown as Json & { images: string[] };
  const raw = db().prepare(`SELECT ${FACTS.join(", ")} FROM products WHERE id = ?`).get(productId) as Record<Fact, string | null>;
  const listings = Object.fromEntries(Object.entries(getListings(productId)).map(([k, l]) => [k, l.parsed]));
  const targets = getTargets(productId);
  const shops = claudeShops().filter((a) => targets[a.id]);
  // Only the shops with a title of their own; the others use the listing's.
  const titles = Object.fromEntries(shops.flatMap((a) => {
    const own = storedTitle(productId, a.id, String(listings[listingKeyFor(a.channel)]?.title ?? "").trim());
    return own == null ? [] : [[shopName(a), own]];
  }));
  const body = {
    listings, titles,
    facts: Object.fromEntries(FACTS.map((k) => [k, TEXT_FACTS.has(k) ? raw[k] : parse(raw[k])])) as Record<Fact, unknown>,
    given: { details: meta.details ?? "", notes: meta.notes ?? "" },
    photos: [...new Set([...p.images, ...Object.values((parse(p.colour_photos as string) ?? {}) as Record<string, string | string[]>).flat(), ...listVariants(productId).map((k) => k.image).filter((x): x is string => !!x)])],
  };
  return { id, ref: row.ref, live: shops.filter((a) => targets[a.id].status === "listed").map(shopName), text_version: crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex").slice(0, 16), ...body };
}

/**
 * Saves changed texts and pictures. Form fields:
 * text_version (from parts), listings / titles / facts / given (JSON, only what changes), photo:NAME (the new picture for that one),
 * add_photo (one more picture for every shop and colour, placed last; repeat for more), and update_live (JSON list of the live shops to send the change to).
 */
export async function change(id: number, f: FormData, who: ClaudeCaller) {
  const { row, productId, meta } = ready(id);
  const now = parts(id);
  if (Object.values(getTargets(productId)).some((t) => t.publishing)) throw new ImportError("It is being published. Wait for it to finish.", 409);
  if (f.get("text_version") !== now.text_version) throw new ImportError("Not changed: the product changed since it was read. Read it again.", 409, { text_version_now: now.text_version });
  const json = (k: string): Json => {
    const v = f.get(k);
    if (v == null) return {};
    const x = typeof v === "string" ? parse(v) : null;
    if (!object(x)) throw new ImportError(`${k} must be a JSON object.`);
    return x;
  };
  const listings = json("listings"), titles = json("titles"), facts = json("facts"), given = json("given");
  const updateRaw = f.get("update_live");
  const update = updateRaw == null ? [] : parse(String(updateRaw));
  if (!Array.isArray(update)) throw new ImportError("update_live must be a JSON list of shop names.");
  if (update.length && !who.publish) throw new ImportError("This key can add drafts only. An admin can turn publishing on in Settings → Claude.", 403);
  const notLive = update.filter((s) => !now.live.includes(String(s)));
  if (notLive.length) throw new ImportError(`${notLive.join(", ")}: not live there. It is live on: ${now.live.join(", ") || "no shop"}.`);

  for (const [k, l] of Object.entries(listings)) {
    const was = now.listings[k];
    if (!was) throw new ImportError(`There is no ${k} listing.`);
    if (!object(l) || Object.keys(l).sort().join() !== Object.keys(was).sort().join()) throw new ImportError(`The ${k} listing must keep the same parts: ${Object.keys(was).join(", ")}.`);
    for (const [part, v] of Object.entries(l)) {
      const kind = (x: unknown) => (x === null ? "null" : Array.isArray(x) ? "list" : typeof x);
      if (kind(v) !== kind(was[part])) throw new ImportError(`${k}: ${part} must stay a ${kind(was[part])}.`);
    }
    if (typeof l.title === "string" && (!l.title.trim() || [...l.title].length > titleMax(k))) throw new ImportError(`${k}: the title is empty or longer than ${titleMax(k)} characters.`);
  }
  const accounts = claudeShops().filter((a) => getTargets(productId)[a.id]);
  for (const [s, t] of Object.entries(titles)) {
    const a = accounts.find((x) => shopName(x) === s);
    if (!a || !(s in now.titles)) throw new ImportError(`${s} has no title of its own here.`);
    const max = titleMax(listingKeyFor(a.channel));
    if (typeof t !== "string" || !t.trim() || [...t].length > max) throw new ImportError(`${s}: the title is empty or longer than ${max} characters.`);
  }
  for (const [k, v] of Object.entries(facts)) {
    if (!FACTS.includes(k as Fact)) throw new ImportError(`facts can hold: ${FACTS.join(", ")}.`);
    if (v !== null && (TEXT_FACTS.has(k as Fact) ? typeof v !== "string" : !object(v))) throw new ImportError(`facts: ${k} has the wrong form.`);
  }
  for (const [k, v] of Object.entries(given)) if (!["details", "notes"].includes(k) || typeof v !== "string") throw new ImportError("given can hold details and notes, as text.");
  const words = JSON.stringify([listings, titles]);
  const shown = (meta.hidden ?? []).find((h) => hasWord(words, h));
  if (shown) throw new ImportError(`The new wording mentions "${shown}", which must stay out of listings.`);

  const readable = async (v: File) => {
    const data = Buffer.from(await v.arrayBuffer());
    const ok = await sharp(data, { failOn: "truncated" }).resize(8, 8).raw().toBuffer().then(() => true, () => false);
    if (!ok) throw new ImportError(`"${v.name}" could not be read as a picture.`);
    return data;
  };
  const swaps = new Map<string, Buffer>();
  for (const [k, v] of f.entries()) {
    if (!k.startsWith("photo:")) continue;
    const name = k.slice("photo:".length);
    if (typeof v === "string" || !now.photos.includes(name)) throw new ImportError(`"${name}" is not one of this product's pictures.`);
    swaps.set(name, await readable(v));
  }
  const extra: Buffer[] = [];
  for (const v of f.getAll("add_photo")) {
    if (typeof v === "string") throw new ImportError("add_photo must be a picture.");
    extra.push(await readable(v));
  }
  const rowNow = db().prepare(`SELECT images, colour_photos FROM products WHERE id = ?`).get(productId) as { images: string; colour_photos: string | null };
  const full = extra.length ? Object.entries(parseColourPhotos(rowNow.colour_photos)).filter(([, l]) => Array.isArray(l) && l.length + extra.length > COLOUR_PHOTO_MAX).map(([c]) => c) : [];
  if (full.length) throw new ImportError(`No room for more pictures: a colour shows ${COLOUR_PHOTO_MAX} at most (${full.join(", ")}).`);
  if (!swaps.size && !extra.length && ![listings, titles, facts, given].some((x) => Object.keys(x).length) && !update.length) throw new ImportError("There is nothing to change.");
  const renamed = new Map<string, string>();
  for (const [old, data] of swaps) {
    const name = await saveImage(data);
    if (!name) throw new ImportError(`The new picture for "${old}" could not be saved.`);
    renamed.set(old, name);
  }
  const added: string[] = [];
  for (const data of extra) {
    const name = await saveImage(data);
    if (!name) throw new ImportError("A new picture could not be saved.");
    added.push(name);
  }

  // Saving the pictures takes a moment: a change made on the page meanwhile is not written over.
  if (parts(id).text_version !== now.text_version) throw new ImportError("Not changed: the product changed meanwhile. Read it again.", 409);
  const d = db();
  d.transaction(() => {
    for (const [k, l] of Object.entries(listings)) d.prepare(`UPDATE listings SET data = ?, updated_at = datetime('now') WHERE product_id = ? AND channel = ?`).run(JSON.stringify(l), productId, k);
    // A shop's own title belongs to the listing title it was made from, so it moves along with it.
    for (const [s, was] of Object.entries(now.titles)) {
      const a = accounts.find((x) => shopName(x) === s)!;
      const base = String(((listings[listingKeyFor(a.channel)] ?? now.listings[listingKeyFor(a.channel)]) as Json).title ?? "").trim();
      d.prepare(`UPDATE title_variants SET base_title = ?, title = ? WHERE product_id = ? AND account_id = ?`).run(base, String(titles[s] ?? was).trim(), productId, a.id);
    }
    for (const [k, v] of Object.entries(facts)) d.prepare(`UPDATE products SET ${k} = ? WHERE id = ?`).run(v === null || typeof v === "string" ? v : JSON.stringify(v), productId);
    if (Object.keys(given).length) d.prepare(`UPDATE claude_imports SET meta = ? WHERE id = ?`).run(JSON.stringify({ ...meta, ...given }), id);
    if (renamed.size) {
      // Names are unique, so each is swapped wherever the product uses it: the order, colours, main and one-channel pictures.
      const cols = ["images", "channel_main", "colour_photos", "channel_only", "channel_order"] as const;
      const r = d.prepare(`SELECT ${cols.join(", ")} FROM products WHERE id = ?`).get(productId) as Record<(typeof cols)[number], string | null>;
      for (const c of cols) {
        let t = r[c];
        if (!t) continue;
        for (const [a, b] of renamed) t = t.split(JSON.stringify(a)).join(JSON.stringify(b));
        d.prepare(`UPDATE products SET ${c} = ? WHERE id = ?`).run(t, productId);
      }
      for (const [a, b] of renamed) d.prepare(`UPDATE products SET image = ? WHERE parent_id = ? AND image = ?`).run(b, productId, a);
    }
    if (added.length) {
      const r = d.prepare(`SELECT images, colour_photos FROM products WHERE id = ?`).get(productId) as { images: string; colour_photos: string | null };
      // A colour kept as one file name already shows the general pictures after it, so only the lists need the new ones.
      const map = Object.fromEntries(Object.entries(parseColourPhotos(r.colour_photos)).map(([c, l]) => [c, Array.isArray(l) ? [...l, ...added] : l]));
      d.prepare(`UPDATE products SET images = ?, colour_photos = ? WHERE id = ?`).run(
        JSON.stringify([...(JSON.parse(r.images || "[]") as string[]), ...added]), r.colour_photos ? JSON.stringify(map) : null, productId);
    }
    d.prepare(`UPDATE products SET updated_at = datetime('now') WHERE id = ?`).run(productId);
  })();
  await ensureTitleVariants(productId).catch(() => {});
  const to = accounts.filter((a) => update.includes(shopName(a)));
  const n = to.length ? startPublishTo(productId, to.map((a) => a.id)) : 0;
  addAudit("claude_changed", who.user, `${row.ref} (${getProduct(productId)!.sku})`, "", {
    page: "/api/claude",
    request: [Object.keys(listings).length ? `Listings: ${Object.keys(listings).join(", ")}` : "", renamed.size ? `${renamed.size} picture(s)` : "", added.length ? `${added.length} picture(s) added` : ""].filter(Boolean).join("; "),
    result: n ? `Sent again to: ${to.map(shopName).join(", ")}` : "Saved",
  });
  return { updating: to.map(shopName), product: await describe(id) };
}
