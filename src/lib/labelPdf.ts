import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { db } from "./db";
import { readBuyer } from "./secrets";
import { itemsFor, type OrderRow } from "./shipping";
import { orderNo } from "./orderNo";
import { getSettings } from "./settings";

// ListFlow's own 6 x 4 inch shipping label, for every channel and for couriers with no label of their own:
// Destination (name and full address, no country for the UK), Ref 1 = ListFlow order no,
// Ref 2 = units x SKU with room for many lines. No date.

const W = 288; // 4in
const H = 432; // 6in
const M = 12;
const BLACK = rgb(0, 0, 0);
const UK = /^(gb|uk|united kingdom|great britain|england|scotland|wales|northern ireland)$/i;

// Standard PDF fonts only cover Western characters: drop line breaks and swap anything else for "?".
const WIN = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";
function clean(s: string) {
  return s.replace(/[\r\n\t]+/g, " ").replace(/[^\x20-\x7e\xa0-\xff]/g, (c) => (WIN.includes(c) ? c : "?"));
}

function fit(raw: string, font: PDFFont, size: number, max: number) {
  const text = clean(raw);
  let t = text;
  while (t.length > 1 && font.widthOfTextAtSize(t, size) > max) t = t.slice(0, -1);
  return t.length < text.length ? t.slice(0, -1) + "…" : t;
}

function wrap(text: string, font: PDFFont, size: number, max: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const w of clean(text).split(/\s+/)) {
    const next = line ? `${line} ${w}` : w;
    if (font.widthOfTextAtSize(next, size) <= max) line = next;
    else {
      if (line) out.push(line);
      line = font.widthOfTextAtSize(w, size) <= max ? w : fit(w, font, size, max);
    }
  }
  if (line) out.push(line);
  return out;
}

function box(p: PDFPage, x: number, y: number, w: number, h: number, thick = 1.2) {
  p.drawRectangle({ x, y, width: w, height: h, borderColor: BLACK, borderWidth: thick });
}

