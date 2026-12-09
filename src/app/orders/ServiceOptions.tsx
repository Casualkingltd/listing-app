/** A shipping service as offered on orders: grouped by courier (from each courier's page). */
export type ServiceOpt = { id: number; name: string; group?: string; code?: string | null; fav?: boolean };

/** <option>s for a shipping service picker, one group per courier, favourites first. */
export function ServiceOptions({ services }: { services: ServiceOpt[] }) {
  const groups = [...new Set(services.map((s) => s.group || "Other services"))];
  return (
    <>
      {groups.map((g) => (
        <optgroup key={g} label={g}>
          {services
            .filter((s) => (s.group || "Other services") === g)
            .map((s) => (
              <option key={s.id} value={s.id}>
                {s.fav ? "★ " : ""}{s.name}{s.code ? ` (${s.code})` : ""}
              </option>
            ))}
        </optgroup>
      ))}
    </>
  );
}
