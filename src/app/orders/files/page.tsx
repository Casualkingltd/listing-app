import Link from "next/link";
import { CutoffPicker } from "@/components/CutoffPicker";
import { ConfirmButton } from "@/components/ConfirmButton";
import { SubmitButton } from "@/components/SubmitButton";
import { fileTrackingAction, removeOrderFileAction } from "@/app/order-file-actions";
import { cutText, readCut, ukText } from "@/lib/cutoff";
import { filterName, getOrderFile, listOrderFiles, waitingOrders } from "@/lib/orderFiles";
import { orderNo } from "@/lib/orderNo";
import { requireUser } from "@/lib/users";
import { AutoDownload } from "./AutoDownload";
import { PickOrders } from "./PickOrders";

export const dynamic = "force-dynamic";

const n = (x: number) => `${x} order${x === 1 ? "" : "s"}`;
/** Most orders on the page, and so in one file. */
const LIST = 1000;
function choices(rows: [number | null, string][], now: string, nowName: () => string): [string, string][] {
  const m = new Map(rows.map(([id, name]) => [String(id ?? "none"), name]));
  if (now && !m.has(now)) m.set(now, nowName() || "Chosen now");
  return [...m].sort((a, b) => a[1].localeCompare(b[1]));
}

export default async function OrderFilesPage({ searchParams }: { searchParams: Promise<{ cut?: string; msg?: string; made?: string; again?: string; sup?: string; acc?: string; sku?: string }> }) {
  await requireUser();
  const sp = await searchParams;
  const cut = readCut(sp.cut);
  const again = sp.again === "1";
  const f = { sup: sp.sup ?? "", acc: sp.acc ?? "", sku: (sp.sku ?? "").trim() };
  const any = !!(f.sup || f.acc || f.sku);
  const everything = waitingOrders(cut);
  const all = any ? waitingOrders(cut, f) : everything;
  const old = all.filter((o) => o.downloaded === "yes").length;
  const take = again ? all : waitingOrders(cut, f, true);
  // Choices: only suppliers and shops with an order waiting (and the one chosen now).
  const lines = everything.flatMap((o) => o.lines);
  const suppliers = choices(lines.map((l) => [l.supplier_id, l.supplier ?? "No supplier"]), f.sup, () => filterName({ sup: f.sup }));
  const shops = choices(everything.map((o) => [o.account_id, o.account ?? "Imported, no shop"]), f.acc, () => filterName({ acc: f.acc }));
  const files = listOrderFiles();
  const made = sp.made ? getOrderFile(Number(sp.made)) : undefined;
  const cutQ = cut.mode === "none" ? "" : `cut=${encodeURIComponent(cutText(cut))}`;
  const here = (patch: Record<string, string>) => {
    const u = new URLSearchParams(Object.entries({ ...f, cut: cut.mode === "none" ? "" : cutText(cut), again: again ? "1" : "", ...patch }).filter(([, v]) => v));
    return `/orders/files${u.size ? `?${u}` : ""}`;
  };
  return (
    <>
      <div className="spread">
        <h1>Orders files (CSV)</h1>
        <div className="row">
          <Link className="button secondary" href={`/purchasing${cutQ && `?${cutQ}`}#toorder`}>Purchase orders with this cut-off</Link>
          <Link className="button secondary" href="/orders">Orders</Link>
        </div>
      </div>
      <p className="muted">Download your orders as a CSV file, see which ones you have already downloaded, and add or download tracking for the orders in each file.</p>
      {sp.msg && <div className="warn row"><span>{sp.msg}</span>{made && <AutoDownload href={`/orders/files/${made.id}/csv`} />}</div>}

      <h2 id="new">New file</h2>
      <CutoffPicker cut={cut} back={`${here({})}#new`} />
      <div className="card stack">
        <form method="get" action="/orders/files#new" className="row of-filter">
          {cut.mode !== "none" && <input type="hidden" name="cut" value={cutText(cut)} />}
          {again && <input type="hidden" name="again" value="1" />}
          <label>Supplier<select name="sup" defaultValue={f.sup}><option value="">All suppliers</option>{suppliers.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label>Shop<select name="acc" defaultValue={f.acc}><option value="">All shops</option>{shops.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label>SKU<input name="sku" defaultValue={f.sku} placeholder="All or part of a SKU" /></label>
          <button className="secondary">Show</button>
          {any && <Link href={`${here({ sup: "", acc: "", sku: "" })}#new`}>Show all</Link>}
        </form>
        {(f.sup || f.sku) && <p className="hint" style={{ margin: 0 }}>Only the matching items go in the file. If an order also has other items, those stay marked as not downloaded.</p>}
        {old > 0 && (
          <p className="hint" style={{ margin: 0 }}>
            {again
              ? <>Orders already downloaded are shown too. <Link href={`${here({ again: "" })}#new`}>Leave out what is already downloaded</Link></>
              : <>{n(old)} already downloaded {old === 1 ? "is" : "are"} left out. <Link href={`${here({ again: "1" })}#new`}>Show {old === 1 ? "it" : "them"} too</Link></>}
          </p>
        )}
        {take.length === 0 ? <p className="muted">Nothing new to download{any ? " for this choice" : ""}.</p> : (
          <PickOrders
            key={[cutText(cut), f.sup, f.acc, f.sku, sp.again, files[0]?.id].join("|")}
            hidden={{ cut: cutText(cut), ...f, again: again ? "1" : "" }}
            more={Math.max(0, take.length - LIST)}
            rows={take.slice(0, LIST).map((o) => ({
              id: o.id, no: orderNo(o.id), ref: o.order_ref, shop: o.account ?? "Imported", sold: ukText(o.order_date), downloaded: o.downloaded,
              lines: o.lines.map((l) => ({ id: l.item_id, sku: l.sku ?? "-", title: l.title ?? "", qty: l.qty, supplier: l.supplier ?? "-" })),
            }))}
          />
        )}
      </div>

      <h2 id="files">Downloaded and imported files</h2>
      <p className="hint">Upload tracking marks those orders as dispatched, and connected shops get the tracking number within about 5 minutes. Only the orders in that file are changed.</p>
      {files.length === 0 ? <p className="muted">None yet. Files downloaded before this page existed are not listed.</p> : (
        <div className="table-scroll">
          <table>
            <thead><tr><th>File</th><th>Made (UK time)</th><th>Orders up to</th><th>Orders</th><th>Tracking</th><th></th></tr></thead>
            <tbody>
              {files.map((f) => {
                const c = readCut(f.cut);
                return (
                  <tr key={f.id}>
                    <td><b>File {f.id}</b> <span className={`badge${f.kind === "export" ? " listed" : ""}`}>{f.kind === "export" ? "downloaded" : "imported"}</span>{f.name && <div className="muted">{f.name}</div>}</td>
                    <td>{ukText(f.created_at)}{f.username && <div className="muted">{f.username}</div>}</td>
                    <td>{c.mode === "none" ? "No cut-off" : ukText(c.at)}</td>
                    <td><Link href={`/orders?status=all&period=all&file=${f.id}`}>{n(f.orders)}</Link>{f.open > 0 && <div className="muted">{f.open} to dispatch</div>}</td>
                    <td>{f.tracked} of {f.orders}</td>
                    <td>
                      <div className="row">
                        <a className="button secondary" href={`/orders/files/${f.id}/csv`}>{f.kind === "export" ? "Download again" : "Download orders"}</a>
                        {f.tracked > 0 && <a className="button secondary" href={`/orders/files/${f.id}/tracking`}>Download tracking ({f.tracked})</a>}
                        <details>
                          <summary className="linklike">Upload tracking</summary>
                          <form action={fileTrackingAction} className="row" style={{ marginTop: 6 }}>
                            <input type="hidden" name="id" value={f.id} />
                            <input type="file" name="file" accept=".csv,.txt,text/csv" aria-label={`Tracking file for orders file ${f.id}`} required />
                            <SubmitButton pending="Reading...">Upload</SubmitButton>
                          </form>
                        </details>
                        {f.kind === "export" && (
                          <form action={removeOrderFileAction}>
                            <input type="hidden" name="id" value={f.id} />
                            <ConfirmButton className="linklike" message={`Remove file ${f.id} from this list? Its orders will count as not downloaded. The orders themselves stay as they are.`}>Remove</ConfirmButton>
                          </form>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
