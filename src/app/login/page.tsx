import Link from "next/link";
import { userCount } from "@/lib/users";
import { PASSWORD_RULE } from "@/lib/security";
import { login, setup } from "./actions";

export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  "1": "That username or password is not right.",
  code: "That setup code is not right.",
  short: "Fill in every box.",
  locked: "Too many wrong attempts. This login is locked for 15 minutes.",
  timeout: "That took too long. Please sign in again.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; msg?: string; reset?: string }> }) {
  const { error, msg, reset } = await searchParams;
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
      <p className="login-brand"><span className="logo">LF</span> ListFlow</p>
      <h1>{firstRun ? "Set up your login" : "Sign in"}</h1>
      {error && <p className="error">{ERRORS[error] ?? ERRORS["1"]}</p>}
      {reset && <p className="ok">Your new password is saved. Sign in with it, then type the code from your authenticator app. You can now remove RESET_CODE from your hosting settings.</p>}
      {msg && <p className="error">{msg}</p>}
      {firstRun ? (
        <form action={setup} className="stack">
          <p className="hint">This is the first visit. Create your own login; you can add your family&apos;s logins afterwards. Next you will set up two-step login with an authenticator app on your phone.</p>
          <label>Setup code<input name="code" type="password" required /><span className="hint">The SETUP_CODE from your hosting settings.</span></label>
          <label>Your name<input name="name" required /></label>
          <label>Username<input name="username" autoComplete="username" required /></label>
          <label>Password<input type="password" name="password" autoComplete="new-password" minLength={12} required /><span className="hint">{PASSWORD_RULE}</span></label>
          <button type="submit">Create login</button>
        </form>
      ) : (
        <form action={login} className="stack">
          <label>Username<input name="username" autoComplete="username" autoFocus required /></label>
          <label>Password<input type="password" name="password" autoComplete="current-password" required /></label>
          <button type="submit">Continue</button>
          <p className="hint"><Link href="/login/reset">Forgot your password?</Link></p>
        </form>
      )}
    </div>
  );
}
