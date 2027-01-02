import { db } from "./db";
import { log, readCreds, setLogin } from "./connectors/common";
import { ebayLoginOf, ebayLoginOfToken } from "./connectors/ebay";

// Each eBay shop in ListFlow should be signed in to its own eBay account. Two shops signed in to the same one
// share a single listing for each product: the one sent last writes over the other. eBay's sign-in page keeps
// whoever signed in last in that browser, so this is easy to do by mistake.

type Shop = { id: number; name: string };
const ebayShops = () => db().prepare(`SELECT id, name FROM accounts WHERE channel = 'ebay' AND connected = 1 ORDER BY id`).all() as Shop[];

/** The eBay username a shop is signed in to. Null when eBay does not say. */
export async function ebayLogin(accountId: number): Promise<string | null> {
  const kept = readCreds(accountId).login;
  if (typeof kept === "string" && kept) return kept;
  const login = await ebayLoginOf(accountId).catch(() => null);
  if (login) setLogin(accountId, login);
  return login;
}

/** Another eBay shop signed in to this eBay account, if there is one. */
export async function shopWithLogin(login: string, exceptId: number): Promise<Shop | null> {
  for (const s of ebayShops()) if (s.id !== exceptId && (await ebayLogin(s.id)) === login) return s;
  return null;
}

/** The eBay shop that has most of this shop's listings too, which only happens when both used one eBay account. */
export function shopSharingListings(accountId: number): Shop | null {
  return (db().prepare(
    `SELECT a.id, a.name FROM listing_targets t JOIN listing_targets o ON o.external_id = t.external_id AND o.account_id != t.account_id AND o.product_id = t.product_id
     JOIN accounts a ON a.id = o.account_id AND a.channel = 'ebay' WHERE t.account_id = ? GROUP BY a.id ORDER BY COUNT(*) DESC LIMIT 1`,
  ).get(accountId) as Shop | undefined) ?? null;
}

/** Every eBay shop with its username, how many products are live on it, and how many of those listings another shop has too. */
export async function ebayStores() {
  const live = db().prepare(`SELECT COUNT(*) n FROM listing_targets WHERE account_id = ? AND status = 'listed'`);
  const shared = db().prepare(
    `SELECT a.name, COUNT(DISTINCT t.product_id) n FROM listing_targets t JOIN listing_targets o ON o.external_id = t.external_id AND o.account_id != t.account_id AND o.product_id = t.product_id
     JOIN accounts a ON a.id = o.account_id AND a.channel = 'ebay' WHERE t.account_id = ? GROUP BY a.id`,
  );
  const out = [];
  for (const s of ebayShops())
    out.push({
      shop: `eBay: ${s.name}`, login: await ebayLogin(s.id), live: (live.get(s.id) as { n: number }).n,
      same_listing_as: Object.fromEntries((shared.all(s.id) as { name: string; n: number }[]).map((x) => [`eBay: ${x.name}`, x.n])),
    });
  return out;
}

/** Refuses an eBay sign-in that belongs to another shop here. Signing in again to the shop's own account is always fine. */
export async function checkNewLogin(accountId: number, accessToken: string): Promise<{ before: string | null; now: string | null }> {
  const now = await ebayLoginOfToken(accessToken).catch(() => null);
  const before = readCreds(accountId).refresh_token ? await ebayLogin(accountId) : null;
  if (now && now !== before) {
    const other = await shopWithLogin(now, accountId);
    if (other) {
      const me = (db().prepare(`SELECT name FROM accounts WHERE id = ?`).get(accountId) as { name: string }).name;
      throw new Error(`Nothing was changed: you signed in to eBay as "${now}", which is the account ${other.name} uses. Sign out on ebay.co.uk, then press Connect again here and sign in with ${me}'s own eBay login.`);
    }
  }
  return { before, now };
}

/**
 * A shop that was signed in to another shop's eBay account now has its own. Its old listings are on the other shop's
 * eBay account, so they go to that shop here (stock and prices keep going out), and this shop's products wait to be
 * published on its own account. Orders not sent yet go with them, so their tracking reaches the right account.
 * Nothing is changed on eBay.
 */
export function moveListingsToOwner(accountId: number, owner: Shop): string {
  const d = db();
  type Row = { product_id: number; external_id: string | null; offer_id: string | null; sku_prefix: string | null; pushed_qty: number | null; pushed_sig: string | null; published_at: string | null };
  const done = { same: 0, moved: 0, left: [] as string[], orders: 0 };
  d.transaction(() => {
    const rows = d.prepare(`SELECT product_id, external_id, offer_id, sku_prefix, pushed_qty, pushed_sig, published_at FROM listing_targets WHERE account_id = ? AND external_id IS NOT NULL`).all(accountId) as Row[];
    const theirs = d.prepare(`SELECT external_id, status FROM listing_targets WHERE account_id = ? AND product_id = ?`);
    const give = d.prepare(
      `INSERT INTO listing_targets (product_id, account_id, status, external_id, offer_id, sku_prefix, pushed_qty, pushed_sig, published_at) VALUES (?, ?, 'listed', ?, ?, ?, ?, ?, ?)
       ON CONFLICT(product_id, account_id) DO UPDATE SET status = 'listed', error = NULL, queued = 0, external_id = excluded.external_id, offer_id = excluded.offer_id, sku_prefix = excluded.sku_prefix,
         pushed_qty = excluded.pushed_qty, pushed_sig = excluded.pushed_sig, published_at = excluded.published_at`,
    );
    const free = d.prepare(`UPDATE listing_targets SET status = 'selected', error = NULL, external_id = NULL, offer_id = NULL, sku_prefix = NULL, pushed_qty = NULL, pushed_sig = NULL, published_at = NULL, queued = 0 WHERE product_id = ? AND account_id = ?`);
    for (const r of rows) {
      const t = theirs.get(owner.id, r.product_id) as { external_id: string | null; status: string } | undefined;
      if (t?.external_id === r.external_id) done.same++;
      else if (t?.status === "listed") done.left.push(r.external_id!);
      else {
        give.run(r.product_id, owner.id, r.external_id, r.offer_id, r.sku_prefix, r.pushed_qty, r.pushed_sig, r.published_at);
        done.moved++;
      }
      free.run(r.product_id, accountId);
    }
    done.orders = d.prepare(`UPDATE OR IGNORE orders SET account_id = ? WHERE account_id = ? AND tracking_sent = 0 AND status NOT IN ('deleted','cancelled')`).run(owner.id, accountId).changes;
  })();
  const said = [
    `${done.same + done.moved} listing(s) are on ${owner.name}'s eBay account and stay live there`,
    done.orders ? `${done.orders} order(s) not sent yet moved to ${owner.name}` : "",
    done.left.length ? `${done.left.length} second listing(s) of a product ${owner.name} already sells are still live on its eBay account: end them there (${done.left.slice(0, 30).join(", ")}${done.left.length > 30 ? "..." : ""})` : "",
  ].filter(Boolean).join(". ") + ".";
  log(accountId, "connect", said, !done.left.length);
  return said;
}
