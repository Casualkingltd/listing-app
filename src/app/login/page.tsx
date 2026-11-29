import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import crypto from "node:crypto";
import { db } from "@/lib/db";
import { COOKIE, COOKIE_MAX_AGE, makeToken } from "@/lib/auth";
import { checkPassword, hashPassword, userCount } from "@/lib/users";

export const dynamic = "force-dynamic";

async function startSession(userId: number) {
  (await cookies()).set(COOKIE, await makeToken(userId), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: COOKIE_MAX_AGE,
    path: "/",
  });
}

async function login(formData: FormData) {
  "use server";
  const username = String(formData.get("username") || "").trim();
  const password = String(formData.get("password") || "");
  const u = db().prepare(`SELECT id, password_hash FROM users WHERE username = ?`).get(username) as
    | { id: number; password_hash: string }
    | undefined;
  if (!u || !checkPassword(password, u.password_hash)) redirect("/login?error=1");
  await startSession(u.id);
  redirect("/");
}

// First run only: the setup code (SETUP_CODE in hosting settings) creates the first, admin login.
async function setup(formData: FormData) {
  "use server";
  if (userCount() > 0) redirect("/login");
  const code = String(formData.get("code") || "");
  const real = process.env.SETUP_CODE || "";
  const a = crypto.createHash("sha256").update(code).digest();
  const b = crypto.createHash("sha256").update(real).digest();
  if (!real || !crypto.timingSafeEqual(a, b)) redirect("/login?error=code");
  const name = String(formData.get("name") || "").trim();
  const username = String(formData.get("username") || "").trim();
  const password = String(formData.get("password") || "");
  if (!name || !username || password.length < 8) redirect("/login?error=short");
  const r = db()
    .prepare(`INSERT INTO users (name, username, password_hash, is_admin) VALUES (?, ?, ?, 1)`)
    .run(name, username, hashPassword(password));
  await startSession(Number(r.lastInsertRowid));
  redirect("/");
}

const ERRORS: Record<string, string> = {
  "1": "That username or password is not right.",
  code: "That setup code is not right.",
  short: "Fill in every box. The password needs at least 8 characters.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const missing = ["SESSION_SECRET", ...(userCount() === 0 ? ["SETUP_CODE"] : [])].filter((k) => !process.env[k]?.trim());
  if (missing.length)
    return (
      <div className="card narrow">
        <h1>Almost there</h1>
        <p className="error">Add {missing.join(" and ")} in Railway (Variables), with something typed after the = sign. The app restarts by itself, then reload this page.</p>
      </div>
    );
  const firstRun = userCount() === 0;
  return (
    <div className="card narrow">
      <h1>{firstRun ? "Set up your login" : "Sign in"}</h1>
      {error && <p className="error">{ERRORS[error] ?? ERRORS["1"]}</p>}
      {firstRun ? (
        <form action={setup} className="stack">
          <p className="hint">This is the first visit. Create your own login; you can add your family's logins afterwards.</p>
          <label>Setup code<input name="code" type="password" required /><span className="hint">The SETUP_CODE from your hosting settings.</span></label>
          <label>Your name<input name="name" required /></label>
          <label>Username<input name="username" autoComplete="username" required /></label>
          <label>Password<input type="password" name="password" autoComplete="new-password" minLength={8} required /></label>
          <button type="submit">Create login</button>
        </form>
      ) : (
        <form action={login} className="stack">
          <label>Username<input name="username" autoComplete="username" autoFocus required /></label>
          <label>Password<input type="password" name="password" autoComplete="current-password" required /></label>
          <button type="submit">Sign in</button>
        </form>
      )}
    </div>
  );
}
