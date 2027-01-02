import { db, type Supplier } from "./db";
import { getSettings, ukNow } from "./settings";
import { autoSend, createPurchaseOrder, hasWaiting, sendInstantForNewOrders, updateDraft, updateDrafts } from "./purchasing";
import { createShippingBatch } from "./shipping";
import { pushStockAll, syncAll } from "./connectors";
import { applyDefaultLevels, applySpeedLevels, emailAlerts } from "./stockControl";
import { moveStock } from "./orders";
import { eraseBuyers } from "./buyerData";
import { addAudit, trimAudit } from "./audit";

// Runs inside the web server, once a minute. Each job runs at most once per UK day,
// at or after its cut-off time, and the day it last ran is stored so a restart
// does not repeat it.

function ranToday(key: string, today: string) {
  const r = db().prepare(`SELECT last_date FROM job_runs WHERE key = ?`).get(key) as { last_date: string } | undefined;
  return r?.last_date === today;
}
function markRan(key: string, today: string) {
  db().prepare(`INSERT INTO job_runs (key, last_date) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET last_date = excluded.last_date`).run(key, today);
}

export async function tick(now = new Date()) {
  const { date, time } = ukNow(now);
  const s = getSettings();

  // SKUs without a stock level get the default one, before any purchase order is made.
  const filled = applyDefaultLevels(moveStock);
  if (filled) console.log(`[scheduler] ${filled} SKU(s) now kept at the default stock level`);

  // Suppliers set to Auto. On Manual nothing is made or sent until the seller presses a button.
  const suppliers = db().prepare(`SELECT * FROM suppliers WHERE auto_send = 1 AND order_mode != 'instant' AND cutoff_time IS NOT NULL AND cutoff_time != ''`).all() as Supplier[];
  for (const sup of suppliers) {
    const key = `po:${sup.id}`;
    if (sup.cutoff_time! > time || ranToday(key, date)) continue;
    // Read again: an earlier supplier's email can take a while, and Manual may have been pressed meanwhile.
    if (!(db().prepare(`SELECT auto_send FROM suppliers WHERE id = ?`).get(sup.id) as { auto_send: number } | undefined)?.auto_send) continue;
    markRan(key, date);
    // Its unsent order already has everything waiting on it. One with only items typed by hand is left for the seller to send.
    const draft = updateDraft(sup.id);
    const id = draft ? (hasWaiting(draft.id) ? draft.id : null) : createPurchaseOrder(sup.id);
    if (id && (await autoSend(id)) === "failed") console.error(`[scheduler] PO ${id} email failed`);
  }

  // Stock levels that follow sales speed: once a day, early, before the first purchase orders.
  if (s.stock_auto === "1" && time >= "04:00" && !ranToday("stock-levels", date)) {
    markRan("stock-levels", date);
    const n = applySpeedLevels(moveStock);
    if (n) console.log(`[scheduler] ${n} stock level(s) changed to follow sales speed`);
  }
  try {
    await emailAlerts();
  } catch (e) {
    console.error("[scheduler] stock alert email failed", e);
  }

  // Once a day: old buyers' details (if switched on in My data) and activity older than 13 months.
  if (time >= "03:00" && !ranToday("tidy-personal", date)) {
    markRan("tidy-personal", date);
    trimAudit();
    const months = Number(s.erase_months);
    if (months >= 1) {
      const n = eraseBuyers({ months });
      if (n) addAudit("erased", null, `${n} order${n === 1 ? "" : "s"} older than ${months} months (automatic)`);
    }
    const days = Number(s.temu_erase_days);
    if (days >= 1) {
      const n = eraseBuyers({ temuDays: days });
      if (n) addAudit("erased", null, `${n} Temu order${n === 1 ? "" : "s"} despatched over ${days} days ago (automatic)`);
    }
  }

  if (s.shipping_auto === "1" && s.dispatch_cutoff && s.dispatch_cutoff <= time && !ranToday("shipping", date)) {
    markRan("shipping", date);
    createShippingBatch(true);
  }
}

const g = globalThis as unknown as { __scheduler?: NodeJS.Timeout; __syncing?: boolean; __lastFull?: number };

// Marketplace sync: stock goes out every minute (only what changed);
// orders, tracking and Click & Drop tracking every 5 minutes.
export async function syncTick() {
  if (g.__syncing) return;
  g.__syncing = true;
  try {
    if (!g.__lastFull || Date.now() - g.__lastFull >= 5 * 60_000) {
      g.__lastFull = Date.now();
      await syncAll();
    } else {
      await pushStockAll();
    }
    await sendInstantForNewOrders();
    updateDrafts(); // the unsent ones follow the orders that came in, and those dispatched or cancelled
  } finally {
    g.__syncing = false;
  }
}

export function startScheduler() {
  if (g.__scheduler) return;
  g.__scheduler = setInterval(() => {
    tick().catch((e) => console.error("[scheduler]", e));
    syncTick().catch((e) => console.error("[sync]", e));
    import("./watch").then((w) => w.watchTick()).catch((e) => console.error("[watch]", e));
    import("./backlog").then((b) => b.backlogTick()).catch((e) => console.error("[backlog]", e));
    import("./competitors").then((c) => c.competitorTick()).catch((e) => console.error("[competitors]", e));
    import("./offers").then((o) => o.offersTick()).catch((e) => console.error("[offers]", e));
    import("./aplus/store").then((a) => a.aplusTick()).catch((e) => console.error("[aplus]", e));
  }, 60_000);
  console.log("[scheduler] started");
}
