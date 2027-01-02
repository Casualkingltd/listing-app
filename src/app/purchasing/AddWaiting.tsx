import { createPOAction } from "@/app/workflow-actions";
import { SubmitButton } from "@/components/SubmitButton";

/** On a purchase order not sent yet: orders came in since, and can be put on it before it goes. */
export function AddWaiting({ supplierId, units }: { supplierId: number; units: number }) {
  if (!units) return null;
  return (
    <form action={createPOAction} className="warn row" style={{ marginBottom: 14 }}>
      <input type="hidden" name="supplier_id" value={supplierId} />
      <span>{units} more unit{units === 1 ? " is" : "s are"} waiting for this supplier, not on this order yet.</span>
      <SubmitButton className="secondary" pending="Adding...">{units === 1 ? "Add it" : "Add them"}</SubmitButton>
    </form>
  );
}
