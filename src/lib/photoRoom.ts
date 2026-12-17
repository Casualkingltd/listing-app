import fs from "node:fs/promises";
import crypto from "node:crypto";
import { db } from "./db";
import { imagePath } from "./images";

// Photo room: photos uploaded in batches into named groups, then used on listings.
// A photo used on a product is copied, so tidying the room never breaks a listing.

export type PhotoGroup = { id: number; name: string; count: number; cover: string | null; supplier_id: number | null; supplier_name: string | null };
export type RoomPhoto = { id: number; group_id: number | null; file: string; original_name: string | null; created_at: string };

export function listGroups(): PhotoGroup[] {
  return db()
    .prepare(
      `SELECT g.id, g.name, g.supplier_id, s.name AS supplier_name, COUNT(r.id) AS count, (SELECT file FROM room_photos x WHERE x.group_id = g.id ORDER BY x.id DESC LIMIT 1) AS cover
       FROM photo_groups g LEFT JOIN room_photos r ON r.group_id = g.id LEFT JOIN suppliers s ON s.id = g.supplier_id
       GROUP BY g.id ORDER BY s.name IS NULL, s.name COLLATE NOCASE, g.name COLLATE NOCASE`,
    )
    .all() as PhotoGroup[];
}

export function ungroupedCount(): number {
  return (db().prepare(`SELECT COUNT(*) AS n FROM room_photos WHERE group_id IS NULL`).get() as { n: number }).n;
}

export function listRoomPhotos(groupId: number | null): RoomPhoto[] {
  return (groupId == null
    ? db().prepare(`SELECT * FROM room_photos WHERE group_id IS NULL ORDER BY id DESC`).all()
    : db().prepare(`SELECT * FROM room_photos WHERE group_id = ? ORDER BY id DESC`).all(groupId)) as RoomPhoto[];
}

/** Every group with its photos, for the picker on Add product. */
export function roomForPicker() {
  const groups = listGroups().filter((g) => g.count > 0).map((g) => ({ id: g.id, name: g.supplier_name ? `${g.supplier_name} / ${g.name}` : g.name, supplier_id: g.supplier_id, photos: listRoomPhotos(g.id).map((p) => ({ id: p.id, file: p.file })) }));
  const loose = listRoomPhotos(null).map((p) => ({ id: p.id, file: p.file }));
  return loose.length ? [...groups, { id: 0, name: "Not in a group", photos: loose }] : groups;
}

export function addGroup(name: string, supplierId: number | null = null) {
  return Number(db().prepare(`INSERT INTO photo_groups (name, supplier_id) VALUES (?, ?)`).run(name.trim(), supplierId).lastInsertRowid);
}
export function setGroupSupplier(id: number, supplierId: number | null) {
  db().prepare(`UPDATE photo_groups SET supplier_id = ? WHERE id = ?`).run(supplierId, id);
}
export function renameGroup(id: number, name: string) {
  db().prepare(`UPDATE photo_groups SET name = ? WHERE id = ?`).run(name.trim(), id);
}

export function addRoomPhoto(groupId: number | null, file: string, originalName: string | null) {
  db().prepare(`INSERT INTO room_photos (group_id, file, original_name) VALUES (?, ?, ?)`).run(groupId, file, originalName);
}

export function movePhotos(ids: number[], groupId: number | null) {
  const st = db().prepare(`UPDATE room_photos SET group_id = ? WHERE id = ?`);
  db().transaction(() => ids.forEach((id) => st.run(groupId, id)))();
}

/** Copies photos to a group (new rows pointing at copies of the files). */
export async function copyPhotos(ids: number[], groupId: number | null) {
  for (const id of ids) {
    const p = db().prepare(`SELECT * FROM room_photos WHERE id = ?`).get(id) as RoomPhoto | undefined;
    if (!p) continue;
    const name = await copyFile(p.file);
    if (name) addRoomPhoto(groupId, name, p.original_name);
  }
}

export async function deletePhotos(ids: number[]) {
  for (const id of ids) {
    const p = db().prepare(`SELECT file FROM room_photos WHERE id = ?`).get(id) as { file: string } | undefined;
    if (!p) continue;
    db().prepare(`DELETE FROM room_photos WHERE id = ?`).run(id);
    await fs.unlink(imagePath(p.file)).catch(() => {});
  }
}

export async function deleteGroup(id: number, withPhotos: boolean) {
  if (withPhotos) await deletePhotos(listRoomPhotos(id).map((p) => p.id));
  db().prepare(`UPDATE room_photos SET group_id = NULL WHERE group_id = ?`).run(id);
  db().prepare(`DELETE FROM photo_groups WHERE id = ?`).run(id);
}

export async function copyFile(file: string): Promise<string | null> {
  // Image studio pictures keep their gs_<kind>_ start, so channels know they are finished designs.
  const keep = file.match(/^gs_[a-z]+_/)?.[0] ?? "";
  const name = `${keep}${Date.now()}-${crypto.randomBytes(6).toString("hex")}.jpg`;
  try {
    await fs.copyFile(imagePath(file), imagePath(name));
    return name;
  } catch {
    return null;
  }
}

/** Copies room photos (by id, in the order given) into new files for a product. */
export async function photosForProduct(ids: number[]): Promise<string[]> {
  const out: string[] = [];
  for (const id of ids) {
    const p = db().prepare(`SELECT file FROM room_photos WHERE id = ?`).get(id) as { file: string } | undefined;
    const name = p && (await copyFile(p.file));
    if (name) out.push(name);
  }
  return out;
}
