import { BasketButtons } from "./BasketButtons";
import Link from "next/link";
import { waLink, waNumber, whatsappText, type FullPO } from "@/lib/purchasing";
import { emailPOAction, markPOAsAction, sendBothPOAction } from "@/app/workflow-actions";
import { CopyButton, OpenAndMark } from "@/components/OpenAndMark";
import { MoreMenu } from "@/components/MoreMenu";
import { SubmitButton } from "@/components/SubmitButton";

/** A button's own name and value do not reach a server action, so what it marks is bound to the action. */
const as = (what: "whatsapp" | "paid" | "unpaid" | "done") => markPOAsAction.bind(null, what);

/** The button for sending this order: its preview, where it is sent from, or for a website order paying and then telling them.
 *  The rest is under More.
 *  Goes inside a form that has the order's id. `more` is added to the menu. `from` is where the preview goes back to. */
export function SendButtons({ po, more, from }: { po: FullPO; more?: React.ReactNode; from?: "list" }) {
  const number = waNumber(po.supplier_whatsapp || po.supplier_phone);
  const email = !!po.supplier_email?.trim();
  const web = po.send_via === "webstore";
  const text = whatsappText(po);
  const list = po.lines.map((l) => `${l.qty} x ${l.supplier_sku || l.sku} ${l.title ?? ""}`.trim()).join("\n");

  const whatsapp = (cls: string) => <OpenAndMark key="w" className={cls} formAction={as("whatsapp")} href={waLink(po.supplier_whatsapp || po.supplier_phone, text)}>{web && po.paid_at ? "Tell them on WhatsApp" : "Send on WhatsApp"}</OpenAndMark>;
  const mail = (cls: string) => <SubmitButton key="e" className={cls} pending="Sending..." formAction={emailPOAction}>Send by email</SubmitButton>;
  const both = (cls: string) => <OpenAndMark key="b" className={cls} formAction={sendBothPOAction} href={waLink(po.supplier_whatsapp || po.supplier_phone, text)}>Send by WhatsApp and email</OpenAndMark>;

  const main = web && !po.paid_at ? "web" : web ? (number ? "whatsapp" : email ? "email" : "none") : email || number ? "preview" : "none";
  const preview = `/purchasing/${po.id}/preview${from ? `?from=${from}` : ""}`;
  const item = "linkish";
  return (
    <>
      {main === "web" && (
        <>
          <BasketButtons po={po} />
          <button formAction={as("paid")} className="secondary">Mark as paid</button>
        </>
      )}
      {main === "preview" && <Link className="button" data-send href={preview}>Preview and send</Link>}
      {main === "whatsapp" && whatsapp("whatsapp")}
      {main === "email" && mail("")}
      {main === "none" && <Link className="button" href={`/suppliers/${po.supplier_id}`}>Add their email or WhatsApp</Link>}
      {(main === "whatsapp" || main === "email" || main === "none") && <Link className="button secondary" data-send href={preview}>Preview</Link>}
      <MoreMenu>
        {main === "web" && number && whatsapp(item)}
        {web && email && main !== "email" && mail(item)}
        {web && number && email && both(item)}
        {web && <CopyButton className={item} text={list}>Copy the item list</CopyButton>}
        {web && po.paid_at && <button className={item} formAction={as("unpaid")}>Not paid yet</button>}
        <button className={item} formAction={as("done")}>Already ordered, don&apos;t send</button>
        {more}
      </MoreMenu>
    </>
  );
}
