import { listUsers, requireUser } from "@/lib/users";
import { addUser, changePassword, deleteUser, resetTwoStepAction, setSeeBuyersAction } from "@/app/actions";
import { daysUntilExpiry, PASSWORD_RULE } from "@/lib/security";
import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";

export const dynamic = "force-dynamic";

const MSG: Record<string, string> = { short: "Fill in every box.", taken: "That username is already used." };

export default async function PeoplePage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string; msg?: string }> }) {
  const me = await requireUser();
  const { error, ok, msg } = await searchParams;
  const users = listUsers();
  return (
    <>
      <h1>People</h1>
      {error && <p className="warn">{MSG[error] ?? "Something went wrong."}</p>}
      {ok && <p className="ok">Saved.</p>}
      {msg && <p className="warn">{msg}</p>}
      <p className="muted">Every login needs a password ({PASSWORD_RULE.toLowerCase()}) and a code from an authenticator app. Passwords must be changed every 365 days. <Link href="/change-password">Change my password</Link></p>
      <table style={{ marginBottom: 20 }}>
        <thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Buyers&apos; details</th><th>Two-step login</th><th>Password expires</th><th>Set a new password</th><th></th></tr></thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.id}>
              <td>{u.name}{u.id === me.id && " (you)"}</td>
              <td>{u.username}</td>
              <td>{u.is_admin ? "Admin" : "Member"}</td>
              <td>
                {u.is_admin ? "Yes" : u.see_buyers ? "Yes" : "Hidden"}
                {!!me.is_admin && !u.is_admin && (
                  <form action={setSeeBuyersAction} style={{ marginTop: 6 }}><input type="hidden" name="id" value={u.id} /><input type="hidden" name="on" value={u.see_buyers ? "0" : "1"} /><button className="secondary">{u.see_buyers ? "Hide" : "Allow"}</button></form>
                )}
              </td>
              <td>
                {u.totp_enabled ? <span className="badge listed">On</span> : <span className="badge">Set up at next login</span>}
                {me.is_admin && u.id !== me.id && !!u.totp_enabled && (
                  <form action={resetTwoStepAction} style={{ marginTop: 6 }}><input type="hidden" name="id" value={u.id} /><button className="secondary" title="For a lost or new phone: they set it up again at next login">Reset</button></form>
                )}
              </td>
              <td>{daysUntilExpiry({ password_changed_at: u.password_changed_at ?? null })} days</td>
              <td>
                {(me.is_admin || u.id === me.id) && (
                  <form action={changePassword} className="row">
                    <input type="hidden" name="id" value={u.id} />
                    <input type="password" name="password" minLength={12} placeholder="12+ characters" style={{ width: 170 }} required />
                    <SubmitButton className="secondary" pending="Saving">Change</SubmitButton>
                  </form>
                )}
              </td>
              <td>
                {me.is_admin && u.id !== me.id && (
                  <form action={deleteUser}><input type="hidden" name="id" value={u.id} /><button className="secondary">Remove</button></form>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {me.is_admin ? (
        <>
          <h2>Add a person</h2>
          <form action={addUser} className="card stack">
            <div className="grid2">
              <label>Name<input name="name" required /></label>
              <label>Username<input name="username" required /></label>
              <label>Temporary password<input type="password" name="password" minLength={12} required /><span className="hint">{PASSWORD_RULE} They choose their own at first login, then set up two-step login.</span></label>
            </div>
            <label className="row" style={{ flexDirection: "row", fontWeight: 400 }}>
              <input type="checkbox" name="is_admin" style={{ width: "auto" }} /> Admin (can add and remove people, and always sees buyers&apos; details)
            </label>
            <label className="row" style={{ flexDirection: "row", fontWeight: 400 }}>
              <input type="checkbox" name="see_buyers" style={{ width: "auto" }} /> Can see buyers&apos; names and addresses (needed to print labels and despatch notes)
            </label>
            <div><SubmitButton pending="Adding...">Add person</SubmitButton></div>
          </form>
        </>
      ) : null}
    </>
  );
}