export async function listflowLabels(orderIds: number[]): Promise<Uint8Array | null> {
  if (!orderIds.length) return null;
  const orders = (db()
    .prepare(`SELECT o.*, c.name AS service_name FROM orders o LEFT JOIN couriers c ON c.id = o.courier_id WHERE o.id IN (${orderIds.map(() => "?").join(",")})`)
    .all(...orderIds) as (OrderRow & { service_name: string | null })[]).map(readBuyer);
  if (!orders.length) return null;
  const byId = new Map(orders.map((o) => [o.id, o]));
  const items = itemsFor(orderIds);
  const s = getSettings();
  const doc = await PDFDocument.create();
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const inner = W - 2 * M;

  for (const id of orderIds) {
    const o = byId.get(id);
    if (!o) continue;
    const p = doc.addPage([W, H]);
    p.drawRectangle({ x: 4, y: 4, width: W - 8, height: H - 8, borderColor: BLACK, borderWidth: 1.5 });
    let y = H - M - 4;

    // Header: service and sender.
    p.drawText(fit(o.service_name || o.shipping_service || o.carrier || "Parcel", bold, 11, inner * 0.6), { x: M, y: y - 10, size: 11, font: bold });
    if (s.business_name) p.drawText(fit(s.business_name, reg, 8, inner * 0.4), { x: W - M - Math.min(reg.widthOfTextAtSize(clean(s.business_name), 8), inner * 0.4), y: y - 9, size: 8, font: reg });
    y -= 22;

    // Destination: name and full address, country only when it is not the UK.
    const country = (o.country || "").trim();
    const lines = [o.address1, o.address2, o.address3, o.city, o.county].map((x) => (x ?? "").trim()).filter(Boolean);
    if (country && !UK.test(country)) lines.push(country.toUpperCase());
    const addrSize = lines.length > 5 ? 11 : 12;
    const destH = 18 + 16 + lines.length * (addrSize + 3) + 22 + 6;
    box(p, M, y - destH, inner, destH);
    p.drawRectangle({ x: M, y: y - 15, width: inner, height: 15, color: BLACK });
    p.drawText("Destination", { x: M + 5, y: y - 11, size: 9, font: bold, color: rgb(1, 1, 1) });
    let ty = y - 15 - 15;
    p.drawText(fit(o.buyer_name || "", bold, 14, inner - 10), { x: M + 6, y: ty, size: 14, font: bold });
    ty -= 4;
    for (const l of lines) {
      ty -= addrSize + 3;
      p.drawText(fit(l, reg, addrSize, inner - 10), { x: M + 6, y: ty, size: addrSize, font: reg });
    }
    ty -= 22;
    p.drawText(clean(o.postcode || "").toUpperCase(), { x: M + 6, y: ty, size: 18, font: bold });
    y -= destH + 8;

    // Ref 1: ListFlow order number.
    const labW = 44;
    box(p, M, y - 26, inner, 26);
    p.drawLine({ start: { x: M + labW, y: y - 26 }, end: { x: M + labW, y }, thickness: 1.2, color: BLACK });
    p.drawText("Ref 1", { x: M + 6, y: y - 17, size: 10, font: bold });
    p.drawText(orderNo(o.id), { x: M + labW + 8, y: y - 19, size: 16, font: bold });
    p.drawText(fit(o.order_ref || "", reg, 8, inner - labW - 120), { x: W - M - 6 - Math.min(reg.widthOfTextAtSize(clean(o.order_ref || ""), 8), inner - labW - 120), y: y - 16, size: 8, font: reg });
    y -= 26;

    // Ref 2: units x SKU, one line each, using the rest of the label.
    const its = items.filter((i) => i.order_id === o.id);
    const footer = 30;
    const room = y - M - footer;
    box(p, M, M + footer, inner, room);
    p.drawLine({ start: { x: M + labW, y: M + footer }, end: { x: M + labW, y }, thickness: 1.2, color: BLACK });
    p.drawText("Ref 2", { x: M + 6, y: y - 15, size: 10, font: bold });
    const units = its.reduce((t, i) => t + i.qty, 0);
    p.drawText(`${units} item${units === 1 ? "" : "s"}`, { x: M + 6, y: y - 28, size: 8, font: reg });
    // Shrink the text when there are many lines so every SKU fits.
    let size = 13;
    const colW = inner - labW - 12;
    const per = (sz: number) => its.reduce((t, i) => t + 1 + (i.product_title || i.title ? Math.min(2, wrap(i.product_title || i.title || "", reg, sz - 4, colW).length) : 0), 0);
    while (size > 7 && per(size) * (size + 2) > room - 10) size--;
    const showTitles = per(size) * (size + 2) <= room - 10 && size >= 9;
    let iy = y - 4;
    for (const i of its) {
      iy -= size + 2;
      if (iy < M + footer + 4) {
        p.drawText("…more on the despatch note", { x: M + labW + 6, y: M + footer + 4, size: 7, font: reg });
        break;
      }
      p.drawText(fit(`${i.qty}x ${i.sku || "?"}`, bold, size, colW), { x: M + labW + 6, y: iy, size, font: bold });
      if (showTitles && (i.product_title || i.title)) {
        for (const t of wrap(i.product_title || i.title || "", reg, size - 4, colW).slice(0, 2)) {
          iy -= size - 2;
          p.drawText(t, { x: M + labW + 6, y: iy, size: size - 4, font: reg, color: rgb(0.25, 0.25, 0.25) });
        }
      }
    }

    // Footer: return address.
    const ret = (s.return_address || s.business_address || "").split(/\n+/).map((x) => x.trim().replace(/,$/, "")).filter(Boolean).join(", ");
    if (ret) {
      p.drawText("If undelivered return to:", { x: M, y: M + 18, size: 7, font: bold });
      p.drawText(fit(ret, reg, 7, inner), { x: M, y: M + 8, size: 7, font: reg });
    }
  }
  return doc.save();
}
