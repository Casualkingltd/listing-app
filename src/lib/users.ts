import crypto from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db, type User } from "./db";
import { COOKIE, verifyToken } from "./auth";

export function hashPassword(pw: string) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export function checkPassword(pw: string, stored: string) {
  const [, saltHex, hashHex] = stored.split("$");
  if (!saltHex || !hashHex) return false;
  const hash = crypto.scryptSync(pw, Buffer.from(saltHex, "hex"), 64);
  return crypto.timingSafeEqual(hash, Buffer.from(hashHex, "hex"));
}

export function userCount() {
  return (db().prepare(`SELECT COUNT(*) n FROM users`).get() as { n: number }).n;
}

export function listUsers(): (User & { totp_enabled?: number; password_changed_at?: string | null })[] {
  return db().prepare(`SELECT id, name, username, is_admin, see_buyers, totp_enabled, password_changed_at FROM users ORDER BY id`).all() as User[];
}

export async function currentUser(): Promise<User | null> {
  const id = await verifyToken((await cookies()).get(COOKIE)?.value);
  if (!id) return null;
  return (
    (db().prepare(`SELECT id, name, username, is_admin, see_buyers FROM users WHERE id = ?`).get(id) as User | undefined) ?? null
  );
}

export async function requireUser(): Promise<User> {
  const u = await currentUser();
  if (!u) redirect("/login");
  return u;
}

export async function requireAdmin(): Promise<User> {
  const u = await requireUser();
  if (!u.is_admin) redirect("/?denied=1");
  return u;
}
