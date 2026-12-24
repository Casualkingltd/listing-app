"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { deleteProductsAction } from "@/app/product-actions";
import type { DeleteResult, LiveListing } from "@/lib/productDelete";

export type ProductRowView = {
  id: number;
  sku: string;
  title: string | null;
  image: string | null;
  supplier: string | null;
  price: number | null;
  stock: number;
  row: string | null;
  status: string;
};

const CHANNEL: Record<string, string> = { ebay: "eBay", amazon: "Amazon", tiktok: "TikTok Shop", temu: "Temu", onbuy: "OnBuy", etsy: "Etsy" };

export function ProductsTable({ products, live, filter }: { products: ProductRowView[]; live: LiveListing[]; filter: { q: string; supplier: string } }) {
  const router = useRouter();
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [open, setOpen] = useState<number[] | null>(null); // products in the delete dialog
  const [accounts, setAccounts] = useState<Set<number>>(new Set());
  const [fromApp, setFromApp] = useState(true);
  const [results, setResults] = useState<DeleteResult[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();

  const liveBy = useMemo(() => {
    const m = new Map<number, LiveListing[]>();
    for (const l of live) m.set(l.productId, [...(m.get(l.productId) ?? []), l]);
    return m;
  }, [live]);

  const allPicked = products.length > 0 && products.every((p) => picked.has(p.id));
  const toggle = (id: number) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  // What the printed list holds: the ticked products, or all of them when none is ticked. The address
  // names whichever is shorter, the ticked or the unticked ones, so it stays short with hundreds of products.
  const ticked = products.filter((p) => picked.has(p.id));
  const printing = new URLSearchParams(Object.entries(filter).filter(([, v]) => v));
  if (ticked.length && !allPicked) {
    const few = ticked.length <= products.length / 2;
    printing.set(few ? "ids" : "not", (few ? ticked : products.filter((p) => !picked.has(p.id))).map((p) => p.id).join(","));
  }

  // The accounts the products in the dialog are live on, with how many of them each.
  const dialogAccounts = useMemo(() => {
    if (!open) return [];
    const m = new Map<number, { accountId: number; name: string; channel: string; count: number }>();
    for (const id of open) for (const l of liveBy.get(id) ?? []) {
      const e = m.get(l.accountId) ?? { accountId: l.accountId, name: l.accountName, channel: l.channel, count: 0 };
      e.count++;
      m.set(l.accountId, e);
    }
    return [...m.values()].sort((a, b) => a.channel.localeCompare(b.channel) || a.name.localeCompare(b.name));
  }, [open, liveBy]);

  const openDialog = (ids: number[]) => {
    setOpen(ids);
    setResults(null);
    setError(null);
    setFromApp(true);
    const accs = new Set<number>();
    for (const id of ids) for (const l of liveBy.get(id) ?? []) accs.add(l.accountId);
    setAccounts(accs);
  };
  const close = () => {
    if (busy) return;
    if (results) {
      setPicked(new Set());
      router.refresh();
    }
    setOpen(null);
  };

  const run = () => {
    if (!open) return;
    setError(null);
    start(async () => {
      try {
        setResults(await deleteProductsAction(open, [...accounts], fromApp));
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    });
  };

  const skuOf = (id: number) => products.find((p) => p.id === id)?.sku ?? `#${id}`;
  const nothing = !fromApp && accounts.size === 0;
  const notTicked = dialogAccounts.filter((a) => !accounts.has(a.accountId));

  return (
    <>
      <div className="row" style={{ margin: "8px 0", gap: 10 }}>
        <strong>{picked.size > 0 ? `${picked.size} selected` : `${products.length} product${products.length === 1 ? "" : "s"}`}</strong>
        <a className="button secondary" href={`/print/products?${printing}`} target="_blank" rel="noreferrer" title="A list with pictures to take to the supplier. Choose the columns next.">
          {picked.size > 0 ? "Print selected" : "Print this list"}
        </a>
        {picked.size > 0 && (
          <>
            <button className="danger-outline" type="button" onClick={() => openDialog([...picked])}>Delete selected…</button>
            <button className="secondary" type="button" onClick={() => setPicked(new Set())}>Clear</button>
          </>
        )}
      </div>
      <table>
        <thead>
          <tr>
            <th style={{ width: 28 }}>
              <input type="checkbox" className="pd-pick" aria-label="Select all" checked={allPicked} onChange={() => setPicked(allPicked ? new Set() : new Set(products.map((p) => p.id)))} />
            </th>
            <th></th><th>SKU</th><th>Title</th><th>Supplier</th><th>Price</th><th>Stock</th><th>Row</th><th>Status</th><th>Live on</th><th></th>
          </tr>
        </thead>
        <tbody>
          {products.map((p) => {
            const ls = liveBy.get(p.id) ?? [];
            return (
              <tr key={p.id} style={picked.has(p.id) ? { background: "#eff6ff" } : undefined}>
                <td><input type="checkbox" className="pd-pick" aria-label={`Select ${p.sku}`} checked={picked.has(p.id)} onChange={() => toggle(p.id)} /></td>
                <td>{p.image ? <img className="thumb" src={`/files/${p.image}`} alt="" /> : <div className="thumb" />}</td>
                <td><Link href={`/products/${p.id}`}>{p.sku}</Link></td>
                <td>{p.title || <span className="muted">Untitled</span>}</td>
                <td>{p.supplier || <span className="muted">None</span>}</td>
                <td>{p.price != null ? `£${p.price.toFixed(2)}` : ""}</td>
                <td>{p.stock}</td>
                <td>{p.row}</td>
                <td><span className={`badge ${p.status}`}>{p.status}</span></td>
                <td style={{ fontSize: 12 }}>{ls.length ? ls.map((l) => <div key={l.accountId}>{CHANNEL[l.channel] ?? l.channel}: {l.accountName}</div>) : <span className="muted">None</span>}</td>
                <td>
                  <button className="danger-outline" type="button" title="Delete: choose which channels next" style={{ padding: "4px 10px", fontSize: 13 }} onClick={() => openDialog([p.id])}>Delete</button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {open && (
        <>
          <div onClick={close} style={{ position: "fixed", inset: 0, background: "rgba(16,24,40,.35)", zIndex: 45 }} />
          <div className="om-dialog card stack" role="dialog" aria-modal="true" style={{ width: 520, top: "10vh", maxHeight: "80vh", overflow: "auto" }}>
            {!results ? (
              <>
                <h3 style={{ margin: 0 }}>Delete {open.length === 1 ? skuOf(open[0]) : `${open.length} products`}?</h3>
                {open.length > 1 && <p className="muted" style={{ margin: 0, fontSize: 13 }}>{open.map(skuOf).join(", ")}</p>}
                {dialogAccounts.length ? (
                  <div className="stack" style={{ gap: 6 }}>
                    <strong>Which channels should the listing be removed from?</strong>
                    <label className="pd-check" style={{ borderBottom: "1px solid var(--line)", paddingBottom: 6 }}>
                      <input
                        type="checkbox"
                        checked={accounts.size === dialogAccounts.length}
                        onChange={() => setAccounts(accounts.size === dialogAccounts.length ? new Set() : new Set(dialogAccounts.map((a) => a.accountId)))}
                      />
                      <span>All channels</span>
                    </label>
                    {dialogAccounts.map((a) => (
                      <label key={a.accountId} className="pd-check" style={{ paddingLeft: 22 }}>
                        <input
                          type="checkbox"
                          checked={accounts.has(a.accountId)}
                          onChange={() =>
                            setAccounts((s) => {
                              const n = new Set(s);
                              if (n.has(a.accountId)) n.delete(a.accountId);
                              else n.add(a.accountId);
                              return n;
                            })
                          }
                        />
                        <span>{CHANNEL[a.channel] ?? a.channel}: {a.name}{open.length > 1 ? <span className="muted"> ({a.count} of {open.length})</span> : null}</span>
                      </label>
                    ))}
                    <p className="muted" style={{ margin: 0, fontSize: 13 }}>eBay listings are ended and their items deleted; Amazon, TikTok Shop, Temu, OnBuy and Etsy listings are deleted. This cannot be undone on the marketplace.</p>
                  </div>
                ) : (
                  <p style={{ margin: 0 }}>Not live on any connected account, so only ListFlow is affected.</p>
                )}
                <label className="pd-check">
                  <input type="checkbox" checked={fromApp} onChange={() => setFromApp(!fromApp)} />
                  <span>Also delete the product from ListFlow (untick to only remove it from the channels ticked above)</span>
                </label>
                {fromApp && notTicked.length > 0 && (
                  <p className="danger-text" style={{ margin: 0, fontSize: 13 }}>
                    Unticked accounts ({notTicked.map((a) => `${CHANNEL[a.channel] ?? a.channel}: ${a.name}`).join(", ")}) stay live, but ListFlow will stop updating their stock.
                  </p>
                )}
                {error && <p className="danger-text" style={{ margin: 0 }}>{error}</p>}
                <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}>
                  <button className="secondary" type="button" onClick={close} disabled={busy}>Cancel</button>
                  <button className="danger" type="button" onClick={run} disabled={busy || nothing}>
                    {busy ? "Deleting…" : fromApp ? (accounts.size ? "Delete everywhere ticked" : "Delete from ListFlow") : "Remove from ticked accounts"}
                  </button>
                </div>
              </>
            ) : (
              <>
                <h3 style={{ margin: 0 }}>Results</h3>
                {results.map((r) => (
                  <div key={r.productId} className="stack" style={{ gap: 4, borderTop: "1px solid var(--line)", paddingTop: 8 }}>
                    <strong>{r.sku}{r.deleted ? <span className="badge" style={{ marginLeft: 8 }}>deleted from ListFlow</span> : null}</strong>
                    {r.channels.map((c) => (
                      <div key={c.accountId} style={{ fontSize: 13 }} className={c.ok ? "" : "danger-text"}>
                        {c.ok ? "✓" : "✗"} {CHANNEL[c.channel] ?? c.channel}: {c.accountName}: {c.message}
                      </div>
                    ))}
                    {r.note && <div className="muted" style={{ fontSize: 13 }}>{r.note}</div>}
                  </div>
                ))}
                <div className="row" style={{ justifyContent: "flex-end" }}>
                  <button type="button" onClick={close}>Close</button>
                </div>
              </>
            )}
          </div>
        </>
      )}
    </>
  );
}
