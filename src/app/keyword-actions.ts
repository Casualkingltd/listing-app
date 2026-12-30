"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { findKeywords } from "@/lib/keywords";
import { requireUser } from "@/lib/users";

/** Product page → Competitor keywords → Find. Changes no listing. */
export async function findKeywordsAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  await findKeywords(id, String(f.get("query") ?? ""));
  revalidatePath(`/products/${id}`);
  redirect(`/products/${id}#keywords`);
}
