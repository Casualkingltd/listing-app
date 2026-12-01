"use client";
import { useFormStatus } from "react-dom";

export function SubmitButton({ children, pending, className, name, value }: { children: React.ReactNode; pending?: string; className?: string; name?: string; value?: string }) {
  const s = useFormStatus();
  return (
    <button type="submit" disabled={s.pending} className={className} name={name} value={value}>
      {s.pending ? pending || "Working..." : children}
    </button>
  );
}
