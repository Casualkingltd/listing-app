"use server";

import { db } from "@/lib/db";
import { requireUser } from "@/lib/users";
import { fitSku, SKU_MAX } from "@/lib/skuParts";

/**
 * Add product → the variation table: which of these SKUs ListFlow has already used, each with a free one
 * to use instead (-2, -3...), also different from the others in the list. Only taken SKUs are returned.
 */
export async function freeSkusAction(skus: string[]): Promise<Record<string, string>> {
  await requireUser();
  const taken = (s: string) => !!db().prepare(`SELECT 1 FROM products WHERE sku = ? COLLATE NOCASE`).get(s);
  const out: Record<string, string> = {};
  const used = new Set(skus.map((s) => s.toUpperCase()));
  for (const s of skus.slice(0, 200)) {
    if (!s || !taken(s)) continue;
    let next = s;
    for (let i = 2; taken(next) || used.has(next.toUpperCase()); i++) next = `${fitSku(s, SKU_MAX - String(i).length - 1)}-${i}`;
    used.add(next.toUpperCase());
    out[s] = next;
  }
  return out;
}
