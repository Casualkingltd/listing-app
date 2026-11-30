import { requireUser } from "@/lib/users";
import { daysUntilExpiry, passwordExpired, PASSWORD_RULE, secUser } from "@/lib/security";
import { changeOwnPassword } from "@/app/actions";
import { SubmitButton } from "@/components/SubmitButton";

export const dynamic = "force-dynamic";

export default async function ChangePasswordPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  const me = await requireUser();
  const { error, ok } = await searchParams;
  const u = secUser(me.id)!;
  const forced = passwordExpired(u);
  return (
    <div className="card narrow" style={{ maxWidth: 480 }}>
      <h1>{forced ? "Choose a new password" : "Change your password"}</h1>
      {forced && <p className="warn">{u.must_change_password ? "The password rules are stronger now, so please choose a new password." : "Your password is a year old. Please choose a new one."}</p>}
      {!forced && <p className="muted">Your password expires in {daysUntilExpiry(u)} days.</p>}
      {error && <p className="error">{error}</p>}
      {ok && <p className="ok">Password changed.</p>}
      <form action={changeOwnPassword} className="stack">
        <label>Current password<input type="password" name="current" autoComplete="current-password" required /></label>
        <label>New password<input type="password" name="password" autoComplete="new-password" minLength={12} required /><span className="hint">{PASSWORD_RULE}</span></label>
        <label>New password again<input type="password" name="password2" autoComplete="new-password" minLength={12} required /></label>
        <div><SubmitButton pending="Saving...">Save new password</SubmitButton></div>
      </form>
    </div>
  );
}
