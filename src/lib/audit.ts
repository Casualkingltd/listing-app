import { headers } from "next/headers";
import { db, type User } from "./db";

// Activity log: who signed in, and who saw, printed, exported or erased buyers' details.
// Never put a buyer's name, address, phone or email in here: use order numbers.

export const KEEP_LOG_DAYS = 400; // marketplaces ask for at least 12 months

export const AUDIT_LABEL: Record<string, string> = {
  login: "Signed in",
  login_failed: "Wrong password",
  code_failed: "Wrong authenticator code",
  locked: "Login locked for 15 minutes",
  twostep_reset: "Two-step login reset",
  password_reset: "Password reset with the reset code",
  password_reset_refused: "Refused: password reset with a wrong code",
  person_added: "Person added",
  person_removed: "Person removed",
  password_changed: "Password changed",
  access_changed: "Buyer details access changed",
  orders_viewed: "Opened the orders list",
  order_viewed: "Opened an order",
  order_edited: "Edited an order",
  labels: "Opened labels",
  notes: "Opened despatch notes",
  courier_file: "Downloaded a courier file",
  orders_export: "Downloaded all orders",
  buyer_search: "Looked up one buyer's orders",
  buyer_export: "Downloaded one buyer's details",
  erased: "Erased buyers' details",
  erase_setting: "Automatic erasing changed",
  data_copied: "All data copied to another server",
  data_copy_refused: "Refused: copy of all data with a wrong code",
  blocked: "Blocked: no access to buyers' details",
};

/** Adds a line to the activity log. A logging problem never stops the person's work. */
export async function audit(action: string, user: Pick<User, "id" | "username"> | null, detail = "") {
  try {
    let ip = "";
    try {
      const h = await headers();
      // The last address is the one the hosting proxy added; earlier ones can be made up by the visitor.
      ip = (h.get("x-real-ip") || h.get("x-forwarded-for")?.split(",").pop() || "").trim();
    } catch {}
    addAudit(action, user, detail, ip);
  } catch (e) {
    console.error("[activity log]", e);
  }
}

/** The same, for work ListFlow does by itself (no visitor). */
export function addAudit(action: string, user: Pick<User, "id" | "username"> | null, detail = "", ip = "") {
  db().prepare(`INSERT INTO audit_log (user_id, username, action, detail, ip) VALUES (?, ?, ?, ?, ?)`).run(user?.id ?? null, user?.username ?? null, action, detail.slice(0, 300), ip.slice(0, 60));
}

/** Lists redraw by themselves, so opening the orders list is logged once every 15 minutes for each person. */
export async function auditOrdersList(user: User) {
  const recent = db().prepare(`SELECT 1 FROM audit_log WHERE user_id = ? AND action = 'orders_viewed' AND at > datetime('now', '-15 minutes') LIMIT 1`).get(user.id);
  if (!recent) await audit("orders_viewed", user);
}

export type AuditRow = { id: number; at: string; username: string | null; action: string; detail: string; ip: string };
export function listAudit(page: number, size = 200): AuditRow[] {
  return db().prepare(`SELECT id, at, username, action, detail, ip FROM audit_log ORDER BY id DESC LIMIT ? OFFSET ?`).all(size, (page - 1) * size) as AuditRow[];
}

export function trimAudit() {
  db().prepare(`DELETE FROM audit_log WHERE at < datetime('now', ?)`).run(`-${KEEP_LOG_DAYS} days`);
}

/** "3 orders: LF00001, LF00002..." for the log. */
export const orderList = (nos: string[]) => `${nos.length} order${nos.length === 1 ? "" : "s"}: ${nos.slice(0, 20).join(", ")}${nos.length > 20 ? "..." : ""}`;
