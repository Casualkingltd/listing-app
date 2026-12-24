import { orderNo } from "@/lib/orderNo";
import fs from "node:fs";
import path from "node:path";
import * as cheerio from "cheerio";
import { auditExternal, shown } from "../audit";
import { db, DATA_DIR } from "../db";
import { encryptBytes, readBuyer } from "../secrets";
import { getSettings } from "../settings";
import { shippingCreds, type ShippingAccount } from "../shippingAccounts";

// Evri (formerly Hermes) routing and labelling web service, for accounts Evri has given API access.
// Evri sends the login (username, password, client ID, client name) through your account manager.
// One call per parcel books it with Evri and returns the tracking barcode and the label (PDF).

const DEFAULT_API = "https://www.hermes-europe.co.uk/routing/service/rest/v3";
export const LABEL_DIR = path.join(DATA_DIR, "labels");

type Creds = { username?: string; password?: string; client_id?: string; client_name?: string; api_url?: string };

const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const tag = (name: string, v: unknown, max?: number) => {
  const s = String(v ?? "").trim();
  return s ? `<${name}>${esc(max ? s.slice(0, max) : s)}</${name}>` : "";
};

function creds(a: ShippingAccount): Required<Pick<Creds, "username" | "password" | "client_id" | "client_name">> & { api: string } {
  const c = shippingCreds(a) as Creds;
  if (!c.username || !c.password || !c.client_id || !c.client_name) throw new Error(`The Evri account “${a.name}” needs its API username, password, client ID and client name (Settings → Shipping integration).`);
  return { username: c.username, password: c.password, client_id: c.client_id, client_name: c.client_name, api: (c.api_url || DEFAULT_API).replace(/\/+$/, "") };
}

async function post(a: ShippingAccount, command: string, xml: string) {
  const c = creds(a);
  const res = await fetch(`${c.api}/${command}`, {
    method: "POST",
    headers: { authorization: `Basic ${Buffer.from(`${c.username}:${c.password}`).toString("base64")}`, "content-type": "application/xml", accept: "application/xml" },
    body: xml,
    signal: AbortSignal.timeout(60_000),
  });
  const text = await res.text();
  if (res.status === 401 || res.status === 403) throw new Error("Evri did not accept the username or password. Check them with your Evri account manager.");
  if (!res.ok && !text.includes("<")) throw new Error(`Evri answered ${res.status}: ${text.slice(0, 200)}`);
  const $ = cheerio.load(text, { xml: true });
  const errors = $("errorMessages errorDescription, errorMessage errorDescription").map((_, e) => $(e).text().trim()).get().filter(Boolean);
  if (errors.length) throw new Error(`Evri: ${[...new Set(errors)].join("; ")}`);
  if (!res.ok) throw new Error(`Evri answered ${res.status}.`);
  return $;
}

type Dest = { name: string; address1: string; address2?: string | null; city: string; county?: string | null; postcode: string; country?: string | null; phone?: string | null; email?: string | null; ref: string; ref2?: string };
type Parcel = { weightG: number; valuePence: number; description: string; dims?: number[] | null; items?: number };

function requestXml(c: { client_id: string; client_name: string }, d: Dest, p: Parcel, sender: string[]) {
  const parts = d.name.trim().split(/\s+/);
  const last = parts.length > 1 ? parts.pop()! : parts[0] || "Customer";
  const first = parts.length && parts[0] !== last ? parts.join(" ") : "";
  const [l, w, h] = (p.dims ?? [0, 0, 0]).map((x) => Math.round(x));
  const today = new Date().toISOString().slice(0, 10);
  return `<?xml version="1.0" encoding="UTF-8"?>
<deliveryRoutingRequest>
${tag("clientId", c.client_id, 3)}${tag("clientName", c.client_name, 32)}
<creationDate>${new Date().toISOString().slice(0, 19)}</creationDate>
<sourceOfRequest>CLIENTWS</sourceOfRequest>
<deliveryRoutingRequestEntries><deliveryRoutingRequestEntry>
<customer><address>${tag("firstName", first, 50)}${tag("lastName", last, 50)}${tag("streetName", d.address1, 50)}${tag("addressLine2", d.address2, 50)}${tag("city", d.city, 30)}${tag("region", d.county, 30)}${tag("postCode", d.postcode, 10)}${tag("countryCode", (d.country || "GB").slice(0, 2).toUpperCase())}</address>
${tag("mobilePhoneNo", d.phone?.replace(/[^\d+]/g, ""), 15)}${tag("email", d.email, 80)}${tag("customerReference1", d.ref, 20)}${tag("customerReference2", d.ref2, 20)}</customer>
<parcel><weight>${Math.max(1, Math.round(p.weightG))}</weight><length>${l || 0}</length><width>${w || 0}</width><depth>${h || 0}</depth><girth>0</girth><combinedDimension>0</combinedDimension><volume>${l * w * h || 0}</volume><currency>GBP</currency><value>${Math.max(0, Math.round(p.valuePence))}</value><numberOfParts>1</numberOfParts><numberOfItems>${p.items ?? 1}</numberOfItems>${tag("description", p.description, 32)}</parcel>
<senderAddress>${sender.slice(0, 4).map((line, i) => tag(`addressLine${i + 1}`, line, 50)).join("")}</senderAddress>
<expectedDespatchDate>${today}T00:00:00</expectedDespatchDate>
<countryOfOrigin>GB</countryOfOrigin>
</deliveryRoutingRequestEntry></deliveryRoutingRequestEntries>
</deliveryRoutingRequest>`;
}

