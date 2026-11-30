import { api } from "./common";

// Royal Mail Click & Drop API. The API key comes from Click & Drop
// (Settings > Integrations > Click & Drop API) and goes in hosting settings
// as CLICKDROP_API_KEY. Orders are sent to Click & Drop, labels are printed
// there, and tracking numbers come back here.

const API = "https://api.parcel.royalmail.com/api/v1";

export function clickDropConfigured() {
  return !!process.env.CLICKDROP_API_KEY;
}

const headers = () => ({ authorization: process.env.CLICKDROP_API_KEY! });

export type CdOrder = {
  orderReference: string;
  recipient: {
    address: { fullName: string; addressLine1: string; addressLine2?: string; addressLine3?: string; city: string; county?: string; postcode: string; countryCode: string };
    phoneNumber?: string;
    emailAddress?: string;
  };
  orderDate: string;
  subtotal: number;
  shippingCostCharged: number;
  total: number;
  packages?: { weightInGrams: number; packageFormatIdentifier: string; contents?: { name: string; SKU?: string; quantity: number; unitValue: number; unitWeightInGrams: number }[] }[];
  postageDetails?: { serviceCode?: string };
  orderTax?: number;
};

type CreateResult = {
  successCount: number;
  errorsCount: number;
  createdOrders?: { orderIdentifier: number; orderReference: string; trackingNumber?: string }[];
  failedOrders?: { order: { orderReference: string }; errors: { errorMessage: string; fields?: { fieldName: string }[] }[] }[];
};

export async function clickDropCreate(orders: CdOrder[]): Promise<CreateResult> {
  const result: CreateResult = { successCount: 0, errorsCount: 0, createdOrders: [], failedOrders: [] };
  for (let i = 0; i < orders.length; i += 100) {
    const r = await api<CreateResult>(`${API}/orders`, { method: "POST", headers: headers(), json: { items: orders.slice(i, i + 100) } });
    result.successCount += r.successCount;
    result.errorsCount += r.errorsCount;
    result.createdOrders!.push(...(r.createdOrders ?? []));
    result.failedOrders!.push(...(r.failedOrders ?? []));
  }
  return result;
}

export async function clickDropStatus(ids: string[]): Promise<{ orderIdentifier: number; orderReference: string; trackingNumber?: string; shippedOn?: string; despatchedOn?: string }[]> {
  const out: { orderIdentifier: number; orderReference: string; trackingNumber?: string; shippedOn?: string; despatchedOn?: string }[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const r = await api<typeof out>(`${API}/orders/${ids.slice(i, i + 100).join(";")}`, { headers: headers() });
    out.push(...r);
  }
  return out;
}

/** Label PDF for orders already in Click & Drop. Only works on accounts that allow labels through the API. */
export async function clickDropLabels(ids: string[]): Promise<Buffer> {
  const res = await fetch(`${API}/orders/${ids.join(";")}/label?documentType=postageLabel&includeReturnsLabel=false&includeCN=true`, {
    headers: { ...headers(), accept: "application/pdf" },
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) {
    const t = await res.text();
    let msg = t;
    try {
      const j = JSON.parse(t);
      msg = (Array.isArray(j) ? j[0]?.message ?? j[0]?.errorMessage : j.message ?? j.details) || t;
    } catch {}
    throw new Error(`Click & Drop would not make the labels (${res.status}${msg ? `: ${String(msg).slice(0, 200)}` : ""}). Print them in Click & Drop instead.`);
  }
  return Buffer.from(await res.arrayBuffer());
}

/** Manifests every eligible Royal Mail order in Click & Drop (end-of-day collection list). */
export async function clickDropManifest(): Promise<{ manifestNumber?: number; documentPdf?: string }> {
  return api(`${API}/manifests`, { method: "POST", headers: headers(), json: { carrierName: "Royal Mail" } });
}
