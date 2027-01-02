"use client";
import { useRef, useTransition } from "react";
import { useRouter } from "next/navigation";
import { NEW_PAGE, PO_SHOW, PO_SHOW_COOKIE, PO_SORT, PO_WHICH, type PoShow, type PoSort, type PoWhich } from "./which";

type Supplier = { id: number; name: string; orders: number; units: number };

/** Which suppliers and purchase orders to print, and what to show. Every change shows in the list below straight away. */
export function Options({ run, suppliers, chosen, which, extra, show, sort, newpage }: { run: boolean; suppliers: Supplier[]; chosen: number[]; which: PoWhich; extra: boolean; show: PoShow[]; sort: PoSort; newpage: boolean }) {
  const form = useRef<HTMLFormElement>(null);
  const router = useRouter();
  const [pending, start] = useTransition();
  const apply = () => {
    const data = new FormData(form.current!);
    document.cookie = `${PO_SHOW_COOKIE}=${[...data.getAll("show"), ...data.getAll(NEW_PAGE), data.get("sort")].join(".")}; path=/; max-age=31536000; samesite=lax`;
    const q = new URLSearchParams([...data].map(([k, v]) => [k, String(v)]));
    start(() => router.replace(`/print/purchase-orders?${q}`, { scroll: false }));
  };
  const tickAll = (on: boolean) => {
    form.current!.querySelectorAll<HTMLInputElement>('input[name="s"]').forEach((x) => (x.checked = on));
    apply();
  };
  return (
    <form ref={form} className="card no-print po-pick" onChange={apply} onSubmit={(e) => e.preventDefault()}>
      <input type="hidden" name="set" value="1" />
      {run && <input type="hidden" name="list" value="run" />}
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
            <span>{s.name} <span className="muted">{s.units ? `${s.orders ? `${s.orders} PO${s.orders === 1 ? "" : "s"}, ` : ""}${s.units} unit${s.units === 1 ? "" : "s"}` : run ? "nothing to collect" : "nothing to print"}</span></span>
          </label>
        ))}
      </div>
      <div className="po-pick-more">
        <strong>Show</strong>
        {(Object.entries(PO_SHOW) as [PoShow, string][]).map(([k, v]) => (
          <label key={k}><input type="checkbox" name="show" value={k} defaultChecked={show.includes(k)} /> {v}</label>
        ))}
      </div>
      <div className="po-pick-more">
        <label className="po-pick-which">Purchase orders
          <select name="which" defaultValue={which}>{Object.entries(PO_WHICH).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </label>
        <label className="po-pick-which">Queue suppliers
          <select name="sort" defaultValue={sort}>{Object.entries(PO_SORT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </label>
        {!run && <label><input type="checkbox" name="extra" value="1" defaultChecked={extra} /> Add items not on a purchase order yet</label>}
        <label><input type="checkbox" name={NEW_PAGE} value={NEW_PAGE} defaultChecked={newpage} /> Each supplier on a new page</label>
      </div>
    </form>
  );
}
