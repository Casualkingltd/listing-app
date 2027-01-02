import { headers } from "next/headers";
import { db, type User } from "./db";
import { orderNo } from "./orderNo";
import { BUYER_COLS } from "./secrets";
import { currentUser } from "./users";

// Activity log: who signed in, and who saw, printed, exported or erased buyers' details.
// Each line says who asked, when, on which page, what they asked for and what came back. Lines with a service are
// exchanges of buyers' details with another company (a marketplace or a courier).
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
  notes: "Opened despatch notes or a packing list",
  courier_file: "Downloaded a courier file",
  orders_print: "Opened an orders list to print",
  orders_csv: "Downloaded orders (CSV)",
  orders_export: "Downloaded all orders",
  buyer_search: "Looked up one buyer's orders",
  buyer_export: "Downloaded one buyer's details",
  erased: "Erased buyers' details",
  erase_setting: "Automatic erasing changed",
  data_copied: "All data copied to another server",
  data_copy_refused: "Refused: copy of all data with a wrong code",
  claude_key_made: "Claude key made",
  claude_key_removed: "Claude key removed",
  claude_publish_changed: "Claude publishing changed",
  claude_refused: "Refused: Claude's entrance with a wrong key",
  claude_added: "Claude added a product",
  claude_discarded: "Claude removed a draft",
  claude_published: "Claude published a product",
  blocked: "Blocked: no access to buyers' details",
  ext_orders: "New orders collected",
  ext_booking: "Orders sent to the courier to book delivery",
  ext_labels: "Labels collected to print",
  ext_closure: "Buyer closed their account",
};

type AuditMore = { page?: string; request?: string; result?: string; service?: string };

/** Adds a line to the activity log. A logging problem never stops the person's work. */
export async function audit(action: string, user: Pick<User, "id" | "username"> | null, detail = "", more: AuditMore = {}) {
  try {
    let ip = "";
    let page = "";
    try {
      const h = await headers();
      // The last address is the one the hosting proxy added; earlier ones can be made up by the visitor.
      ip = (h.get("x-real-ip") || h.get("x-forwarded-for")?.split(",").pop() || "").trim();
      page = h.get("x-pathname") ?? "";
    } catch {}
    addAudit(action, user, detail, ip, { page, ...more });
  } catch (e) {
    console.error("[activity log]", e);
  }
}

/** The same, for work ListFlow does by itself (no visitor). */
export function addAudit(action: string, user: Pick<User, "id" | "username"> | null, detail = "", ip = "", more: AuditMore = {}) {
  db().prepare(`INSERT INTO audit_log (user_id, username, action, detail, ip, page, request, result, service) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(user?.id ?? null, user?.username ?? null, action, detail.slice(0, 300), ip.slice(0, 60), (more.page ?? "").slice(0, 200), (more.request ?? "").slice(0, 500), (more.result ?? "").slice(0, 4000), more.service ?? "");
}

/** The orders list. It redraws by itself, so the same view with the same orders is logged once every 15 minutes for each person. */
export async function auditOrdersList(user: User, request: string, result: string) {
  const same = db().prepare(`SELECT 1 FROM audit_log WHERE user_id = ? AND action = 'orders_viewed' AND request = ? AND result = ? AND at > datetime('now', '-15 minutes') LIMIT 1`).get(user.id, request.slice(0, 500), result.slice(0, 4000));
  if (!same) await audit("orders_viewed", user, "", { request, result });
}

/** An exchange of buyers' details with another company. Asked for by the signed-in person, or by ListFlow itself on its timer. */
export async function auditExternal(action: string, service: string, account: string, request: string, result: string) {
  const person = await currentUser().catch(() => null);
  await audit(action, person, account, { service, request, result });
}

export type AuditRow = { id: number; at: string; username: string | null; action: string; detail: string; ip: string; page: string; request: string; result: string; service: string };
export function listAudit(page: number, external = false, size = 200): AuditRow[] {
  return db().prepare(`SELECT id, at, username, action, detail, ip, page, request, result, service FROM audit_log WHERE service ${external ? "!=" : "="} '' ORDER BY id DESC LIMIT ? OFFSET ?`).all(size, (page - 1) * size) as AuditRow[];
}

export function trimAudit() {
  db().prepare(`DELETE FROM audit_log WHERE at < datetime('now', ?)`).run(`-${KEEP_LOG_DAYS} days`);
}

/** "3 orders: LF00001, LF00002..." for the log. */
export const orderList = (nos: string[]) => `${nos.length} order${nos.length === 1 ? "" : "s"}: ${nos.slice(0, 20).join(", ")}${nos.length > 20 ? "..." : ""}`;

/** Every order number, for what was shown or sent. */
export const allOrders = (nos: string[]) => (nos.length ? `${nos.length} order${nos.length === 1 ? "" : "s"}: ${nos.join(", ")}` : "No orders");

const PART: Record<(typeof BUYER_COLS)[number], string> = { buyer_name: "name", address1: "address", address2: "address", address3: "address", city: "address", county: "address", postcode: "address", phone: "phone", email: "email" };
/** Which kinds of details these orders held ("name, address, phone"), never the details themselves. */
export function kindsOf(rows: object[]) {
  const has = (k: string) => (rows as Record<string, unknown>[]).some((r) => r[k] && r[k] !== "Erased");
  return [...new Set(BUYER_COLS.filter(has).map((k) => PART[k]))].join(", ") || "no buyer details";
}

/** "2 orders: LF00001, LF00002 (name, address)". */
export const shown = (rows: { id: number }[]) => (rows.length ? `${allOrders(rows.map((r) => orderNo(r.id)))} (${kindsOf(rows)})` : "No orders");
