"use server";

import crypto from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { COOKIE, COOKIE_MAX_AGE, makePendingToken, makeToken, PENDING_COOKIE, PENDING_MAX_AGE, verifyPendingToken } from "@/lib/auth";
import { checkPassword, hashPassword, userCount } from "@/lib/users";
import { markResetCodeUsed, resetCodeMatches } from "@/lib/passwordReset";
import { checkTotp, clearFails, isLocked, markTotpUsed, passwordExpired, passwordProblem, recordFail, resetTotp, secUser, setPassword, storeTotpSecret, userTotpSecret, type SecUser } from "@/lib/security";

const enc = encodeURIComponent;
const secure = process.env.NODE_ENV === "production";

async function startPending(userId: number) {
  (await cookies()).set(PENDING_COOKIE, await makePendingToken(userId), { httpOnly: true, sameSite: "lax", secure, maxAge: PENDING_MAX_AGE, path: "/" });
}

async function startSession(userId: number) {
  const c = await cookies();
  c.delete(PENDING_COOKIE);
  c.set(COOKIE, await makeToken(userId), { httpOnly: true, sameSite: "lax", secure, maxAge: COOKIE_MAX_AGE, path: "/" });
}

/** Counts a wrong try, and logs it when that locks the login. */
async function fail(u: SecUser) {
  recordFail(u.id);
  const now = secUser(u.id);
  if (now && isLocked(now)) await audit("locked", u);
}

export async function pendingUserId() {
  return verifyPendingToken((await cookies()).get(PENDING_COOKIE)?.value);
}

export async function login(f: FormData) {
  const username = String(f.get("username") || "").trim();
  const password = String(f.get("password") || "");
  const row = db().prepare(`SELECT id FROM users WHERE username = ?`).get(username) as { id: number } | undefined;
  const u = row ? secUser(row.id) : null;
  if (u && isLocked(u)) {
    await audit("login_failed", u, "Tried while locked");
    redirect("/login?error=locked");
  }
  if (!u || !checkPassword(password, u.password_hash)) {
    // An unknown username is not written down: people sometimes type their password there by mistake.
    await audit("login_failed", u, u ? "" : "Unknown username");
    if (u) await fail(u);
    redirect("/login?error=1");
  }
  clearFails(u.id);
  await startPending(u.id);
  redirect("/login/verify");
}

// First run only: the setup code (SETUP_CODE in hosting settings) creates the first, admin login.
export async function setup(f: FormData) {
  if (userCount() > 0) redirect("/login");
  const code = String(f.get("code") || "");
  const real = process.env.SETUP_CODE || "";
  const a = crypto.createHash("sha256").update(code).digest();
  const b = crypto.createHash("sha256").update(real).digest();
  if (!real || !crypto.timingSafeEqual(a, b)) redirect("/login?error=code");
  const name = String(f.get("name") || "").trim();
  const username = String(f.get("username") || "").trim();
  const password = String(f.get("password") || "");
  if (!name || !username) redirect("/login?error=short");
  const problem = passwordProblem(password, username);
  if (problem) redirect(`/login?msg=${enc(problem)}`);
  const r = db()
    .prepare(`INSERT INTO users (name, username, password_hash, is_admin, password_changed_at) VALUES (?, ?, ?, 1, datetime('now'))`)
    .run(name, username, hashPassword(password));
  await startPending(Number(r.lastInsertRowid));
  redirect("/login/verify");
}

/** Checks the authenticator code. On first use it also switches two-step login on for this person. */
export async function verifyCode(f: FormData) {
  const id = await pendingUserId();
  if (!id) redirect("/login?error=timeout");
  const u = secUser(id)!;
  if (isLocked(u)) redirect("/login?error=locked");
  const secret = userTotpSecret(u);
  if (!secret) redirect("/login/verify");
  const step = checkTotp(secret, String(f.get("code") || ""), u.last_totp_step);
  if (step == null) {
    await audit("code_failed", u);
    await fail(u);
    redirect("/login/verify?error=code");
  }
  markTotpUsed(id, step);
  clearFails(id);
  if (!u.totp_enabled) storeTotpSecret(id, secret, true);
  await startSession(id);
  await audit("login", u);
  redirect(passwordExpired(u) ? "/change-password" : "/");
}

/**
 * Lost authenticator, for an admin: after the right password, the SETUP_CODE from the hosting
 * settings clears this person's two-step login so they can scan a new QR code straight away.
 * Wrong codes count towards the same lockout as wrong passwords.
 */
export async function recoverTwoStep(f: FormData) {
  const id = await pendingUserId();
  if (!id) redirect("/login?error=timeout");
  const u = secUser(id)!;
  if (isLocked(u)) redirect("/login?error=locked");
  if (!u.is_admin) redirect("/login/verify?error=recover-admin");
  const real = (process.env.SETUP_CODE || "").trim();
  if (!real) redirect("/login/verify?error=recover-missing");
  const a = crypto.createHash("sha256").update(String(f.get("setup_code") || "").trim()).digest();
  const b = crypto.createHash("sha256").update(real).digest();
  if (!crypto.timingSafeEqual(a, b)) {
    await audit("code_failed", u, "Wrong setup code");
    await fail(u);
    redirect("/login/verify?error=recover");
  }
  clearFails(id);
  resetTotp(id);
  await audit("twostep_reset", u, "With the setup code");
  console.log(`[security] two-step login reset with the setup code for user ${u.username}`);
  redirect("/login/verify?reset=1");
}

/**
 * Forgotten password, for an admin: RESET_CODE from the hosting settings sets a new password, once.
 * It does not sign anyone in and leaves two-step login on, so the authenticator code is still needed.
 */
export async function resetPassword(f: FormData) {
  const back = (m: string): never => redirect(`/login/reset?msg=${enc(m)}`);
  if (!resetCodeMatches(String(f.get("code") || ""))) {
    await audit("password_reset_refused", null);
    back("That reset code is not right. Copy RESET_CODE again from your hosting settings.");
  }
  const admins = db().prepare(`SELECT id, username FROM users WHERE is_admin = 1 ORDER BY id`).all() as { id: number; username: string }[];
  const username = String(f.get("username") || "").trim();
  const u = admins.find((a) => a.username.toLowerCase() === username.toLowerCase());
  // The code proves this is the owner, so a forgotten username can be shown too.
  if (!u) return back(`There is no admin with that username. Admin usernames: ${admins.map((a) => a.username).join(", ")}.`);
  const password = String(f.get("password") || "");
  if (password !== String(f.get("password2") || "")) back("The two new passwords are different.");
  const problem = passwordProblem(password, u.username);
  if (problem) back(problem);
  db().transaction(() => {
    setPassword(u.id, hashPassword(password));
    clearFails(u.id);
    markResetCodeUsed();
  })();
  await audit("password_reset", u, "With the reset code");
  redirect("/login?reset=1");
}

export async function cancelLogin() {
  (await cookies()).delete(PENDING_COOKIE);
  redirect("/login");
}
