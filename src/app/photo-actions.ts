"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/users";
import { saveImage } from "@/lib/images";
import { setGroupSupplier, addGroup, addRoomPhoto, copyPhotos, deleteGroup, deletePhotos, movePhotos, renameGroup } from "@/lib/photoRoom";

const enc = encodeURIComponent;
const ids = (f: FormData) => f.getAll("photo_ids").map(Number).filter(Boolean);
const back = (g: string, msg?: string) => redirect(`/photos?g=${g}${msg ? `&msg=${enc(msg)}` : ""}`);
const groupOf = (v: FormDataEntryValue | null) => (v && v !== "none" ? Number(v) || null : null);

export async function addGroupAction(f: FormData) {
  await requireUser();
  const name = String(f.get("name") ?? "").trim();
  if (!name) back("none", "Give the group a name.");
  const id = addGroup(name, Number(f.get("supplier_id")) || null);
  back(String(id));
}

export async function renameGroupAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const name = String(f.get("name") ?? "").trim();
  if (id && name) renameGroup(id, name);
  if (id && f.has("supplier_id")) setGroupSupplier(id, Number(f.get("supplier_id")) || null);
  back(String(id), "Saved.");
}

export async function deleteGroupAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const withPhotos = f.get("with_photos") === "1";
  await deleteGroup(id, withPhotos);
  back("none", withPhotos ? "Group and its photos deleted." : "Group deleted. Its photos are under Not in a group.");
}

export async function uploadRoomAction(f: FormData) {
  await requireUser();
  const g = groupOf(f.get("group_id"));
  let n = 0;
  for (const file of f.getAll("photos")) {
    if (typeof file === "string" || !file.size) continue;
    const name = await saveImage(Buffer.from(await file.arrayBuffer()));
    if (name) {
      addRoomPhoto(g, name, file.name || null);
      n++;
    }
  }
  revalidatePath("/photos");
  back(g ? String(g) : "none", `Added ${n} photo(s).`);
}

export async function roomBulkAction(f: FormData) {
  await requireUser();
  const op = String(f.get("op"));
  const list = ids(f);
  const here = String(f.get("here") ?? "none");
  if (!list.length) back(here, "Tick some photos first.");
  const target = groupOf(f.get("target"));
  if (op === "move") movePhotos(list, target);
  else if (op === "copy") await copyPhotos(list, target);
  else if (op === "delete") await deletePhotos(list);
  back(here, `${op === "move" ? "Moved" : op === "copy" ? "Copied" : "Deleted"} ${list.length} photo(s).`);
}
