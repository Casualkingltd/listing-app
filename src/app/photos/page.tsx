import { PageTabs, PHOTO_TABS } from "@/components/PageTabs";
import { listGroups, listRoomPhotos, ungroupedCount } from "@/lib/photoRoom";
import { addGroupAction, deleteGroupAction, renameGroupAction } from "@/app/photo-actions";
import { SubmitButton } from "@/components/SubmitButton";
import { ConfirmButton } from "@/components/ConfirmButton";
import { RoomGrid } from "./RoomGrid";
import { RoomUpload } from "./RoomUpload";
import { listSuppliers } from "@/lib/products";

export const dynamic = "force-dynamic";

export default async function PhotoRoomPage({ searchParams }: { searchParams: Promise<{ g?: string; msg?: string; s?: string }> }) {
  const sp = await searchParams;
  const groups = listGroups();
  const suppliers = listSuppliers();
  const loose = ungroupedCount();
  const current = sp.g === "none" ? null : groups.find((g) => String(g.id) === sp.g) ?? groups[0] ?? null;
  const key = current ? String(current.id) : "none";
  const photos = listRoomPhotos(current?.id ?? null);
  // Folders by supplier (shop), then item folders inside. Folders with no supplier come last.
  const shops = [
    ...suppliers.map((x) => ({ id: x.id, name: x.name, items: groups.filter((g) => g.supplier_id === x.id) })),
    { id: 0, name: "No supplier", items: groups.filter((g) => !g.supplier_id) },
  ].filter((x) => x.id !== 0 || x.items.length > 0);
  const openShop = current?.supplier_id ?? (sp.s ? Number(sp.s) : null);
  const addFor = sp.s ? Number(sp.s) : current?.supplier_id ?? "";
  return (
    <>
      <PageTabs items={PHOTO_TABS} current="/photos" />
      <div className="spread">
        <h1>Photo room</h1>
        <span className="hint">A folder for each supplier, with a folder for each item inside. Pick photos from them on Add product.</span>
      </div>
      {sp.msg && <p className="ok">{sp.msg}</p>}
      <div className="room">
        <aside className="card stack room-groups">
          <strong>Suppliers</strong>
          {shops.length === 0 && <span className="hint">No folders yet. Add one below.</span>}
          {shops.map((shop) => (
            <details key={shop.id} className="room-shop" open={shop.items.some((g) => g.id === current?.id) || openShop === shop.id || shops.length <= 3}>
              <summary>
                <span className="room-folder" aria-hidden>▸</span>
                <span>{shop.name}</span>
                <span className="badge">{shop.items.reduce((n, g) => n + g.count, 0)}</span>
              </summary>
              <div className="room-items">
                {shop.items.map((g) => (
                  <a key={g.id} href={`/photos?g=${g.id}`} className={`room-group ${current?.id === g.id ? "active" : ""}`}>
                    {g.cover ? <img src={`/files/${g.cover}`} alt="" /> : <span className="room-empty" />}
                    <span>{g.name}</span>
                    <span className="badge">{g.count}</span>
                  </a>
                ))}
                {shop.id > 0 && <a className="hint room-add" href={`/photos?s=${shop.id}#add-folder`}>+ New item folder</a>}
              </div>
            </details>
          ))}
          {loose > 0 && (
            <a href="/photos?g=none" className={`room-group ${!current ? "active" : ""}`}>
              <span className="room-empty" />
              <span>Not in a folder</span>
              <span className="badge">{loose}</span>
            </a>
          )}
          <form action={addGroupAction} className="stack" style={{ marginTop: 8 }} id="add-folder">
            <strong style={{ fontSize: 13 }}>New item folder</strong>
            <select name="supplier_id" defaultValue={String(addFor)} key={String(addFor)}>
              <option value="">No supplier</option>
              {suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
            <input name="name" placeholder="Item, e.g. Zip hoodie black" autoFocus={!!sp.s} />
            <SubmitButton className="secondary" pending="Adding...">Add folder</SubmitButton>
          </form>
        </aside>

        <section className="stack" style={{ minWidth: 0 }}>
          <div className="card stack">
            <div className="spread">
              {current ? (
                <form action={renameGroupAction} className="row">
                  <input type="hidden" name="id" value={current.id} />
                  <select name="supplier_id" defaultValue={current.supplier_id ?? ""} style={{ maxWidth: 220 }} title="Supplier folder">
                    <option value="">No supplier</option>
                    {suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                  </select>
                  <span className="muted">/</span>
                  <input name="name" defaultValue={current.name} style={{ fontWeight: 700, fontSize: 18, maxWidth: 320 }} />
                  <SubmitButton className="secondary" pending="Saving...">Save</SubmitButton>
                </form>
              ) : <h2 style={{ margin: 0 }}>{groups.length ? "Not in a folder" : "Start by adding a folder"}</h2>}
              {current && (
                <form action={deleteGroupAction} className="row">
                  <input type="hidden" name="id" value={current.id} />
                  <ConfirmButton className="danger-outline" message={`Delete the folder "${current.name}"? Its photos move to Not in a folder.`}>Delete folder</ConfirmButton>
                </form>
              )}
            </div>
            <RoomUpload groupId={current ? String(current.id) : "none"} />
          </div>
          <RoomGrid key={key} here={key} photos={photos} groups={groups.map((g) => ({ id: g.id, name: g.supplier_name ? `${g.supplier_name} / ${g.name}` : g.name }))} />
        </section>
      </div>
    </>
  );
}
