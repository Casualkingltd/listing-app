import { addAudit } from "./audit";
import { ImportError, importRow } from "./claudeImport";
import type { ClaudeCaller } from "./claudeKey";
import { checkValues } from "./connectors";
import { remember } from "./valueMatch";

// "Check values for each channel" for Claude: what each shop takes for the product's sizes, colours and details,
// and the value the seller picked when nothing on the shop's list matches.

async function look(id: number) {
  const row = importRow(id);
  if (row.state !== "ready" || !row.product_id) throw new ImportError("This product is not ready.", 409);
  return { row, shops: await checkValues(row.product_id) };
}

export async function values(id: number) {
  const { row, shops } = await look(id);
  return {
    id, ref: row.ref,
    shops: shops.map((a) => ({
      shop: a.account, error: a.error,
      values: a.rows.map((r) => ({ field: r.field, value: r.value, sent_as: r.sentAs, must_match: r.mustMatch, ...(r.sentAs == null ? { takes: r.options } : {}) })),
    })),
  };
}

/** Keeps the picked value for the shop's category, as Save does on the page: it is used there for every product from then on. */
export async function pickValue(id: number, p: { shop: string; field: string; value: string; use: string }, who: ClaudeCaller) {
  const { row, shops } = await look(id);
  const a = shops.find((x) => x.account === p.shop);
  if (!a) throw new ImportError(`"${p.shop}" is not one of this product's shops: ${shops.map((x) => x.account).join(", ")}.`);
  if (a.error) throw new ImportError(`${a.account} could not be asked about the details: ${a.error}`, 502);
  const r = a.rows.find((x) => x.field === p.field && x.value === p.value);
  if (!r) throw new ImportError(`${a.account} has no ${p.field} "${p.value}" for this product.`);
  // Only a gap is filled: one that already has a match may be in use on live listings.
  if (r.sentAs != null) throw new ImportError(`${a.account} already takes ${r.field} "${r.value}" as "${r.sentAs}". It can be changed on the product page.`, 409);
  if (!r.options.includes(p.use)) throw new ImportError(`${a.account} does not take "${p.use}". It takes: ${r.options.slice(0, 80).join(", ")}.`);
  remember(r.channel, r.category, r.aspect, r.value, p.use);
  addAudit("claude_changed", who.user, row.ref, "", { page: "/api/claude", request: `${a.account}: ${r.field} "${r.value}" is sent as "${p.use}"`, result: `Kept for category ${r.category}` });
  return values(id);
}
