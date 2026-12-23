import Link from "next/link";
import { PASSWORD_RULE } from "@/lib/security";
import { RESET_CODE_MIN, resetCodeState } from "@/lib/passwordReset";
import { SubmitButton } from "@/components/SubmitButton";
import { resetPassword } from "../actions";

export const dynamic = "force-dynamic";

export default async function ResetPage({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const { msg } = await searchParams;
  const state = resetCodeState();
  return (
    <div className="card narrow" style={{ maxWidth: 520 }}>
      <h1>Forgot your password?</h1>
      {msg && <p className="error">{msg}</p>}
      <p>If another admin can sign in, ask them to set a new password for you on the People page. If no admin can sign in, an admin password can be reset here with a code from your hosting settings.</p>
      {state === "ready" ? (
        <form action={resetPassword} className="stack">
          <label>Reset code<input name="code" type="password" autoComplete="off" required /><span className="hint">The RESET_CODE you added in your hosting settings.</span></label>
          <label>Username<input name="username" autoComplete="username" required /></label>
          <label>New password<input type="password" name="password" autoComplete="new-password" minLength={12} required /><span className="hint">{PASSWORD_RULE}</span></label>
          <label>New password again<input type="password" name="password2" autoComplete="new-password" minLength={12} required /></label>
          <div><SubmitButton pending="Saving...">Save new password</SubmitButton></div>
        </form>
      ) : (
        <>
          {state === "short" && <p className="warn">The RESET_CODE in your hosting settings is too short. It needs at least {RESET_CODE_MIN} characters.</p>}
          {state === "used" && <p className="warn">The RESET_CODE in your hosting settings has already been used. Change it to a new one to reset a password again, or remove it.</p>}
          <ol className="plain" style={{ paddingLeft: 20 }}>
            <li>Open Railway → your app → <strong>Variables</strong>.</li>
            <li>Add <strong>RESET_CODE</strong> with at least {RESET_CODE_MIN} random letters and numbers, and deploy the change.</li>
            <li>When the app has restarted, reload this page.</li>
          </ol>
        </>
      )}
      <p className="hint">You still need the code from your authenticator app to sign in.</p>
      <p><Link href="/login">Back to sign in</Link></p>
    </div>
  );
}
