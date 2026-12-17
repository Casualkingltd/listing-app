import { STUDIO_KINDS, type StudioKind } from "@/lib/studioKinds";

/** Tick boxes for the kinds of picture the Image studio makes. Sends them as "kinds". */
export function StudioKinds({ selected, name = "kinds" }: { selected: StudioKind[]; name?: string }) {
  return (
    <div className="studio-kinds">
      {STUDIO_KINDS.map((k) => (
        <label key={k.key} className="check" title={k.hint}>
          <input type="checkbox" name={name} value={k.key} defaultChecked={selected.includes(k.key)} />
          <span>
            <strong>{k.label}</strong>
            <span className="hint">{k.hint}</span>
          </span>
        </label>
      ))}
    </div>
  );
}
