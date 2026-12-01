import { db, type Account } from "./db";
import { listingKeyFor } from "./channels";
import { getAccountSettings } from "./accountSettings";

// Every listing is kept in the app. An account's backlog is every product with an approved
// listing for that account's marketplace that is not live on that account yet, for example
// a new account, or one back from suspension. It can be published in one go, or by itself
// a few at a time while "Publish the backlog automatically" is on.

export type BacklogItem = { id: number; sku: string; title: string | null; images: string; status: string | null; error: string | null };

export function backlogFor(accountId: number, limit = 5000): BacklogItem[] {
  const a = db().prepare(`SELECT * FROM accounts WHERE id = ?`).get(accountId) as Account | undefined;
  if (!a) return [];
  return db()
    .prepare(
      `SELECT p.id, p.sku, p.title, p.images, t.status, t.error FROM products p
       JOIN listings l ON l.product_id = p.id AND l.channel = ? AND l.status = 'approved'
       LEFT JOIN listing_targets t ON t.product_id = p.id AND t.account_id = ?
       WHERE p.parent_id IS NULL AND (t.status IS NULL OR t.status != 'listed')
       ORDER BY p.id DESC LIMIT ?`,
    )
    .all(listingKeyFor(a.channel), accountId, limit) as BacklogItem[];
}

export function backlogCounts(): Map<number, number> {
  const accounts = db().prepare(`SELECT id FROM accounts`).all() as { id: number }[];
  return new Map(accounts.map((a) => [a.id, backlogFor(a.id).length]));
}

/** Publishes up to `max` backlog products to a connected account. Products that failed before are skipped unless retry is set. */
export async function publishBacklog(accountId: number, max = 25, retry = false) {
  const { publishTarget, isConnectable } = await import("./connectors");
  const a = db().prepare(`SELECT * FROM accounts WHERE id = ?`).get(accountId) as Account | undefined;
  if (!a) throw new Error("Account not found");
  if (!isConnectable(a.channel)) throw new Error("This marketplace has no direct connection: use Export for this account.");
  if (!a.connected) throw new Error("Connect this account first.");
  if (!a.active) throw new Error("This account is marked as suspended / not in use.");
  const items = backlogFor(accountId).filter((i) => retry || i.status !== "error").slice(0, max);
  const ins = db().prepare(`INSERT OR IGNORE INTO listing_targets (product_id, account_id) VALUES (?, ?)`);
  let ok = 0;
  const failed: string[] = [];
  for (const i of items) {
    ins.run(i.id, accountId);
    try {
      await publishTarget(i.id, accountId);
      ok++;
    } catch (e) {
      failed.push(`${i.sku}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { ok, failed, left: backlogFor(accountId).filter((i) => i.status !== "error").length };
}

/** Scheduler: accounts with automatic backlog publishing get a few listings a minute. */
let busy = false;
export async function backlogTick() {
  if (busy) return;
  busy = true;
  try {
    const accounts = db().prepare(`SELECT id FROM accounts WHERE connected = 1 AND active = 1`).all() as { id: number }[];
    for (const a of accounts) {
      if ((getAccountSettings(a.id) as Record<string, string>).auto_backlog !== "1") continue;
      await publishBacklog(a.id, 5).catch(() => {});
    }
  } finally {
    busy = false;
  }
}
