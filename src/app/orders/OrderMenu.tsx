"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { ServiceOptions, type ServiceOpt } from "./ServiceOptions";
import { useRouter } from "next/navigation";
import { orderAction, type ActionResult } from "@/app/order-actions";

type Opt = { key: string; label: string; kind: string };
type Ask = null | "service" | "group" | "tag" | "other";

const ITEMS: { op: string; label: string; ask?: Ask; danger?: boolean; confirm?: string; single?: boolean; when?: string[]; sep?: boolean; final?: boolean }[] = [
  { op: "postage", label: "Apply postage", when: ["new"] },
  { op: "service", label: "Set shipping service…", ask: "service", when: ["new", "labelling"] },
  { op: "batch", label: "Create batch", when: ["new"] },
  { op: "clone", label: "Clone" },
  { op: "edit", label: "Edit package contents", single: true },
  { op: "notes", label: "Generate despatch notes", sep: true },
  { op: "packlist", label: "Packing list by supplier" },
  { op: "labels", label: "Generate labels", when: ["new", "labelling"], final: true },
  { op: "print_labels", label: "Print labels", when: ["labelling", "shipped", "archived"] },
  { op: "manage", label: "Manage order", single: true, sep: true },
  { op: "despatched", label: "Mark as dispatched", when: ["new", "labelling"], confirm: "Mark {n} as dispatched? Purchase orders you have not sent yet update by themselves.\n\nTracking numbers on them go to your shops. An order without a tracking number is marked here only, so your shop still shows it as waiting." },
  { op: "manifest", label: "Manifest Royal Mail (Click & Drop)", final: true, confirm: "Manifest all Royal Mail orders waiting in Click & Drop now? This makes today's collection list for your Royal Mail driver." },
  { op: "despatched_other", label: "Mark as dispatched with tracking…", ask: "other", when: ["new", "labelling"] },
  { op: "group", label: "Move to group…", ask: "group", sep: true },
  { op: "supplier", label: "Buy from another supplier", when: ["new", "labelling"] },
  { op: "tag", label: "Add tag…", ask: "tag" },
  { op: "untag", label: "Remove tags" },
  { op: "cancel", label: "Cancel order", when: ["new", "labelling"], confirm: "Cancel {n}? Items go back into stock.", sep: true },
  { op: "archive", label: "Archive", when: ["shipped", "cancelled"] },
  { op: "unarchive", label: "Move out of Archived", when: ["archived"] },
  { op: "delete", label: "Delete", danger: true, confirm: "Delete {n} from ListFlow only? Nothing changes on your shops: the sale stays there, and stock stays as it is. Tracking not sent yet will not be sent. You can bring it back under Deleted.\n\nIf the sale is not going ahead, use Cancel order instead, so the items go back in stock." },
  { op: "restore", label: "Restore", when: ["deleted"] },
  { op: "reset", label: "Reset status", danger: true, when: ["labelling", "shipped", "cancelled", "archived"], confirm: "Put {n} back to Needs postage? It leaves its batch and tracking is cleared. A cancelled order takes its items off stock again." },
];

