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
