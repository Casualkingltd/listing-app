import Link from "next/link";
import { ukText } from "@/lib/cutoff";
import { getPO, type listPOs } from "@/lib/purchasing";
import { deletePOAction, mergePOsAction, putBackPOAction, receiveAllAction } from "@/app/workflow-actions";
import { ConfirmButton } from "@/components/ConfirmButton";
import { MoreMenu } from "@/components/MoreMenu";
import { SendButtons } from "./SendButtons";

type Row = ReturnType<typeof listPOs>[number];

const Name = ({ p }: { p: Row }) => (
  <>
    <Link href={`/purchasing/${p.id}`}><strong>{p.supplier_name}</strong></Link>
    <div className="hint">{p.po_number}</div>
  </>
);
/** Marked as sent by mistake. Goes inside a form that has the order's id. */
export const PutBack = ({ po }: { po: { po_number: string; supplier_name: string; email_status: string } }) => (
  <ConfirmButton className="linkish" formAction={putBackPOAction} message={`Put ${po.po_number} back to not sent?${po.email_status === "sent" ? ` It was emailed to ${po.supplier_name}, so only do this if they know not to supply it.` : ""}\n\nIt goes back under To send with everything waiting for ${po.supplier_name} on it. Nothing is sent.`}>Not sent yet</ConfirmButton>
);
const Delete = () => <button className="linkish danger-text" formAction={deletePOAction}>Delete</button>;

/** Made, but the supplier does not have it yet. */
export function ToSend({ rows }: { rows: Row[] }) {
  if (!rows.length) return <p className="card muted">Nothing waiting to be sent.</p>;
  return (
    <table className="po-list">
      <thead><tr><th>Supplier</th><th>Made</th><th>Units</th><th></th></tr></thead>
      <tbody>
        {rows.map((p, i) => (
          <tr key={p.id}>
            <td>
              <Name p={p} />
              {p.email_status === "failed" && <div className="error">Email failed: {p.email_error}</div>}
              {!p.paid_at && rows.findIndex((x) => x.supplier_id === p.supplier_id && !x.paid_at) !== i && (
                <form action={mergePOsAction}><input type="hidden" name="supplier_id" value={p.supplier_id} /><button className="linklike">Merge with their other one</button></form>
              )}
              {p.send_via === "webstore" && <div className="hint">{p.paid_at ? `Paid ${ukText(p.paid_at)}. Tell the supplier.` : "Order and pay on their website, then press Mark as paid."}</div>}
            </td>
            <td>{ukText(p.created_at)}</td>
            <td>{p.units}<span className="po-phone"> units</span></td>
            <td>
              <form className="row po-acts">
                <input type="hidden" name="id" value={p.id} />
                <input type="hidden" name="back" value="/purchasing?tab=send" />
                <SendButtons po={getPO(p.id)!} from="list" more={<><Link className="linkish" href={`/purchasing/${p.id}?edit=1`}>Change items</Link><Delete /></>} />
              </form>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The supplier has it. Waiting for the goods. */
export function Ordered({ rows }: { rows: Row[] }) {
  if (!rows.length) return <p className="card muted">No goods on the way.</p>;
  return (
    <table className="po-list">
      <thead><tr><th>Supplier</th><th>Ordered</th><th>Units</th><th>Collect or delivery</th><th></th></tr></thead>
      <tbody>
        {rows.map((p) => {
          const got = getPO(p.id)!.lines.reduce((n, l) => n + l.received_qty, 0);
          return (
            <tr key={p.id}>
              <td><Name p={p} /></td>
              <td>{ukText(p.done_at!)}</td>
              <td>{p.units}<span className="po-phone"> units</span>{got > 0 && <div className="hint">{got} received</div>}</td>
              <td>{p.fulfilment === "delivery" ? "Delivery" : "Collect"}</td>
              <td>
                <form action={receiveAllAction} className="row po-acts">
                  <input type="hidden" name="id" value={p.id} />
                  <ConfirmButton className="" message={`Is everything on ${p.po_number} in? The items are added to your stock and the order is finished.`}>Goods received</ConfirmButton>
                  <MoreMenu>
                    <Link className="linkish" href={`/purchasing/${p.id}`}>Only part of it came</Link>
                    <Link className="linkish" href={`/purchasing/${p.id}?edit=1`}>Change items</Link>
                    <PutBack po={p} />
                    <Delete />
                  </MoreMenu>
                </form>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function Finished({ rows }: { rows: Row[] }) {
  if (!rows.length) return <p className="card muted">None yet.</p>;
  return (
    <table className="po-list">
      <thead><tr><th>Supplier</th><th>Made</th><th>Units</th><th>Finished</th><th></th></tr></thead>
      <tbody>
        {rows.map((p) => (
          <tr key={p.id}>
            <td><Name p={p} /></td>
            <td>{ukText(p.created_at)}</td>
            <td>{p.units}<span className="po-phone"> units</span></td>
            <td>{p.status === "cancelled" ? <span className="badge">cancelled</span> : p.received_at ? ukText(p.received_at) : p.status}</td>
            <td>
              <form className="row po-acts">
                <input type="hidden" name="id" value={p.id} />
                <MoreMenu><Delete /></MoreMenu>
              </form>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
