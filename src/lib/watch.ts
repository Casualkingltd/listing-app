import * as cheerio from "cheerio";
import dns from "node:dns/promises";
import net from "node:net";
import { db } from "./db";
import { emailConfigured, sendEmail } from "./email";

// Watch List: Arif saves category pages from other websites. Each page is checked on a timer;
// products not seen before are stored with their picture and announced by email and/or WhatsApp.
// The first check of a page only records what is already there, so old products don't count as new.

export type WatchSite = {
  id: number;
  name: string;
  url: string;
  notify: "none" | "email" | "whatsapp" | "both";
  email: string | null;
  whatsapp: string | null;
  every_min: number;
  active: number;
  last_checked: string | null;
  last_error: string | null;
  last_found: number | null;
  created_at: string;
  item_count?: number;
};
export type WatchItem = { id: number; site_id: number; site_name?: string; url: string; title: string; image: string | null; price: string | null; first_seen: string; baseline: number };
export type Found = { url: string; title: string; image: string | null; price: string | null };

export const EVERY_CHOICES = [
  [30, "Every 30 minutes"],
  [60, "Every hour"],
  [180, "Every 3 hours"],
  [360, "Every 6 hours"],
  [1440, "Once a day"],
] as const;

// ---------- Sites ----------

export function listSites(): WatchSite[] {
  return db()
    .prepare(`SELECT s.*, (SELECT COUNT(*) FROM watch_items i WHERE i.site_id = s.id AND i.baseline = 0) AS item_count FROM watch_sites s ORDER BY s.name COLLATE NOCASE`)
    .all() as WatchSite[];
}

export function getSite(id: number) {
  return (db().prepare(`SELECT * FROM watch_sites WHERE id = ?`).get(id) as WatchSite | undefined) ?? null;
}

export function saveSite(s: { id?: number; name: string; url: string; notify: string; email: string; whatsapp: string; every_min: number; active: boolean }) {
  const url = normaliseUrl(s.url);
  const notify = ["none", "email", "whatsapp", "both"].includes(s.notify) ? s.notify : "none";
  const every = EVERY_CHOICES.some(([m]) => m === s.every_min) ? s.every_min : 60;
  const name = s.name.trim() || new URL(url).hostname.replace(/^www\./, "");
  if (s.id) {
    db()
      .prepare(`UPDATE watch_sites SET name = ?, url = ?, notify = ?, email = ?, whatsapp = ?, every_min = ?, active = ? WHERE id = ?`)
      .run(name, url, notify, s.email.trim() || null, s.whatsapp.trim() || null, every, s.active ? 1 : 0, s.id);
    return s.id;
  }
  return Number(
    db()
      .prepare(`INSERT INTO watch_sites (name, url, notify, email, whatsapp, every_min, active) VALUES (?, ?, ?, ?, ?, ?, 1)`)
      .run(name, url, notify, s.email.trim() || null, s.whatsapp.trim() || null, every).lastInsertRowid,
  );
}

export function deleteSite(id: number) {
  db().prepare(`DELETE FROM watch_items WHERE site_id = ?`).run(id);
  db().prepare(`DELETE FROM watch_sites WHERE id = ?`).run(id);
}

export function listItems(filter: { site?: number; limit?: number } = {}): WatchItem[] {
  return db()
    .prepare(
      `SELECT i.*, s.name AS site_name FROM watch_items i JOIN watch_sites s ON s.id = i.site_id
       WHERE i.baseline = 0 ${filter.site ? "AND i.site_id = ?" : ""} ORDER BY i.first_seen DESC, i.id DESC LIMIT ${Math.min(filter.limit ?? 600, 3000)}`,
    )
    .all(...(filter.site ? [filter.site] : [])) as WatchItem[];
}

/** Products that were already on the page when it was first added. */
export function listBaseline(siteId: number, limit = 60): WatchItem[] {
  return db().prepare(`SELECT * FROM watch_items WHERE site_id = ? AND baseline = 1 ORDER BY id LIMIT ?`).all(siteId, limit) as WatchItem[];
}

// ---------- Fetching safely ----------

export function normaliseUrl(raw: string) {
  let u = raw.trim();
  if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
  const url = new URL(u);
  if (!/^https?:$/.test(url.protocol)) throw new Error("Only web links (http or https) can be watched.");
  url.hash = "";
  return url.toString();
}

function privateIp(ip: string) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const l = ip.toLowerCase();
  return l === "::1" || l === "::" || l.startsWith("fc") || l.startsWith("fd") || l.startsWith("fe80") || l.startsWith("::ffff:127.") || l.startsWith("::ffff:10.") || l.startsWith("::ffff:192.168.");
}

