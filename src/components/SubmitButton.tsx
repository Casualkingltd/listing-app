"use client";
import { useFormStatus } from "react-dom";

export function SubmitButton({ children, pending, className, name, value, formAction }: { children: React.ReactNode; pending?: string; className?: string; name?: string; value?: string; formAction?: (f: FormData) => void | Promise<void> }) {
  const s = useFormStatus();
  return (
    <button type="submit" disabled={s.pending} className={className} name={name} value={value} formAction={formAction}>
      {s.pending ? pending || "Working..." : children}
    </button>
  );
}
