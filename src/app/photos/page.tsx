import { listGroups, listRoomPhotos, ungroupedCount } from "@/lib/photoRoom";
import { addGroupAction, deleteGroupAction, renameGroupAction } from "@/app/photo-actions";
import { SubmitButton } from "@/components/SubmitButton";
import { ConfirmButton } from "@/components/ConfirmButton";
import { RoomGrid } from "./RoomGrid";
import { RoomUpload } from "./RoomUpload";

export const dynamic = "force-dynamic";

export default async function PhotoRoomPage({ searchParams }: { searchParams: Promise<{ g?: string; msg?: string }> }) {
  const sp = await searchParams;
  const groups = listGroups();
  const loose = ungroupedCount();
  const current = sp.g === "none" ? null : groups.find((g) => String(g.id) === sp.g) ?? groups[0] ?? null;
  const key = current ? String(current.id) : "none";
  const photos = listRoomPhotos(current?.id ?? null);
  return (
    <>
      <div className="spread">
        <h1>Photo room</h1>
        <span className="hint">Keep photos in groups, then pick them on Add product.</span>
      </div>
      {sp.msg && <p className="ok">{sp.msg}</p>}
      <div className="room">
        <aside className="card stack room-groups">
          <strong>Groups</strong>
          {groups.map((g) => (
            <a key={g.id} href={`/photos?g=${g.id}`} className={`room-group ${current?.id === g.id ? "active" : ""}`}>
              {g.cover ? <img src={`/files/${g.cover}`} alt="" /> : <span className="room-empty" />}
              <span>{g.name}</span>
              <span className="badge">{g.count}</span>
            </a>
          ))}
          {loose > 0 && (
            <a href="/photos?g=none" className={`room-group ${!current ? "active" : ""}`}>
              <span className="room-empty" />
              <span>Not in a group</span>
              <span className="badge">{loose}</span>
            </a>
          )}
          <form action={addGroupAction} className="stack" style={{ marginTop: 8 }}>
            <input name="name" placeholder="New group, e.g. J5 hoodies Dec" />
            <SubmitButton className="secondary" pending="Adding...">Add group</SubmitButton>
          </form>
        </aside>

        <section className="stack" style={{ minWidth: 0 }}>
          <div className="card stack">
            <div className="spread">
              {current ? (
                <form action={renameGroupAction} className="row">
                  <input type="hidden" name="id" value={current.id} />
                  <input name="name" defaultValue={current.name} style={{ fontWeight: 700, fontSize: 18, maxWidth: 320 }} />
                  <SubmitButton className="secondary" pending="Saving...">Rename</SubmitButton>
                </form>
              ) : <h2 style={{ margin: 0 }}>{groups.length ? "Not in a group" : "Start by adding a group"}</h2>}
              {current && (
                <form action={deleteGroupAction} className="row">
                  <input type="hidden" name="id" value={current.id} />
                  <ConfirmButton className="danger-outline" message={`Delete the group "${current.name}"? Its photos move to Not in a group.`}>Delete group</ConfirmButton>
                </form>
              )}
            </div>
            <RoomUpload groupId={current ? String(current.id) : "none"} />
          </div>
          <RoomGrid key={key} here={key} photos={photos} groups={groups.map((g) => ({ id: g.id, name: g.name }))} />
        </section>
      </div>
    </>
  );
}
