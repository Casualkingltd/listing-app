import { createPOAction } from "@/app/workflow-actions";
import { SubmitButton } from "@/components/SubmitButton";

/** On a purchase order not sent yet: units left off it, by changing a quantity or by its date and time. New orders are added without this. */
export function AddWaiting({ supplierId, units }: { supplierId: number; units: number }) {
  if (!units) return null;
  return (
    <form action={createPOAction} className="warn row" style={{ marginBottom: 14 }}>
      <input type="hidden" name="supplier_id" value={supplierId} />
      <span>{units} more unit{units === 1 ? " is" : "s are"} waiting for this supplier, but left off this order by what you changed or the time you chose.</span>
      <SubmitButton className="secondary" pending="Adding...">{units === 1 ? "Add it" : "Add them"}</SubmitButton>
    </form>
  );
}
