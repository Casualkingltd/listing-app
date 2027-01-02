import { db } from "./db";
import { moveStock } from "./orders";

/** The order fields an action can change, and that Undo puts back. */
const COLS = ["status", "courier_id", "carrier", "shipping_batch_id", "tracking_number", "tracking_sent", "tracking_error", "shipped_at", "tags", "group_key", "deleted_from", "archived_at", "goods_in"] as const;
type Snap = Record<number, Record<string, unknown>>;
const KEEP = 50;

const ph = (n: number[]) => n.map(() => "?").join(",");

function snapshot(ids: number[]): Snap {
  const out: Snap = {};
  if (!ids.length) return out;
  for (const r of db().prepare(`SELECT id, ${COLS.join(", ")} FROM orders WHERE id IN (${ph(ids)})`).all(...ids) as Record<string, unknown>[]) {
    const { id, ...rest } = r;
    out[Number(id)] = rest;
  }
  return out;
}

function stockOf(ids: number[]): Record<number, number> {
  const out: Record<number, number> = {};
  if (!ids.length) return out;
  for (const r of db()
    .prepare(`SELECT p.id, p.stock_qty FROM products p WHERE p.id IN (SELECT product_id FROM order_items WHERE order_id IN (${ph(ids)}) AND product_id IS NOT NULL)`)
    .all(...ids) as { id: number; stock_qty: number }[])
    out[r.id] = r.stock_qty;
  return out;
}

function restore(s: Snap) {
  const set = db().prepare(`UPDATE orders SET ${COLS.map((c) => `${c} = ?`).join(", ")} WHERE id = ?`);
  for (const [id, row] of Object.entries(s)) set.run(...COLS.map((c) => row[c] ?? null), Number(id));
}

/** Runs an order action and remembers how to undo it. A new action clears Redo. */
export function withUndo<T>(userId: number, label: string, ids: number[], fn: () => T): T {
  const before = snapshot(ids);
  const s0 = stockOf(ids);
  const r = fn();
  const after = snapshot(ids);
  const s1 = stockOf(ids);
  const stock: Record<number, number> = {};
  for (const [pid, q] of Object.entries(s1)) if (q !== s0[Number(pid)]) stock[Number(pid)] = q - (s0[Number(pid)] ?? q);
  if (JSON.stringify(before) === JSON.stringify(after) && !Object.keys(stock).length) return r;
  const d = db();
  d.prepare(`DELETE FROM undo_log WHERE user_id = ? AND undone = 1`).run(userId);
  d.prepare(`INSERT INTO undo_log (user_id, label, before, after, stock) VALUES (?, ?, ?, ?, ?)`).run(userId, label, JSON.stringify(before), JSON.stringify(after), JSON.stringify(stock));
  d.prepare(`DELETE FROM undo_log WHERE user_id = ? AND id NOT IN (SELECT id FROM undo_log WHERE user_id = ? ORDER BY id DESC LIMIT ${KEEP})`).run(userId, userId);
  return r;
}

type Entry = { id: number; label: string; before: string; after: string; stock: string };

/** What Undo and Redo would do now, for the buttons. */
export function undoState(userId: number) {
  const u = db().prepare(`SELECT id, label FROM undo_log WHERE user_id = ? AND undone = 0 ORDER BY id DESC LIMIT 1`).get(userId) as { label: string } | undefined;
  const r = db().prepare(`SELECT id, label FROM undo_log WHERE user_id = ? AND undone = 1 ORDER BY id ASC LIMIT 1`).get(userId) as { label: string } | undefined;
  return { undo: u?.label ?? null, redo: r?.label ?? null };
}

/** Steps back (undo) or forward (redo) one action. Returns a message. */
export function stepUndo(userId: number, dir: "undo" | "redo"): { msg: string; ok: boolean } {
  const d = db();
  const e = (dir === "undo"
    ? d.prepare(`SELECT * FROM undo_log WHERE user_id = ? AND undone = 0 ORDER BY id DESC LIMIT 1`)
    : d.prepare(`SELECT * FROM undo_log WHERE user_id = ? AND undone = 1 ORDER BY id ASC LIMIT 1`)
  ).get(userId) as Entry | undefined;
  if (!e) return { msg: dir === "undo" ? "Nothing to undo." : "Nothing to redo.", ok: false };
  const before = JSON.parse(e.before) as Snap;
  const after = JSON.parse(e.after) as Snap;
  const stock = JSON.parse(e.stock) as Record<string, number>;
  // Tracking that already reached the marketplace stays there: say so.
  const sentAlready = dir === "undo" && Object.keys(after).some((id) => {
    const now = d.prepare(`SELECT tracking_number, tracking_sent, status FROM orders WHERE id = ?`).get(Number(id)) as { tracking_number: string | null; tracking_sent: number; status: string } | undefined;
    return now && now.status === "shipped" && now.tracking_number && now.tracking_sent && !before[Number(id)]?.tracking_sent;
  });
  d.transaction(() => {
    restore(dir === "undo" ? before : after);
    for (const [pid, delta] of Object.entries(stock)) moveStock(Number(pid), dir === "undo" ? -delta : delta, dir === "undo" ? `undo: ${e.label}` : `redo: ${e.label}`, null, userId);
    d.prepare(`UPDATE undo_log SET undone = ? WHERE id = ?`).run(dir === "undo" ? 1 : 0, e.id);
  })();
  return {
    msg: `${dir === "undo" ? "Undone" : "Redone"}: ${e.label}.${sentAlready ? " The tracking number had already gone to the marketplace, so the order still shows as dispatched there." : ""}`,
    ok: true,
  };
}
