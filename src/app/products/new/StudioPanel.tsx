"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { Item } from "@/components/PhotoDrop";
import { STUDIO_KINDS, kindLabel, type StudioKind } from "@/lib/studioKinds";
import { inlineStudioStatus, redoInlineStudio, startInlineStudio } from "@/app/studio-actions";
import { isStaleAppError, reloadForUpdate } from "@/components/staleApp";

type Result = { kind: StudioKind; file: string | null; error: string | null; note?: string | null };
type Run = { id: number; status: string; error: string | null; results: Result[] };

/** The product's details typed on Add product, as plain lines for Gemini's lettering. */
function detailsFromForm(): string {
  const el = document.querySelector("form.add-product") as HTMLFormElement | null;
  if (!el) return "";
  const fd = new FormData(el);
  const v = (k: string) => String(fd.get(k) ?? "").trim();
  const size = ["b_size_l", "b_size_w", "b_size_h"].map(v);
  const lines = [
    v("b_features") && `Key features:\n${v("b_features")}`,
    v("b_material") && `Material: ${v("b_material")}`,
    size.some(Boolean) && `Measurements: ${[size[0] && `length ${size[0]}`, size[1] && `width ${size[1]}`, size[2] && `height ${size[2]}`].filter(Boolean).join(", ")} ${v("b_size_unit")}`,
    v("b_weight") && `Weight: ${v("b_weight")} ${v("b_weight_unit")}`,
    v("b_target") && `For: ${v("b_target")}`,
    v("b_care") && `Care: ${v("b_care")}`,
    v("var_rows") && v("var_rows") !== "[]" && (() => {
      try {
        const rows = JSON.parse(v("var_rows")) as { options: Record<string, string> }[];
        const by: Record<string, Set<string>> = {};
        rows.forEach((r) => Object.entries(r.options).forEach(([k, x]) => (by[k] ??= new Set()).add(x)));
        return Object.entries(by).map(([k, s]) => `${k}: ${[...s].join(", ")}`).join("\n");
      } catch {
        return "";
      }
    })(),
    v("notes") && `Seller's notes: ${v("notes")}`,
  ];
  return lines.filter(Boolean).join("\n");
}

/**
 * Add product, step 1: the Image studio in place. Uses the photos above as references and the details
 * typed on the form; the pictures appear here as Gemini makes them, and the ticked ones join the photos.
 */
