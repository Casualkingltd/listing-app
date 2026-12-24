import type { PackLine, PackOrder, PackingList } from "./packingList";

// How the packing list is laid out. Remembered in this browser (cookie), so each packing bench keeps its own.
// Whatever the layout, every order is printed once only.

export const PACK_COOKIE = "pack_view";
export const PACK_BY = { supplier: "Supplier", sku: "SKU", row: "Stockroom row", shop: "Shop", courier: "Courier", order: "Order, one list" } as const;
export const PACK_SORT = {
  auto: "Single items first, then SKU", sku: "SKU, A to Z", title: "Product name, A to Z", row: "Stockroom row",
  old: "Oldest order first", new: "Newest order first", few: "Fewest units first", many: "Most units first",
} as const;
export const PACK_SHOW = { photo: "Photos", buyer: "Buyer and postcode", title: "Product name", ref: "Shop order number", count: "Purchase order count" } as const;
export type PackBy = keyof typeof PACK_BY;
export type PackSort = keyof typeof PACK_SORT;
export type PackShow = keyof typeof PACK_SHOW;
export type PackView = { by: PackBy; sort: PackSort; hide: PackShow[]; newpage: boolean };

export function readView(text?: string | null): PackView {
  const p = new URLSearchParams(text ?? "");
  const by = p.get("by") ?? "";
  const sort = p.get("sort") ?? "";
  return {
    by: Object.hasOwn(PACK_BY, by) ? (by as PackBy) : "supplier",
    sort: Object.hasOwn(PACK_SORT, sort) ? (sort as PackSort) : "auto",
    hide: (p.get("hide") ?? "").split(",").filter((x): x is PackShow => Object.hasOwn(PACK_SHOW, x)),
    newpage: p.get("newpage") === "1",
  };
}
export const writeView = (v: PackView) => new URLSearchParams({ by: v.by, sort: v.sort, hide: v.hide.join(","), newpage: v.newpage ? "1" : "" }).toString();

// Row 2 comes before Row 10.
const nat = (a: string, b: string) => a.localeCompare(b, "en-GB", { numeric: true, sensitivity: "base" });
/** What sorting needs to know about an order, so the printed orders list can use the same choices. */
export type Sortable = { id: number; orderDate: string; lines: Pick<PackLine, "sku" | "title" | "row" | "qty">[] };
const units = (o: Sortable) => o.lines.reduce((a, l) => a + l.qty, 0);
const when = (o: Sortable) => o.orderDate.replace("T", " ");
const sku = (a: Sortable, b: Sortable) => nat(a.lines[0].sku, b.lines[0].sku);
const row = (a: Sortable, b: Sortable) => Number(!a.lines[0].row) - Number(!b.lines[0].row) || nat(a.lines[0].row, b.lines[0].row);
const SORTS: Record<PackSort, (a: Sortable, b: Sortable) => number> = {
  auto: (a, b) => Number(units(a) > 1) - Number(units(b) > 1) || sku(a, b),
  sku,
  title: (a, b) => nat(a.lines[0].title, b.lines[0].title) || sku(a, b),
  row: (a, b) => row(a, b) || sku(a, b),
  old: (a, b) => nat(when(a), when(b)),
  new: (a, b) => nat(when(b), when(a)),
  few: (a, b) => units(a) - units(b) || sku(a, b),
  many: (a, b) => units(b) - units(a) || sku(a, b),
};
export const sortOrders = <T extends Sortable>(os: T[], sort: PackSort): T[] => [...os].sort((a, b) => SORTS[sort](a, b) || a.id - b.id);

export type PackGroup = { name: string; orders: PackOrder[] };

/** Every order that can be packed, in groups, for the layouts other than by supplier. Orders that fit no single group come last. */
export function packGroups(list: PackingList, view: PackView, info: (id: number) => { shop: string; courier: string }): PackGroup[] {
  const orders: PackOrder[] = [...list.suppliers.flatMap((s) => s.orders), ...list.stock, ...list.mixed];
  return groupOrders(orders, (o) =>
      view.by === "sku" ? { vals: o.lines.map((l) => l.sku), many: "Orders with more than one SKU", none: "No SKU" }
      : view.by === "row" ? { vals: o.lines.map((l) => l.row), many: "Orders from more than one row", none: "No stockroom row" }
      : view.by === "shop" ? { vals: [info(o.id).shop], none: "No shop" }
      : view.by === "courier" ? { vals: [info(o.id).courier], none: "No courier yet" }
      : { vals: ["All orders"] })
    .map((g) => ({ name: g.name, orders: sortOrders(g.orders, view.sort) }));
}

/** Puts each order in one group. Orders with several values (`many`) or none (`none`) come last. */
export function groupOrders<T>(orders: T[], of: (o: T) => { vals: string[]; many?: string; none?: string }): { name: string; orders: T[] }[] {
  const groups = new Map<string, { last: boolean; orders: T[] }>();
  for (const o of orders) {
    const { vals, many = "", none = "" } = of(o);
    const u = [...new Set(vals)];
    const last = u.length > 1 || !u[0];
    const name = u.length > 1 ? many : u[0] || none;
    if (!groups.has(name)) groups.set(name, { last, orders: [] });
    groups.get(name)!.orders.push(o);
  }
  return [...groups].sort(([a, x], [b, y]) => Number(x.last) - Number(y.last) || nat(a, b)).map(([name, g]) => ({ name, orders: g.orders }));
}
