"use client";

/** Shows one supplier's products as soon as it is chosen. Part of the search form, so both work together. */
export function SupplierFilter({ suppliers, value }: { suppliers: { id: number; name: string }[]; value: string }) {
  return (
    <select key={value} name="supplier" aria-label="Supplier" defaultValue={value} style={{ width: 200 }} onChange={(e) => e.currentTarget.form!.requestSubmit()}>
      <option value="">All suppliers</option>
      {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      <option value="none">No supplier</option>
    </select>
  );
}
