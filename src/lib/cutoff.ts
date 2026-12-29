import { ukNow, ukToUtc } from "./settings";

// Which customer orders to take, for purchase orders and orders files:
//   none  no cut-off: every order, also ones that come in while you work
//   now   till now: the orders ListFlow had at the moment the button was pressed. Later ones wait for next time
//   time  orders placed up to a chosen date and time (UK)

export type Cut = { mode: "none" } | { mode: "now" | "time"; at: string }; // at: UTC, ISO
export const NO_CUT: Cut = { mode: "none" };

/** "now:2026-12-29T18:55:00.000Z" for links, forms and the database. */
export const cutText = (c: Cut) => (c.mode === "none" ? "none" : `${c.mode}:${c.at}`);

export function readCut(s: unknown): Cut {
  const m = String(s ?? "").match(/^(now|time):(.+)$/);
  const d = m ? new Date(m[2]) : null;
  return m && d && !isNaN(d.getTime()) ? { mode: m[1] as "now" | "time", at: d.toISOString() } : NO_CUT;
}

export function cutFromDate(date: string, time: string): Cut | null {
  const at = ukToUtc(date, time);
  return at ? { mode: "time", at } : null;
}

/** SQL that is true for an order (o) after the cut-off, with @cutAt as its value.
 *  "Till now" goes by when the order reached ListFlow, so an order that a shop sends late is never lost between two lists. */
export function afterCutSql(c: Cut) {
  return c.mode === "none" ? "0" : `replace(${c.mode === "now" ? "o.created_at" : "o.order_date"}, ' ', 'T') > @cutAt`;
}
export const cutArgs = (c: Cut) => (c.mode === "none" ? {} : { cutAt: c.at });

/** A date from an orders file. Written with a time zone it is compared exactly, otherwise as UK time. */
export function dateAfterCut(raw: string, parsed: string, c: Cut) {
  if (c.mode !== "time" || !raw) return false;
  if (/\d[T ]\d.*(Z|[+-]\d\d:?\d\d)$/i.test(raw.trim())) {
    const d = new Date(raw.trim());
    if (!isNaN(d.getTime())) return d.toISOString() > c.at;
  }
  const uk = ukNow(new Date(c.at));
  return parsed.slice(0, 16) > `${uk.date} ${uk.time}`;
}

/** "29/12/2026 18:55", UK time, from a UTC time (ISO, or as the database writes it). */
export function ukText(utc: string) {
  const u = ukNow(new Date(/Z$/.test(utc) ? utc : utc.replace(" ", "T") + "Z"));
  return `${u.date.split("-").reverse().join("/")} ${u.time}`;
}
