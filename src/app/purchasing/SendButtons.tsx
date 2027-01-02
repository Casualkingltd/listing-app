import { BasketButtons } from "./BasketButtons";
import Link from "next/link";
import { sendsByEmail, waLink, waNumber, whatsappText, type FullPO } from "@/lib/purchasing";
import { emailPOAction, markPOAsAction, sendBothPOAction } from "@/app/workflow-actions";
import { CopyButton, OpenAndMark } from "@/components/OpenAndMark";
import { MoreMenu } from "@/components/MoreMenu";
import { SubmitButton } from "@/components/SubmitButton";

/** A button's own name and value do not reach a server action, so what it marks is bound to the action. */
const as = (what: "whatsapp" | "paid" | "unpaid" | "done") => markPOAsAction.bind(null, what);

/** The one button that sends this order the way its supplier takes orders, a look at the message first, and every other way under More.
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

  const main = web && !po.paid_at ? "web" : web ? "whatsapp" : po.send_via === "both" && number && email ? "both" : sendsByEmail(po.send_via) && email ? "email" : po.send_via !== "email" || number ? "whatsapp" : "none";
  const item = "linkish";
  return (
    <>
      {main === "web" && (
        <>
          <BasketButtons po={po} />
          <button formAction={as("paid")} className="secondary">Mark as paid</button>
        </>
      )}
      {main === "both" && both("whatsapp")}
      {main === "whatsapp" && whatsapp("whatsapp")}
      {main === "email" && mail("")}
      {main === "none" && <Link className="button" href={`/suppliers/${po.supplier_id}`}>Add their email or WhatsApp</Link>}
      {main !== "web" && <Link className="button secondary" data-send href={`/purchasing/${po.id}/preview${from ? `?from=${from}` : ""}`}>Preview</Link>}
      <MoreMenu>
        {main !== "whatsapp" && number && whatsapp(item)}
        {main !== "email" && email && mail(item)}
        {main !== "both" && number && email && both(item)}
        {web && <CopyButton className={item} text={list}>Copy the item list</CopyButton>}
        {web && po.paid_at && <button className={item} formAction={as("unpaid")}>Not paid yet</button>}
        <button className={item} formAction={as("done")}>Already ordered, don&apos;t send</button>
        {more}
      </MoreMenu>
    </>
  );
}