function senderLines() {
  const s = getSettings();
  return [s.business_name, ...(s.return_address || s.business_address || "").split(/\n|,/).map((x) => x.trim()).filter(Boolean)].filter(Boolean);
}

/** Checks the login by asking Evri to route a parcel to your own address (nothing is booked). */
export async function evriTest(a: ShippingAccount) {
  const c = creds(a);
  const s = getSettings();
  const lines = (s.return_address || s.business_address || "").split(/\n|,/).map((x) => x.trim()).filter(Boolean);
  const postcode = lines.find((x) => /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i.test(x)) ?? lines[lines.length - 1] ?? "";
  if (!postcode) throw new Error("Add your address in Settings → Company address first; the test sends a parcel route to it.");
  const $ = await post(a, "determineDeliveryRouting", requestXml(c, { name: s.business_name || "Test", address1: lines[0] ?? "", city: lines[1] ?? "", postcode, ref: "TEST" }, { weightG: 500, valuePence: 1000, description: "Test" }, senderLines()));
  return $("routingResponseEntry").length ? "Evri accepted the login and the test address." : "Evri answered, but sent no routing back. Check the client ID and name.";
}

/**
 * Books one order with Evri: saves the label PDF, the tracking number and the account used.
 * The order stays "In shipping file" until you mark it as despatched (the tracking then goes to the marketplace).
 */
export async function evriLabel(a: ShippingAccount, orderId: number) {
  const o = readBuyer(db().prepare(`SELECT * FROM orders WHERE id = ?`).get(orderId) as Record<string, string | number | null> & { id: number });
  const items = db()
    .prepare(`SELECT oi.title, oi.sku, oi.qty, oi.price, p.weight_g, p.package, pp.package AS parent_package FROM order_items oi LEFT JOIN products p ON p.id = oi.product_id LEFT JOIN products pp ON pp.id = p.parent_id WHERE oi.order_id = ?`)
    .all(orderId) as { title: string | null; sku: string | null; qty: number; price: number | null; weight_g: number | null; package: string | null; parent_package: string | null }[];
  const defW = Number(getSettings().default_weight_g) || 100;
  const weight = items.reduce((t, i) => t + (i.weight_g ?? defW) * i.qty, 0);
  const value = Number(o.total ?? items.reduce((t, i) => t + (i.price ?? 0) * i.qty, 0));
  let dims: number[] | null = null;
  if (items.length === 1 && items[0].qty === 1) {
    try {
      const pk = JSON.parse(items[0].package || items[0].parent_package || "null") as { l: string; w: string; h: string; unit: string } | null;
      if (pk) dims = [pk.l, pk.w, pk.h].map((x) => Number(x) * (pk.unit === "in" ? 2.54 : pk.unit === "mm" ? 0.1 : 1));
    } catch {}
  }
  const c = creds(a);
  const xml = requestXml(
    c,
    { name: String(o.buyer_name ?? ""), address1: String(o.address1 ?? ""), address2: (o.address2 as string) || null, city: String(o.city ?? ""), county: (o.county as string) || null, postcode: String(o.postcode ?? ""), country: (o.country as string) || "GB", phone: (o.phone as string) || null, email: (o.email as string) || null, ref: orderNo(Number(o.id)), ref2: (items.length === 1 && items[0].qty === 1 && `1x${items[0].sku}`.length > 20 ? String(items[0].sku ?? "") : items.map((i) => `${i.qty}x${i.sku ?? "?"}`).join(",")).slice(0, 20) || undefined },
    { weightG: weight, valuePence: value * 100, description: (items[0]?.title || items[0]?.sku || "Goods").slice(0, 32), dims, items: items.reduce((t, i) => t + i.qty, 0) },
    senderLines(),
  );
  const told = (result: string) => auditExternal("ext_booking", "Evri", a.name, `routeDeliveryCreatePreadviceAndLabel. Sent ${shown([o])}`, result);
  let answered = false;
  try {
    const $ = await post(a, "routeDeliveryCreatePreadviceAndLabel", xml);
    answered = true;
    const barcode = $("outboundCarriers carrier1 barcode1 barcodeNumber").first().text().trim() || $("barcodeNumber").first().text().trim();
    const img = $("outboundCarriers labelImage").first().text().replace(/\s/g, "") || $("labelImage").first().text().replace(/\s/g, "");
    if (!barcode) throw new Error("Evri booked nothing: no tracking barcode came back.");
    let file: string | null = null;
    if (img) {
      fs.mkdirSync(LABEL_DIR, { recursive: true });
      file = `evri-${orderId}-${barcode}.pdf`;
      fs.writeFileSync(path.join(LABEL_DIR, file), encryptBytes(Buffer.from(img, "base64")));
    }
    db()
      .prepare(`UPDATE orders SET tracking_number = ?, carrier = 'Evri', shipping_account_id = ?, label_file = ?, label_error = NULL, status = CASE WHEN status = 'new' THEN 'labelling' ELSE status END WHERE id = ?`)
      .run(barcode, a.id, file, orderId);
    await told(`Booked, tracking ${barcode}${file ? ", label received" : ""}`);
    return { barcode, file };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await told(answered ? "Answered, but nothing was booked" : "Refused, or no answer");
    db().prepare(`UPDATE orders SET label_error = ? WHERE id = ?`).run(msg.slice(0, 500), orderId);
    throw e;
  }
}
