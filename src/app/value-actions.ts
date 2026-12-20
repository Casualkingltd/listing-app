"use server";

import { requireUser } from "@/lib/users";
import { checkValues } from "@/lib/connectors";
import type { AccountValues } from "@/lib/connectors/common";
import { remember } from "@/lib/valueMatch";

/** Product page: each ticked eBay and Amazon account's view of the product's values (matched by rules, then the AI). */
export async function checkValuesAction(productId: number): Promise<AccountValues[]> {
  await requireUser();
  return checkValues(productId);
}

/** Keeps the value picked for a marketplace category, so it is sent from now on. */
export async function pickValueAction(channel: string, category: string, aspect: string, value: string, picked: string) {
  await requireUser();
  if (!channel || !category || !aspect || !value || !picked) return;
  remember(channel, category, aspect, value, picked);
}
