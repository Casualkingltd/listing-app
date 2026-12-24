import { db } from "./db";
import { applyPrice, getAccountSettings, getTargetOverrides } from "./accountSettings";
import { getWatched, targetFor, watchEverything } from "./competitors";
import { skuPriceOn, targetPriceFor } from "./profit";
import { marketplaceLabel } from "./channels";
import { applyPriceFormula, isPriceFormula } from "./priceFormula";

// Stock page → tick SKUs → one cost price (what you pay the supplier) for all of them.
// Selling prices stay exactly as they were. Two things work a selling price out from the cost, so:
// - an account with a profit target (% or £) for the product keeps today's price as a fixed price instead;
// - the price check only suggests, instead of changing prices by itself, where the new cost would have moved one.
// The preview does all of it inside a transaction and rolls it back, so it shows what saving would do.

export type BulkCostInput = {
  ids: number[];
  /** 4.50 sets the cost; +10%, -5%, +2 or x1.2 changes the one there now. */
  cost: string;
  /** Leave SKUs that already have a cost price alone. */
  onlyMissing: boolean;
};

export type BulkCostPreview = {
  /** Every SKU whose cost changes. */
  rows: { id: number; sku: string; from: number | null; to: number }[];
  /** Ticked SKUs left as they are: they have a cost and "only missing" is on, or it is the same already. */
  same: number;
  /** Ticked SKUs with no cost to change by +10%, +2... */
  noCost: number;
  /** SKUs whose new cost is above their selling price. */
  aboveSelling: string[];
  /** Accounts where a profit target becomes a fixed price at today's selling price. */
  fixed: { label: string; products: number }[];
  /** Products the price check changes by itself: it now only suggests for `held`, and carries on for `running`. */
  held: number;
  running: number;
};

type Sku = { id: number; parent_id: number | null; sku: string; sell_price: number | null; cost_price: number | null };

/** Sets a product's cost price. Past sales with no cost recorded take it too, so daily profit fills in. */
export function setCost(productId: number, cost: number | null) {
  const d = db();
  d.prepare(`UPDATE products SET cost_price = ?, updated_at = datetime('now') WHERE id = ?`).run(cost, productId);
  if (cost == null) return;
  d.prepare(
    `UPDATE order_items SET unit_cost = ? WHERE unit_cost IS NULL AND (product_id = ? OR product_id IN (SELECT id FROM products WHERE parent_id = ? AND cost_price IS NULL))`,
  ).run(cost, productId, productId);
}

/** The ticked SKUs that sell (not the parents of variations), with the cost each one really has: its own, else its parent's. */
function loadSkus(ids: number[]): Sku[] {
  const get = db().prepare(
    `SELECT p.id, p.parent_id, p.sku, COALESCE(p.sell_price, pp.sell_price) AS sell_price, COALESCE(p.cost_price, pp.cost_price) AS cost_price
     FROM products p LEFT JOIN products pp ON pp.id = p.parent_id WHERE p.id = ? AND NOT EXISTS (SELECT 1 FROM products c WHERE c.parent_id = p.id)`,
  );
  return [...new Set(ids)].map((id) => get.get(id) as Sku | undefined).filter((s): s is Sku => !!s);
}

function plan(o: BulkCostInput) {
  if (!o.ids.length) throw new Error("Tick at least one SKU first.");
  if (!isPriceFormula(o.cost)) throw new Error("Type a cost price like 4.50, or a change like +10%, -5%, +2 or x1.2.");
  const skus = loadSkus(o.ids);
  const changes: { s: Sku; cost: number }[] = [];
  let noCost = 0;
  for (const s of skus) {
    if (o.onlyMissing && s.cost_price != null) continue;
    const t = applyPriceFormula(s.cost_price == null ? "" : String(s.cost_price), o.cost);
    if (t == null) noCost++;
    else if (!(Number(t) > 0)) throw new Error(`That would make the cost of ${s.sku} £0. Type a cost of more than £0.`);
    else if (Number(t) !== s.cost_price) changes.push({ s, cost: Number(t) });
  }
  return { skus, changes, noCost, products: [...new Set(changes.map((c) => c.s.parent_id ?? c.s.id))] };
}

type Lite = { id: number; sell_price: number | null; cost_price: number | null; weight_g: number | null; package: string | null; ship_cost: number | null };