/** Only public websites: never the app's own server or private network. */
export async function assertPublic(url: string) {
  const host = new URL(url).hostname;
  if (/^(localhost|.*\.local|.*\.internal)$/i.test(host)) throw new Error("That address is not a public website.");
  const ips = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true })).map((a) => a.address);
  if (!ips.length || ips.some(privateIp)) throw new Error("That address is not a public website.");
}

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

export async function get(url: string, accept = "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8") {
  let current = url;
  for (let hop = 0; hop < 5; hop++) {
    await assertPublic(current);
    const res = await fetch(current, { headers: { "user-agent": UA, accept, "accept-language": "en-GB,en;q=0.9" }, redirect: "manual", signal: AbortSignal.timeout(30_000) });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      current = new URL(res.headers.get("location")!, current).toString();
      continue;
    }
    if (!res.ok) throw new Error(`The website answered ${res.status}${res.status === 403 || res.status === 429 ? " (it is blocking automatic checks)" : ""}.`);
    const text = await res.text();
    return { text: text.slice(0, 5_000_000), url: current, type: res.headers.get("content-type") ?? "" };
  }
  throw new Error("Too many redirects.");
}

// ---------- Finding products on a page ----------

const clean = (s: string | undefined | null) => (s ?? "").replace(/\s+/g, " ").trim();
const abs = (u: string | undefined | null, base: string) => {
  if (!u) return null;
  try {
    const x = new URL(u.trim().split(/\s+/)[0], base);
    return /^https?:$/.test(x.protocol) ? x.toString() : null;
  } catch {
    return null;
  }
};
const keyOf = (u: string) => {
  const x = new URL(u);
  x.hash = "";
  for (const p of [...x.searchParams.keys()]) if (/^(utm_|ref|_pos|_sid|_ss|_psq|variant|srsltid|gclid|fbclid)/i.test(p)) x.searchParams.delete(p);
  return x.toString().replace(/\/$/, "");
};

/** Shopify stores have a clean product list for every collection. */
async function shopify(url: string): Promise<Found[] | null> {
  const u = new URL(url);
  const m = u.pathname.match(/^(.*\/collections\/[^/]+)/);
  if (!m) return null;
  try {
    const r = await get(`${u.origin}${m[1]}/products.json?limit=250`, "application/json");
    const j = JSON.parse(r.text) as { products?: { handle: string; title: string; images?: { src: string }[]; variants?: { price: string }[] }[] };
    if (!j.products) return null;
    return j.products.map((p) => ({
      url: `${u.origin}/products/${p.handle}`,
      title: p.title,
      image: p.images?.[0]?.src ?? null,
      price: p.variants?.[0]?.price ? `£${p.variants[0].price}` : null,
    }));
  } catch {
    return null;
  }
}

function fromJsonLd($: cheerio.CheerioAPI, base: string): Found[] {
  const out: Found[] = [];
  const visit = (n: unknown) => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(visit);
    const o = n as Record<string, unknown>;
    const type = ([] as unknown[]).concat(o["@type"] ?? []).map(String);
    if (type.includes("Product") && (o.url || o["@id"]) && o.name) {
      const img = ([] as unknown[]).concat(o.image ?? [])[0];
      const offer = ([] as unknown[]).concat(o.offers ?? [])[0] as Record<string, unknown> | undefined;
      const link = abs(String(o.url ?? o["@id"]), base);
      if (link)
        out.push({
          url: link,
          title: clean(String(o.name)),
          image: abs(typeof img === "string" ? img : ((img as Record<string, string>)?.url ?? null), base),
          price: offer?.price ? `${offer.priceCurrency === "GBP" || !offer.priceCurrency ? "£" : `${offer.priceCurrency} `}${offer.price}` : null,
        });
    }
    if (type.includes("ListItem") && o.item) visit(o.item);
    if (type.includes("ListItem") && o.url && !o.item && o.name) {
      const link = abs(String(o.url), base);
      if (link) out.push({ url: link, title: clean(String(o.name)), image: abs(o.image as string, base), price: null });
    }
    for (const k of ["itemListElement", "@graph", "mainEntity", "hasPart"]) if (o[k]) visit(o[k]);
  };
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      visit(JSON.parse($(el).contents().text()));
    } catch {}
  });
  return out;
}

const PRODUCT_PATH = /\/(products?|p|item|itm|dp|gp\/product|listing|prd|sku|goods|shop)\/|[-_/]p[-_]?\d{3,}|\/\d{5,}|-\d{4,}(\.html?)?$|\.html?$/i;
const SKIP = /\/(cart|basket|account|login|register|wishlist|search|blog|pages?|policies|help|contact|about|checkout|collections?|categor(y|ies))(\/|$|\?)/i;

