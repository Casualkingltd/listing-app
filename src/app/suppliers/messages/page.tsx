import { listTemplates, PLACEHOLDERS } from "@/lib/purchasing";
import { deleteTemplateAction, saveTemplateAction } from "@/app/workflow-actions";
import { SubmitButton } from "@/components/SubmitButton";

export const dynamic = "force-dynamic";

export default async function MessagesPage({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const { msg } = await searchParams;
  const templates = listTemplates();
  const Form = ({ t }: { t?: (typeof templates)[number] }) => (
    <form action={saveTemplateAction} className="card stack">
      {t && <input type="hidden" name="id" value={t.id} />}
      <div className="grid2">
        <label>Name<input name="name" defaultValue={t?.name} required /></label>
        <label>Email subject<input name="subject" defaultValue={t?.subject} required /></label>
      </div>
      <label>Message<textarea name="body" rows={8} defaultValue={t?.body} required /></label>
      <div className="row">
        <SubmitButton pending="Saving...">{t ? "Save" : "Add message"}</SubmitButton>
        {t && <button className="secondary" formAction={deleteTemplateAction}>Delete</button>}
      </div>
    </form>
  );
  return (
    <>
      <h1>Supplier messages</h1>
      {msg && <p className="muted">{msg}</p>}
      <p className="muted">
        These are the messages sent with purchase orders. The list of items is added below the message automatically. Pick a default message for each supplier on the
        Suppliers page, or choose another when you send an order. You can use: {PLACEHOLDERS.join(", ")}
      </p>
      {templates.map((t) => <Form key={t.id} t={t} />)}
      <h2>Add a message</h2>
      <Form />
    </>
  );
}
