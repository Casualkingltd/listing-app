import { PACK_SORT, type PackSort } from "./packView";

// How the orders list prints, and what goes in its CSV file. Remembered in this browser (cookie), like the packing list's choices.

export const ORDER_PRINT_COOKIE = "orders_view";
export const ORDER_BY = {
  order: "One list", supplier: "Supplier", sku: "SKU", row: "Stockroom row", shop: "Shop", channel: "Marketplace", courier: "Shipping service", day: "Order date", status: "Status",
} as const;
export const ORDER_SORT = { page: "Same as the Orders page", ...PACK_SORT } as const;
export const ORDER_SHOW = {
  photo: "Photos", ref: "Shop order number", shop: "Shop", date: "Order date", buyer: "Buyer and postcode", address: "Full address", contact: "Phone and email",
  title: "Product name", supplier: "Supplier", row: "Stockroom row", price: "Item price", total: "Order total", service: "Shipping service", tracking: "Tracking number", status: "Status", tags: "Tags",
} as const;
export const ORDER_ROWS = { item: "One row per item", order: "One row per order" } as const;
export type OrderBy = keyof typeof ORDER_BY;
export type OrderSort = "page" | PackSort;
export type OrderShow = keyof typeof ORDER_SHOW;
export type OrderPrintView = { by: OrderBy; sort: OrderSort; show: OrderShow[]; newpage: boolean; rows: keyof typeof ORDER_ROWS };

const NORMAL: OrderShow[] = ["photo", "ref", "shop", "date", "buyer", "title", "price", "total", "service", "tracking", "status"];

export function readOrderView(text?: string | null): OrderPrintView {
  const p = new URLSearchParams(text ?? "");
  const by = p.get("by") ?? "";
  const sort = p.get("sort") ?? "";
  const show = p.get("show");
  return {
    by: Object.hasOwn(ORDER_BY, by) ? (by as OrderBy) : "order",
    sort: Object.hasOwn(ORDER_SORT, sort) ? (sort as OrderSort) : "page",
    show: show == null ? NORMAL : show.split(",").filter((x): x is OrderShow => Object.hasOwn(ORDER_SHOW, x)),
    newpage: p.get("newpage") === "1",
    rows: p.get("rows") === "order" ? "order" : "item",
  };
}
export const writeOrderView = (v: OrderPrintView) =>
  new URLSearchParams({ by: v.by, sort: v.sort, show: v.show.join(","), newpage: v.newpage ? "1" : "", rows: v.rows }).toString();
