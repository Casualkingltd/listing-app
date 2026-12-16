"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/users";
import { db } from "@/lib/db";
import { channelFieldGroups, productChannelFields, saveChannelFields, type FieldGroup } from "@/lib/channelFields";

/** Required marketplace details for a category and the picked accounts, with the values kept from last time. */
export async function channelFieldsAction(categoryId: number | null, accountIds: number[], productId?: number): Promise<FieldGroup[]> {
  await requireUser();
  let current = {};
  if (productId) {
    const r = db().prepare(`SELECT channel_fields FROM products WHERE id = ?`).get(productId) as { channel_fields: string | null } | undefined;
    current = productChannelFields(r?.channel_fields);
  }
  return channelFieldGroups(categoryId, accountIds.filter((n) => Number.isFinite(n)), current);
}

/** Product page: saves the typed details (and keeps them for the next product in the category). */
export async function saveChannelFieldsAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("product_id"));
  saveChannelFields(id, f);
  redirect(`/products/${id}?msg=${encodeURIComponent("Marketplace details saved. They are used the next time you publish.")}#where`);
}
