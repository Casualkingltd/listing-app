// The Status choices on the Orders page, like eBay's own orders page. Used by the page, its counts, printing and the CSV file.
// No database here: the browser uses the names too.

export const ORDER_STATUSES = [
  ["all", "All orders"],
  ["awaiting", "Awaiting dispatch"],
  ["overdue", "Awaiting dispatch - overdue"],
  ["next24", "Awaiting dispatch - send it in the next 24 hours"],
  ["express", "Awaiting express delivery"],
  ["new", "Needs postage"],
  ["labelling", "Labels created"],
  ["shipped", "Paid and dispatched"],
  ["cancelled", "Cancelled"],
  ["archived", "Archived"],
  ["deleted", "Deleted"],
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number][0];
export const STATUS_NAME = Object.fromEntries(ORDER_STATUSES) as Record<OrderStatus, string>;
export const DEFAULT_STATUS: OrderStatus = "awaiting";
export const readStatus = (s: string | undefined): OrderStatus => (ORDER_STATUSES.some(([k]) => k === s) ? (s as OrderStatus) : DEFAULT_STATUS);
/** The choices that hold only orders still to go out. */
export const isWaiting = (s: string) => ["awaiting", "overdue", "next24", "express", "new", "labelling"].includes(s);

/** The stored statuses each choice can hold, so only those are read. Nothing: every order but deleted ones. */
export const STORED: Partial<Record<OrderStatus, string[]>> = {
  awaiting: ["new", "labelling"], overdue: ["new", "labelling"], next24: ["new", "labelling"], express: ["new", "labelling"],
  new: ["new"], labelling: ["labelling"], shipped: ["shipped"], cancelled: ["cancelled"], archived: ["shipped", "cancelled"], deleted: ["deleted"],
};

const DAY = 864e5;
const TZ = "Europe/London";

/** Order times are kept in UTC, mostly without saying so. */
export function orderTime(s: string) {
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) || !/\d\d:\d\d/.test(s) ? s : s.replace(" ", "T") + "Z");
  return isNaN(d.getTime()) ? new Date(s) : d;
}

/** The last moment of a day in the UK. */
function endOfDay(d: Date) {
  const [y, m, day] = d.toLocaleDateString("en-CA", { timeZone: TZ }).split("-").map(Number);
  const utc = Date.UTC(y, m - 1, day + 1);
  const ahead = Number(new Date(utc).toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", hourCycle: "h23" }).slice(0, 2)); // 1 in summer
  return new Date(utc - ahead * 36e5 - 1);
}

/** When an order must go out: the time the shop gave, else the order date plus the handling time in working days. */
export function dispatchDeadline(o: { order_date: string; ship_by?: string | null }, handlingDays: number) {
  const given = o.ship_by ? orderTime(o.ship_by) : null;
  if (given && !isNaN(given.getTime())) return given;
  const d = new Date(orderTime(o.order_date));
  if (isNaN(d.getTime())) return d;
  for (let left = handlingDays; left > 0; ) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) left--;
  }
  return endOfDay(d);
}

/** The buyer paid for a next-day or other fast service. Read from the service the shop sent, which each shop names its own way. */
export const isExpress = (service: string | null | undefined) =>
  /express|expedited|next.?day|same.?day|special.?delivery|guaranteed|\bexp\b|(parcelforce|courier|hermes|evri|dpd|yodel|dhl|ups)[ _-]?24/i.test(service ?? "");

export type StatusFacts = { status: string; archived_at?: string | null; shipping_service?: string | null; deadline: number };

/** Archived orders show under Archived only. An order still to go out is never treated as archived. */
export const isArchived = (o: { status: string; archived_at?: string | null }) => !!o.archived_at && (o.status === "shipped" || o.status === "cancelled");

/** Is this order under this choice? */
export function inStatus(k: OrderStatus, o: StatusFacts, now = Date.now()): boolean {
  if (k === "archived") return isArchived(o);
  if (isArchived(o)) return false;
  const waiting = o.status === "new" || o.status === "labelling";
  switch (k) {
    case "all": return o.status !== "deleted";
    case "awaiting": return waiting;
    case "overdue": return waiting && o.deadline < now;
    case "next24": return waiting && o.deadline >= now && o.deadline <= now + DAY;
    case "express": return waiting && isExpress(o.shipping_service);
    default: return o.status === k;
  }
}