/** Where a profit target sets this product's price on an account: today's price becomes a fixed one. Returns those accounts. */
function fixTargetPrices(productId: number): { id: number; label: string }[] {
  const d = db();
  const accounts = d.prepare(`SELECT a.id, a.name, a.channel FROM listing_targets t JOIN accounts a ON a.id = t.account_id WHERE t.product_id = ? AND t.overrides IS NOT NULL ORDER BY a.channel, a.name COLLATE NOCASE`).all(productId) as { id: number; name: string; channel: string }[];
  const p = d.prepare(`SELECT id, sell_price, cost_price, weight_g, package, ship_cost FROM products WHERE id = ?`).get(productId) as Lite;
  const kids = d.prepare(`SELECT id, sell_price, cost_price, weight_g FROM products WHERE parent_id = ?`).all(productId) as Lite[];
  const out: { id: number; label: string }[] = [];
  for (const a of accounts) {
    const { target_pct, target_gbp, sku_prices: _old, ...rest } = getTargetOverrides(productId, a.id) as Record<string, string>;
    if (!target_pct && !target_gbp) continue;
    const each = kids.map((k) => ({
      id: k.id,
      price: skuPriceOn(productId, a, { id: k.id, sell_price: k.sell_price ?? p.sell_price, cost_price: k.cost_price ?? p.cost_price, weight_g: k.weight_g ?? p.weight_g, package: p.package, ship_cost: p.ship_cost }).price,
    }));
    const known = each.filter((k): k is { id: number; price: number } => k.price != null);
    const main =
      targetPriceFor(productId, a, p) ?? (known.length ? Math.min(...known.map((k) => k.price)) : rest.price ? Number(rest.price) : applyPrice(p.sell_price, { ...getAccountSettings(a.id), ...rest }));
    // Never had a price: the target gives it its first one.
    if (main == null) continue;
    const o: Record<string, unknown> = { ...rest, price: main.toFixed(2) };
    // Variations can have different costs, so different prices from one target: each keeps its own.
    if (known.some((k) => k.price !== main)) o.sku_prices = Object.fromEntries(known.map((k) => [k.id, k.price.toFixed(2)]));
    d.prepare(`UPDATE listing_targets SET overrides = ? WHERE product_id = ? AND account_id = ?`).run(JSON.stringify(o), productId, a.id);
    out.push({ id: a.id, label: `${marketplaceLabel(a.channel)}: ${a.name}` });
  }
  return out;
}

/** What the price check would do now on each account of a product it changes by itself; null when it does not. */
function autoCheck(productId: number) {
  const w = getWatched(productId);
  if (w?.mode !== "auto") return null;
  return w.accounts.filter((a) => a.enabled).map((a) => {
    const t = targetFor(w, a);
    // Without a floor (no cost yet) it changes nothing.
    return t.floor == null ? "waiting" : `${t.price}`;
  }).join("|");
}

/** Writes the planned costs, keeping every selling price. Must run inside a transaction. */
function write(p: ReturnType<typeof plan>) {
  const d = db();
  const checks = new Map(p.products.map((id) => [id, autoCheck(id)]));
  const fixed = new Map<number, { label: string; products: number }>();
  for (const id of p.products)
    for (const a of fixTargetPrices(id)) fixed.set(a.id, { label: a.label, products: (fixed.get(a.id)?.products ?? 0) + 1 });

  for (const c of p.changes) setCost(c.s.id, c.cost);
  // The main product's cost is its dearest variation, once every variation has its own. Until then
  // the empty ones use the main product's cost, so it stays: a SKU that was not ticked never changes.
  for (const id of p.products) {
    const k = d.prepare(`SELECT COUNT(*) AS n, COUNT(cost_price) AS own, MAX(cost_price) AS dearest FROM products WHERE parent_id = ?`).get(id) as { n: number; own: number; dearest: number | null };
    if (k.n && k.own === k.n) d.prepare(`UPDATE products SET cost_price = ? WHERE id = ?`).run(k.dearest, id);
  }

  let held = 0;
  let running = 0;
  for (const [id, before] of checks) {
    if (before == null) continue;
    if (autoCheck(id) === before) running++;
    else {
      d.prepare(`UPDATE price_rules SET mode = 'suggest' WHERE product_id = ?`).run(id);
      held++;
    }
  }
  return { fixed: [...fixed.values()], held, running };
}

class Rollback extends Error {}

export function previewBulkCost(o: BulkCostInput): BulkCostPreview {
  const p = plan(o);
  watchEverything();
  let effect: ReturnType<typeof write> = { fixed: [], held: 0, running: 0 };
  try {
    db().transaction(() => {
      effect = write(p);
      throw new Rollback();
    })();
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
  return {
    rows: p.changes.map((c) => ({ id: c.s.id, sku: c.s.sku, from: c.s.cost_price, to: c.cost })),
    same: p.skus.length - p.changes.length - p.noCost,
    noCost: p.noCost,
    aboveSelling: p.changes.filter((c) => c.s.sell_price != null && c.cost > c.s.sell_price).map((c) => c.s.sku),
    ...effect,
  };
}

/** Saves the cost on every ticked SKU. Returns how many changed. */
export function saveBulkCost(o: BulkCostInput): number {
  const p = plan(o);
  watchEverything();
  db().transaction(() => write(p))();
  return p.changes.length;
}