export function OrderMenu({
  ids,
  status,
  couriers,
  groups,
  button,
  single,
  onDone,
  only,
  direct,
  className,
}: {
  ids: number[];
  status?: string;
  couriers: ServiceOpt[];
  groups: Opt[];
  button: React.ReactNode;
  single?: boolean;
  onDone?: () => void;
  /** Show only these actions (e.g. the postage ones), in this order. */
  only?: string[];
  /** The button does this one action straight away, with no menu. */
  direct?: string;
  className?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [ask, setAsk] = useState<Ask>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top: 0, left: 0 });

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const n = ids.length === 1 ? "this order" : `${ids.length} orders`;
  const run = (op: string, data: Record<string, string> = {}) => {
    setOpen(false);
    setAsk(null);
    if (op === "edit" || op === "manage") return router.push(`/orders/${ids[0]}`);
    if (op === "supplier") return router.push(`/purchasing/switch?orders=${ids.join(",")}`);
    if (op === "print_labels") {
      window.open(`/orders/labels?ids=${ids.join(",")}`, "_blank");
      return;
    }
    if (op === "notes") {
      window.open(`/print?type=packing&ids=${ids.join(",")}`, "_blank");
      return;
    }
    if (op === "packlist") {
      window.open(`/print?type=packlist&ids=${ids.join(",")}`, "_blank");
      return;
    }
    start(async () => {
      const r = await orderAction(op, ids, data);
      window.dispatchEvent(new CustomEvent("order-toast", { detail: r }));
      if (r.open) window.open(r.open, "_blank");
      if (r.go) router.push(r.go);
      else router.refresh();
      if (r.ok) onDone?.();
    });
  };
  const choose = (it: (typeof ITEMS)[number]) => {
    if (it.ask) {
      setOpen(false);
      setForm({});
      setAsk(it.ask);
      return;
    }
    if (it.confirm && !confirm(it.confirm.replace("{n}", n))) return;
    run(it.op);
  };

  return (
    <div className="om" ref={box}>
      <button
        type="button"
        className={className ?? (single ? "secondary" : "om-dots")}
        aria-label={direct ? undefined : "Order actions"}
        disabled={pending}
        onClick={(e) => {
          const d = direct && ITEMS.find((x) => x.op === direct);
          if (d) return choose(d);
          const r = e.currentTarget.getBoundingClientRect();
          const left = Math.max(8, Math.min(r.left, window.innerWidth - 300));
          const top = r.bottom + 4 + 560 > window.innerHeight ? Math.max(8, window.innerHeight - 570) : r.bottom + 4;
          setPos({ top, left });
          setOpen(!open);
        }}
      >
        {pending ? "Working…" : button}
      </button>
      {open && (
        <div className="om-box" style={{ top: pos.top, left: pos.left }}>
          {(only ? only.map((k) => ITEMS.find((x) => x.op === k)!).filter(Boolean).map((x) => ({ ...x, sep: false })) : ITEMS).filter((x) => (x.op === "restore") === (status === "deleted") && (x.op !== "unarchive" || !!only || status === "archived") && (x.op !== "archive" || status !== "archived")).map((it) => {
            if (it.single && ids.length !== 1) return null;
            const off = !!(status && it.when && !it.when.includes(status));
            return (
              <div key={it.op}>
                {it.sep && <div className="om-sep" />}
                <button type="button" className={`om-item ${it.danger ? "danger-text" : ""}`} disabled={off} title={off ? "Not available for this order's status" : undefined} onClick={() => choose(it)}>
                  {it.label}
                  {it.final && <span className="om-final" title="This goes to the courier, so Undo can't reverse it">can't undo</span>}
                </button>
              </div>
            );
          })}
        </div>
      )}
      {ask && (
        <>
          <div className="ot-backdrop dim" onClick={() => setAsk(null)} />
          <form
            className="om-dialog card stack"
            onSubmit={(e) => {
              e.preventDefault();
              run(ask === "other" ? "despatched_other" : ask, form);
            }}
          >
            <h2 style={{ margin: 0 }}>
              {ask === "service" ? "Set shipping service" : ask === "group" ? "Move to group" : ask === "tag" ? "Add tag" : "Despatched by other courier"}
            </h2>
            <p className="hint">For {n}.</p>
            {ask === "service" && (
              <select autoFocus required value={form.courier_id ?? ""} onChange={(e) => setForm({ courier_id: e.target.value })}>
                <option value="">Choose…</option>
                <ServiceOptions services={couriers} />
              </select>
            )}
            {ask === "group" && (
              <select autoFocus value={form.group ?? ""} onChange={(e) => setForm({ group: e.target.value })}>
                <option value="">Automatic (by supplier)</option>
                <optgroup label="Suppliers">
                  {groups.filter((g) => g.kind === "supplier").map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}
                </optgroup>
                {groups.some((g) => g.kind === "group") && (
                  <optgroup label="Your groups">
                    {groups.filter((g) => g.kind === "group").map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}
                  </optgroup>
                )}
                <option value="misc">Miscellaneous orders</option>
              </select>
            )}
            {ask === "tag" && <input autoFocus required placeholder="e.g. Priority" value={form.tag ?? ""} onChange={(e) => setForm({ tag: e.target.value })} />}
            {ask === "other" && (
              <>
                <label>
                  Courier
                  <input autoFocus required placeholder="e.g. Evri, DPD, Parcelforce" list="om-couriers" value={form.carrier ?? ""} onChange={(e) => setForm({ ...form, carrier: e.target.value })} />
                  <datalist id="om-couriers">{["Royal Mail", "Evri", "DPD", "Parcelforce", "Yodel", "DHL", "UPS", "FedEx", ...couriers.map((c) => c.name)].map((c) => <option key={c} value={c} />)}</datalist>
                </label>
                {ids.length === 1 ? (
                  <label>
                    Tracking number <span className="hint">(sent to the marketplace on the next sync)</span>
                    <input value={form.tracking ?? ""} onChange={(e) => setForm({ ...form, tracking: e.target.value })} />
                  </label>
                ) : (
                  <p className="hint">To send tracking numbers for several orders, use “Import tracking” on the Despatch page.</p>
                )}
              </>
            )}
            <div className="row">
              <button>Apply</button>
              <button type="button" className="secondary" onClick={() => setAsk(null)}>Close</button>
            </div>
          </form>
        </>
      )}
    </div>
  );
}

/** Shows the result of the last order action. Mount once per page. */
export function OrderToast() {
  const [result, setResult] = useState<ActionResult | null>(null);
  useEffect(() => {
    const on = (e: Event) => setResult((e as CustomEvent<ActionResult>).detail);
    window.addEventListener("order-toast", on);
    return () => window.removeEventListener("order-toast", on);
  }, []);
  useEffect(() => {
    if (!result) return;
    const t = setTimeout(() => setResult(null), result.open ? 20000 : 8000);
    return () => clearTimeout(t);
  }, [result]);
  if (!result) return null;
  return (
    <div className={`om-toast ${result.ok ? "" : "bad"}`} role="status">
      <span>{result.msg}</span>
      {result.open && <a href={result.open} target="_blank" rel="noreferrer">Open</a>}
      {result.undo && <button type="button" className="om-undo" onClick={() => { setResult(null); window.dispatchEvent(new Event("order-undo")); }}>Undo</button>}
      <button type="button" className="om-x" onClick={() => setResult(null)} aria-label="Close">✕</button>
    </div>
  );
}