export function StudioPanel({ ready, kinds: initial, items, onAdd }: { ready: boolean; kinds: StudioKind[]; items: Item[]; onAdd: (files: string[]) => void }) {
  const [kinds, setKinds] = useState<StudioKind[]>(initial);
  const [extra, setExtra] = useState("");
  const [run, setRun] = useState<Run | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [added, setAdded] = useState<Set<string>>(new Set());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const poll = (id: number) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      try {
        const r = await inlineStudioStatus(id);
        if (!r) return;
        setRun({ id, ...r });
        // New pictures are ticked as they arrive.
        setPicked((cur) => {
          const n = new Set(cur);
          r.results.forEach((x) => x.file && !added.has(x.file) && n.add(x.file));
          return n;
        });
        if (r.status === "running") poll(id);
      } catch (e) {
        if (isStaleAppError(e) && reloadForUpdate()) return;
        poll(id);
      }
    }, 3000);
  };
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const refs = items.filter((i) => i.kind !== "made" || i.name.startsWith("gs_main_"));
  const start = async () => {
    setErr("");
    if (!refs.length) return setErr("Add a photo or screenshot of the product above first.");
    if (!kinds.length) return setErr("Tick at least one kind of picture.");
    const fd = new FormData();
    for (const i of refs) fd.append("ref", i.kind === "file" ? i.file : i.kind === "room" ? `r${i.id}` : i.name);
    kinds.forEach((k) => fd.append("kinds", k));
    fd.set("details", detailsFromForm());
    fd.set("extra", extra);
    setBusy(true);
    try {
      const r = await startInlineStudio(fd);
      if (r.error || !r.id) setErr(r.error ?? "Could not start.");
      else {
        setRun({ id: r.id, status: "running", error: null, results: kinds.map((k) => ({ kind: k, file: null, error: null })) });
        poll(r.id);
      }
    } catch (e) {
      if (isStaleAppError(e) && reloadForUpdate()) return;
      setErr("Could not reach ListFlow. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const redo = async (kind: StudioKind) => {
    if (!run) return;
    await redoInlineStudio(run.id, kind, extra);
    setRun({ ...run, status: "running", results: run.results.map((r) => (r.kind === kind ? { kind, file: null, error: null } : r)) });
    poll(run.id);
  };
  const addPicked = () => {
    const files = (run?.results ?? []).map((r) => r.file).filter((f): f is string => !!f && picked.has(f) && !added.has(f));
    if (!files.length) return;
    onAdd(files);
    setAdded((cur) => new Set([...cur, ...files]));
  };

  if (!ready) {
    return <p className="hint" style={{ margin: 0 }}>Add a Gemini key on <Link href="/settings/ai#gemini">Settings → AI keys</Link> to make the main image, infographics, lifestyle and more right here.</p>;
  }
  const running = run?.status === "running";
  const ready_ = (run?.results ?? []).filter((r) => r.file);
  const waiting = ready_.filter((r) => !added.has(r.file!) && picked.has(r.file!)).length;
  return (
    <div className="stack studio-inline">
      <div className="spread">
        <strong>Make the listing images with Gemini</strong>
        <Link className="hint" href="/studio#skill" target="_blank">Your Gemini instructions</Link>
      </div>
      <span className="hint">Uses the photos and screenshots above as references, and what you type in Product basics (features, material, sizes, care, notes) for the lettering. Type those first for the best pictures.</span>
      <div className="studio-kinds">
        {STUDIO_KINDS.map((k) => (
          <label key={k.key} className="check" title={k.hint}>
            <input type="checkbox" checked={kinds.includes(k.key)} onChange={(e) => setKinds((c) => (e.target.checked ? [...c, k.key] : c.filter((x) => x !== k.key)))} />
            <span><strong>{k.label}</strong><span className="hint">{k.hint}</span></span>
          </label>
        ))}
      </div>
      <label>
        Anything else for the pictures (optional)
        <textarea rows={2} value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="e.g. Christmas feel. Lifestyle with a boy aged 8. Navy and gold." />
      </label>
      <div className="row">
        <button type="button" onClick={start} disabled={busy || running}>{busy ? "Sending to Gemini..." : running ? "Gemini is making them..." : run ? "Make a new set" : "Make the images"}</button>
        <span className="hint">About a minute each, three at a time. Each one is checked against your photos and made again if it differs.</span>
      </div>
      {err && <p className="warn" style={{ margin: 0 }}>{err}</p>}
      {run && (
        <>
          <div className="studio-results">
            {run.results.map((r) => (
              <div key={r.kind} className="studio-result">
                <label className="check">
                  {r.file && <input type="checkbox" checked={picked.has(r.file) || added.has(r.file)} disabled={added.has(r.file)} onChange={(e) => setPicked((c) => { const n = new Set(c); if (e.target.checked) n.add(r.file!); else n.delete(r.file!); return n; })} />}
                  <strong>{kindLabel(r.kind)}</strong>
                </label>
                {r.file ? (
                  <a href={`/files/${r.file}`} target="_blank"><img src={`/files/${r.file}`} alt={kindLabel(r.kind)} /></a>
                ) : (
                  <div className={`wait ${r.error ? "bad" : ""}`}>{r.error ?? (running ? "Gemini is making this..." : "Not made")}</div>
                )}
                {r.note && <span className={/^Still/.test(r.note) ? "error" : "hint"} style={{ fontSize: 12 }}>{r.note}</span>}
                <div className="row" style={{ gap: 6 }}>
                  {r.file && added.has(r.file) && <span className="badge listed">Added</span>}
                  {!running && <button type="button" className="secondary" onClick={() => redo(r.kind)}>Make again</button>}
                </div>
              </div>
            ))}
          </div>
          <div className="row">
            <button type="button" onClick={addPicked} disabled={!waiting}>Add {waiting || ""} ticked to the photos</button>
            <span className="hint">{running ? "You can add pictures as they arrive, or fill in the rest of the form meanwhile." : "The main image on white goes first; the others after your photos. Then carry on below and press Create listings."}</span>
          </div>
        </>
      )}
    </div>
  );
}
