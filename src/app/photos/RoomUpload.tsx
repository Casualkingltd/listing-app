"use client";
import { useRef, useState } from "react";
import { uploadRoomAction } from "@/app/photo-actions";

/** Drop a batch of photos onto the group, or click to choose them. Uploads straight away. */
export function RoomUpload({ groupId }: { groupId: string }) {
  const form = useRef<HTMLFormElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const send = (files: FileList | null) => {
    if (!files?.length || !input.current || !form.current) return;
    const dt = new DataTransfer();
    [...files].filter((f) => f.type.startsWith("image/")).forEach((f) => dt.items.add(f));
    input.current.files = dt.files;
    setBusy(true);
    form.current.requestSubmit();
  };
  return (
    <form ref={form} action={uploadRoomAction}>
      <input type="hidden" name="group_id" value={groupId} />
      <input ref={input} type="file" name="photos" multiple accept="image/*" style={{ display: "none" }} onChange={(e) => send(e.target.files)} />
      <div
        className={`drop-zone ${over ? "over" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); send(e.dataTransfer.files); }}
        onClick={() => input.current?.click()}
      >
        <strong>{busy ? "Uploading..." : "Drag a batch of photos here"}</strong>
        <span className="hint">or click to choose them. They go into this folder.</span>
      </div>
    </form>
  );
}
