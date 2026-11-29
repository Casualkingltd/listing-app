import { db, type Supplier } from "./db";
import { getSettings, ukNow } from "./settings";
import { createPurchaseOrder, emailPurchaseOrder } from "./purchasing";
import { createShippingBatch } from "./shipping";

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

  if (s.po_auto_send === "1") {
    const suppliers = db().prepare(`SELECT * FROM suppliers WHERE order_mode != 'instant' AND cutoff_time IS NOT NULL AND cutoff_time != ''`).all() as Supplier[];
    for (const sup of suppliers) {
      const key = `po:${sup.id}`;
      if (sup.cutoff_time! > time || ranToday(key, date)) continue;
      markRan(key, date);
      const id = createPurchaseOrder(sup.id);
      if (id) {
        try {
          await emailPurchaseOrder(id);
        } catch (e) {
          console.error(`[scheduler] PO ${id} email failed:`, e);
        }
      }
    }
  }

  if (s.shipping_auto === "1" && s.dispatch_cutoff && s.dispatch_cutoff <= time && !ranToday("shipping", date)) {
    markRan("shipping", date);
    createShippingBatch(true);
  }
}

const g = globalThis as unknown as { __scheduler?: NodeJS.Timeout };

export function startScheduler() {
  if (g.__scheduler) return;
  g.__scheduler = setInterval(() => {
    tick().catch((e) => console.error("[scheduler]", e));
  }, 60_000);
  console.log("[scheduler] started");
}
