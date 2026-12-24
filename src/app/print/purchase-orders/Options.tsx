"use client";
import { useRef, useTransition } from "react";
import { useRouter } from "next/navigation";
import { PO_WHICH, type PoWhich } from "./which";

type Supplier = { id: number; name: string; orders: number; units: number };

/** Which suppliers and purchase orders to print. Every change shows in the list below straight away. */
export function Options({ suppliers, chosen, which, extra, photos, newpage }: { suppliers: Supplier[]; chosen: number[]; which: PoWhich; extra: boolean; photos: boolean; newpage: boolean }) {
  const form = useRef<HTMLFormElement>(null);
  const router = useRouter();
  const [pending, start] = useTransition();
  const apply = () => {
    const q = new URLSearchParams([...new FormData(form.current!)].map(([k, v]) => [k, String(v)]));
    start(() => router.replace(`/print/purchase-orders?${q}`, { scroll: false }));
  };
  const tickAll = (on: boolean) => {
    form.current!.querySelectorAll<HTMLInputElement>('input[name="s"]').forEach((x) => (x.checked = on));
    apply();
  };
  return (
    <form ref={form} className="card no-print po-pick" onChange={apply} onSubmit={(e) => e.preventDefault()}>
      <input type="hidden" name="set" value="1" />
      <div className="spread">
        <div className="row">
          <strong>Suppliers to print</strong>
          <button type="button" className="secondary" onClick={() => tickAll(true)}>Tick all</button>
          <button type="button" className="secondary" onClick={() => tickAll(false)}>Untick all</button>
        </div>
        <button type="button" disabled={pending || !chosen.length} onClick={() => window.print()}>{pending ? "Updating..." : "Print"}</button>
      </div>
      <div className="po-pick-list">
        {suppliers.map((s) => (
          <label key={s.id} className={s.units ? "" : "muted"}>
            <input type="checkbox" name="s" value={s.id} defaultChecked={chosen.includes(s.id)} />
            <span>{s.name} <span className="muted">{s.units ? `${s.orders ? `${s.orders} PO${s.orders === 1 ? "" : "s"}, ` : ""}${s.units} unit${s.units === 1 ? "" : "s"}` : "nothing to print"}</span></span>
          </label>
        ))}
      </div>
      <div className="po-pick-more">
        <label className="po-pick-which">Purchase orders
          <select name="which" defaultValue={which}>{Object.entries(PO_WHICH).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </label>
        <label><input type="checkbox" name="extra" value="1" defaultChecked={extra} /> Add items not on a purchase order yet</label>
        <label><input type="checkbox" name="photos" value="1" defaultChecked={photos} /> Photos</label>
        <label><input type="checkbox" name="newpage" value="1" defaultChecked={newpage} /> Each supplier on a new page</label>
      </div>
    </form>
  );
}
