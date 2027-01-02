"use client";
import { startTransition, useActionState, useMemo, useState } from "react";
import { createManualPOAction } from "@/app/workflow-actions";
import { suggestCode } from "@/app/suppliers/NameAndCode";

type Item = { sku: string; title: string; supplier: number | null };
type Row = { key: number; item: string };

export function NewPO({ suppliers, items }: { suppliers: { id: number; name: string; code: string }[]; items: Item[] }) {
  const [problem, save, busy] = useActionState(createManualPOAction, null);
  const [supplier, setSupplier] = useState(suppliers.length ? "" : "new");
  const [name, setName] = useState("");
  const [rows, setRows] = useState<Row[]>([{ key: 0, item: "" }]);
  const bySku = useMemo(() => new Map(items.map((x) => [x.sku.toLowerCase(), x])), [items]);
  const own = Number(supplier);
  const list = useMemo(() => (own ? [...items.filter((x) => x.supplier === own), ...items.filter((x) => x.supplier !== own)] : items), [items, own]);
  const change = (key: number, item: string) => setRows((r) => r.map((x) => (x.key === key ? { ...x, item } : x)));
  return (
    // Sent from onSubmit, not action: React empties a form after its action, and a problem must leave what was typed.
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        startTransition(() => save(f));
      }}
    >
      <section className="card stack">
        <label style={{ maxWidth: 420 }}>
          Supplier
          <select name="supplier" value={supplier} onChange={(e) => setSupplier(e.target.value)} required>
            <option value="" disabled>Choose a supplier</option>
            <option value="new">＋ New supplier</option>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        {supplier === "new" && (
          <>
            <div className="grid2">
              <label>Supplier name<input name="name" value={name} onChange={(e) => setName(e.target.value)} required /></label>
              <label>Email<input name="email" type="email" /></label>
              <label>WhatsApp number<input name="whatsapp" type="tel" /></label>
              <label>Collect or delivery<select name="fulfilment"><option value="collection">I will collect</option><option value="delivery">Supplier delivers</option></select></label>
            </div>
            <input type="hidden" name="short_code" value={suggestCode(name, suppliers.map((s) => s.code))} />
            <span className="hint">The supplier is saved to your Suppliers page too, where you can add the rest of its details.</span>
          </>
        )}
      </section>
      <section className="card stack">
        <h2 style={{ margin: 0 }}>Items</h2>
        <datalist id="po-items">{list.map((x) => <option key={x.sku} value={x.sku}>{x.title}</option>)}</datalist>
        {rows.map((r, i) => {
          const found = bySku.get(r.item.trim().toLowerCase());
          return (
            <div className="row po-add" key={r.key}>
              <label className="grow">
                Item
                <input name="item" list="po-items" autoComplete="off" value={r.item} onChange={(e) => change(r.key, e.target.value)} placeholder="SKU, or a description" required={i === 0} />
                {r.item.trim() && <span className="hint">{found ? found.title || "In your Products" : "Not in your Products. It goes on the order as you typed it, and your stock does not change."}</span>}
              </label>
              <label>Supplier code<input name="code" autoComplete="off" placeholder="If you have it" /></label>
              <label>Quantity<input name="qty" type="number" min={1} defaultValue={1} required style={{ width: 90 }} /></label>
              <button type="button" className="secondary" aria-label={`Remove item ${i + 1}`} disabled={rows.length === 1} onClick={() => setRows((all) => all.filter((x) => x.key !== r.key))}>✕</button>
            </div>
          );
        })}
        <div><button type="button" className="secondary" onClick={() => setRows((all) => [...all, { key: Math.max(...all.map((x) => x.key)) + 1, item: "" }])}>＋ Add another item</button></div>
      </section>
      {problem && <p className="warn" role="alert" style={{ margin: 0 }}>{problem}</p>}
      <div className="row">
        <button disabled={busy}>{busy ? "Making..." : "Create purchase order"}</button>
        <span className="hint">Nothing is sent yet. You can check it and send it on the next page.</span>
      </div>
    </form>
  );
}
