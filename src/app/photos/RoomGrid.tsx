"use client";
import { useRef, useState } from "react";
import { roomBulkAction } from "@/app/photo-actions";

export function RoomGrid({ photos, groups, here }: { photos: { id: number; file: string; original_name: string | null }[]; groups: { id: number; name: string }[]; here: string }) {
  const [sel, setSel] = useState<Set<number>>(new Set());
  const opRef = useRef<HTMLInputElement>(null);
  const setOp = (v: string) => { if (opRef.current) opRef.current.value = v; };
  const all = photos.length > 0 && sel.size === photos.length;
  const toggle = (id: number) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  if (!photos.length) return <p className="muted">No photos here yet.</p>;
  return (
    <form action={roomBulkAction} className="card stack">
      <input type="hidden" name="here" value={here} />
      {[...sel].map((id) => <input key={id} type="hidden" name="photo_ids" value={id} />)}
      <div className="row">
        <label className="row" style={{ flexDirection: "row", fontWeight: 400 }}>
          <input type="checkbox" checked={all} onChange={() => setSel(all ? new Set() : new Set(photos.map((p) => p.id)))} style={{ width: "auto" }} /> Select all ({photos.length})
        </label>
        <select name="target" defaultValue={groups.find((g) => String(g.id) !== here)?.id ?? "none"} style={{ width: 220 }}>
          {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          <option value="none">Not in a folder</option>
        </select>
        <input type="hidden" name="op" defaultValue="move" ref={opRef} />
        <button className="secondary" onClick={() => setOp("move")}>Move to folder</button>
        <button className="secondary" onClick={() => setOp("copy")}>Copy to folder</button>
        <button className="danger-outline" onClick={(e) => { setOp("delete"); if (sel.size && !window.confirm(`Delete ${sel.size} photo(s)?`)) e.preventDefault(); }}>Delete</button>
        <span className="hint">{sel.size} ticked</span>
      </div>
      <div className="room-grid">
        {photos.map((p) => (
          <label key={p.id} className={`room-photo ${sel.has(p.id) ? "sel" : ""}`} draggable onDragStart={(e) => e.dataTransfer.setData("text/room-photo", JSON.stringify({ id: p.id, file: p.file }))}>
            <input type="checkbox" checked={sel.has(p.id)} onChange={() => toggle(p.id)} />
            <img src={`/files/${p.file}`} alt="" loading="lazy" />
            <span className="hint" title={p.original_name ?? ""}>{p.original_name ?? ""}</span>
          </label>
        ))}
      </div>
    </form>
  );
}
