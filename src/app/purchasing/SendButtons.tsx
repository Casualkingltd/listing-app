import { BasketButtons } from "./BasketButtons";
import Link from "next/link";
import { poSeen, type FullPO } from "@/lib/purchasing";
import { markPOAsAction } from "@/app/workflow-actions";
import { CopyButton } from "@/components/OpenAndMark";
import { MoreMenu } from "@/components/MoreMenu";

/** A button's own name and value do not reach a server action, so what it marks is bound to the action. */
const as = (what: "paid" | "unpaid" | "done") => markPOAsAction.bind(null, what);

/** The button for an order not sent yet: it opens the order, where it is checked and sent. For a website order, ordering and paying first.
 *  The rest is under More.
 *  Goes inside a form that has the order's id. `more` is added to the menu. */
export function SendButtons({ po, more }: { po: FullPO; more?: React.ReactNode }) {
  const web = po.send_via === "webstore";
  const list = po.lines.map((l) => `${l.qty} x ${l.supplier_sku || l.sku} ${l.title ?? ""}`.trim()).join("\n");

  const item = "linkish";
  return (
    <>
      <input type="hidden" name="seen" value={poSeen(po)} />
      {web && !po.paid_at ? (
        <>
          <BasketButtons po={po} />
          <button formAction={as("paid")} className="secondary">Mark as paid</button>
        </>
      ) : <Link className="button" href={`/purchasing/${po.id}`}>Check and send</Link>}
      <MoreMenu>
        {web && <CopyButton className={item} text={list}>Copy the item list</CopyButton>}
        {web && po.paid_at && <button className={item} formAction={as("unpaid")}>Not paid yet</button>}
        <button className={item} formAction={as("done")}>Already ordered, don&apos;t send</button>
        {more}
      </MoreMenu>
    </>
  );
}
