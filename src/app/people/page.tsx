import { listUsers, requireUser } from "@/lib/users";
import { addUser, changePassword, deleteUser } from "@/app/actions";
import { SubmitButton } from "@/components/SubmitButton";

export const dynamic = "force-dynamic";

const MSG: Record<string, string> = { short: "Fill in every box. Passwords need at least 8 characters.", taken: "That username is already used." };

export default async function PeoplePage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  const me = await requireUser();
  const { error, ok } = await searchParams;
  const users = listUsers();
  return (
    <>
      <h1>People</h1>
      {error && <p className="warn">{MSG[error] ?? "Something went wrong."}</p>}
      {ok && <p className="muted">Saved.</p>}
      <table style={{ marginBottom: 20 }}>
        <thead><tr><th>Name</th><th>Username</th><th>Role</th><th>New password</th><th></th></tr></thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.id}>
              <td>{u.name}{u.id === me.id && " (you)"}</td>
              <td>{u.username}</td>
              <td>{u.is_admin ? "Admin" : "Member"}</td>
              <td>
                {(me.is_admin || u.id === me.id) && (
                  <form action={changePassword} className="row">
                    <input type="hidden" name="id" value={u.id} />
                    <input type="password" name="password" minLength={8} placeholder="At least 8 characters" style={{ width: 200 }} required />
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
              <label>Password<input type="password" name="password" minLength={8} required /></label>
            </div>
            <label className="row" style={{ flexDirection: "row", fontWeight: 400 }}>
              <input type="checkbox" name="is_admin" style={{ width: "auto" }} /> Admin (can add and remove people)
            </label>
            <div><SubmitButton pending="Adding...">Add person</SubmitButton></div>
          </form>
        </>
      ) : null}
    </>
  );
}