/** Any shop: links that hold a picture and point to a product-looking page on the same site. */
function fromLinks($: cheerio.CheerioAPI, base: string): Found[] {
  const host = new URL(base).hostname.replace(/^www\./, "");
  const seen = new Map<string, Found>();
  $("a[href]").each((_, a) => {
    const $a = $(a);
    const link = abs($a.attr("href"), base);
    if (!link) return;
    const u = new URL(link);
    if (u.hostname.replace(/^www\./, "") !== host) return;
    if (SKIP.test(u.pathname) && !/\/products?\//i.test(u.pathname)) return;
    const card = $a.find("img").length ? $a : $a.closest("li, article, [class*=product], [class*=item], [class*=card], [class*=tile]").first();
    const $img = card.find("img").first();
    if (!$img.length) return;
    if (!PRODUCT_PATH.test(u.pathname) && !card.is("[class*=product], [class*=Product]")) return;
    const srcset = $img.attr("data-srcset") || $img.attr("srcset");
    const src = $img.attr("data-src") || $img.attr("data-original") || $img.attr("data-lazy") || (srcset ? srcset.split(",").pop()!.trim().split(" ")[0] : null) || $img.attr("src");
    const title = clean($a.attr("title")) || clean($img.attr("alt")) || clean(card.find("h2,h3,h4,[class*=title],[class*=name]").first().text()) || clean($a.text());
    if (!title || title.length < 3) return;
    const box = $a.closest("li, article, [class*=product], [class*=card], [class*=tile], [class*=item]").first();
    const priceText =
      clean((card.find("[class*=price], .money").first().text() || box.find("[class*=price], .money").first().text())).match(/[£$€]\s?\d[\d,.]*/)?.[0] ?? null;
    const k = keyOf(link);
    const prev = seen.get(k);
    if (!prev || (!prev.image && src)) seen.set(k, { url: k, title: title.slice(0, 200), image: abs(src && !src.startsWith("data:") ? src : null, base), price: priceText ?? prev?.price ?? null });
  });
  return [...seen.values()];
}

export async function findProducts(url: string): Promise<Found[]> {
  const sh = await shopify(url);
  if (sh?.length) return sh;
  const page = await get(url);
  return parseProducts(page.text, page.url);
}

/** Products on a page's HTML (structured data first, then product links with pictures). */
export function parseProducts(html: string, pageUrl: string): Found[] {
  const page = { url: pageUrl };
  const $ = cheerio.load(html);
  const ld = fromJsonLd($, page.url).filter((p) => p.url !== page.url);
  const links = fromLinks($, page.url);
  // Prefer structured data, and fill in pictures from the page where it has none.
  const byKey = new Map<string, Found>();
  for (const p of [...ld, ...links]) {
    const k = keyOf(p.url);
    const prev = byKey.get(k);
    byKey.set(k, prev ? { ...prev, image: prev.image ?? p.image, price: prev.price ?? p.price } : { ...p, url: k });
  }
  return [...byKey.values()].slice(0, 500);
}

// ---------- Checking and alerts ----------

export async function checkSite(id: number, opts: { notify?: boolean } = {}) {
  const s = getSite(id);
  if (!s) throw new Error("Not found");
  const d = db();
  try {
    const found = await findProducts(s.url);
    if (!found.length) throw new Error("No products found on this page. Try the page that lists the products (a category or “new in” page).");
    const first = !(d.prepare(`SELECT 1 FROM watch_items WHERE site_id = ? LIMIT 1`).get(id) as unknown);
    const ins = d.prepare(`INSERT OR IGNORE INTO watch_items (site_id, url, title, image, price, baseline) VALUES (?, ?, ?, ?, ?, ?)`);
    const fresh: Found[] = [];
    d.transaction(() => {
      for (const p of found) {
        const r = ins.run(id, p.url, p.title, p.image, p.price, first ? 1 : 0);
        if (r.changes && !first) fresh.push(p);
      }
    })();
    d.prepare(`UPDATE watch_sites SET last_checked = datetime('now'), last_error = NULL, last_found = ? WHERE id = ?`).run(found.length, id);
    if (fresh.length && opts.notify !== false) await announce(s, fresh).catch((e) => d.prepare(`UPDATE watch_sites SET last_error = ? WHERE id = ?`).run(`Alert not sent: ${msgOf(e)}`, id));
    return { found: found.length, fresh: fresh.length, first };
  } catch (e) {
    d.prepare(`UPDATE watch_sites SET last_checked = datetime('now'), last_error = ? WHERE id = ?`).run(msgOf(e), id);
    throw e;
  }
}

const msgOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function whatsappConfigured() {
  return !!(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_WHATSAPP_FROM);
}

/** UK mobile 07... becomes +447...; anything else is kept with a leading +. */
function e164(n: string) {
  const d = n.replace(/[^\d+]/g, "");
  if (d.startsWith("+")) return d;
  if (d.startsWith("00")) return `+${d.slice(2)}`;
  if (d.startsWith("07")) return `+44${d.slice(1)}`;
  if (d.startsWith("44")) return `+${d}`;
  return `+${d}`;
}

export async function sendWhatsApp(to: string, body: string, mediaUrl?: string | null, template?: { head: string; link: string }) {
  if (!whatsappConfigured()) throw new Error("WhatsApp is not set up yet (Twilio settings missing).");
  const sid = process.env.TWILIO_ACCOUNT_SID!;
  const from = process.env.TWILIO_WHATSAPP_FROM!;
  const form = new URLSearchParams({ From: from.startsWith("whatsapp:") ? from : `whatsapp:${e164(from)}`, To: `whatsapp:${e164(to)}` });
  // WhatsApp only allows free text within 24 hours of your last message to the number.
  // An approved template (TWILIO_WHATSAPP_TEMPLATE, a Content SID "HX...") works any time:
  // its {{1}} gets the headline and {{2}} the link to see the products.
  const tpl = process.env.TWILIO_WHATSAPP_TEMPLATE;
  if (tpl && template) {
    form.set("ContentSid", tpl);
    form.set("ContentVariables", JSON.stringify({ 1: template.head.slice(0, 900), 2: template.link }));
  } else {
    form.set("Body", body.slice(0, 1500));
    if (mediaUrl) form.set("MediaUrl", mediaUrl);
  }
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: "POST",
    headers: { authorization: `Basic ${Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString("base64")}`, "content-type": "application/x-www-form-urlencoded" },
    body: form,
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    const j = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(`WhatsApp: ${j.message ?? res.status}`);
  }
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

async function announce(s: WatchSite, fresh: Found[]) {
  const app = (process.env.APP_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : "")).replace(/\/$/, "");
  const page = app ? `${app}/watch?site=${s.id}` : "";
  const head = `${fresh.length} new product${fresh.length === 1 ? "" : "s"} on ${s.name}`;
  const errors: string[] = [];
  if ((s.notify === "email" || s.notify === "both") && s.email) {
    if (!emailConfigured()) errors.push("email is not set up");
    else {
      const rows = fresh
        .slice(0, 40)
        .map(
          (p) =>
            `<tr><td style="padding:6px">${p.image ? `<img src="${esc(p.image)}" width="90" style="border-radius:6px">` : ""}</td><td style="padding:6px"><a href="${esc(p.url)}">${esc(p.title)}</a><br>${esc(p.price ?? "")}</td></tr>`,
        )
        .join("");
      await sendEmail({
        to: s.email,
        subject: head,
        html: `<p>${esc(head)}:</p><table>${rows}</table>${fresh.length > 40 ? `<p>…and ${fresh.length - 40} more.</p>` : ""}${page ? `<p><a href="${page}">See them all in the app</a></p>` : ""}`,
        text: `${head}:\n\n${fresh.slice(0, 40).map((p) => `${p.title} ${p.price ?? ""}\n${p.url}`).join("\n\n")}${page ? `\n\nIn the app: ${page}` : ""}`,
      }).catch((e) => errors.push(msgOf(e)));
    }
  }
  if ((s.notify === "whatsapp" || s.notify === "both") && s.whatsapp) {
    const list = fresh.slice(0, 8).map((p) => `• ${p.title}${p.price ? ` (${p.price})` : ""}\n${p.url}`).join("\n");
    const body = `${head}:\n\n${list}${fresh.length > 8 ? `\n…and ${fresh.length - 8} more.` : ""}${page ? `\n\nSee them all: ${page}` : ""}`;
    await sendWhatsApp(s.whatsapp, body, fresh[0]?.image, { head, link: page || s.url }).catch((e) => errors.push(msgOf(e)));
  }
  if (errors.length) throw new Error(errors.join("; "));
}

/** Called every minute by the scheduler: checks the pages that are due, one at a time. */
let running = false;
export async function watchTick() {
  if (running) return;
  running = true;
  try {
    const due = db()
      .prepare(`SELECT id FROM watch_sites WHERE active = 1 AND (last_checked IS NULL OR datetime(last_checked, '+' || every_min || ' minutes') <= datetime('now')) ORDER BY last_checked LIMIT 5`)
      .all() as { id: number }[];
    for (const s of due) await checkSite(s.id).catch(() => {});
  } finally {
    running = false;
  }
}
