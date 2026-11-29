"use client";

/** A submit button that asks "are you sure?" first. */
export function ConfirmButton({ children, message, className = "secondary", title, formAction }: { children: React.ReactNode; message: string; className?: string; title?: string; formAction?: (f: FormData) => void | Promise<void> }) {
  return (
    <button
      type="submit"
      className={className}
      title={title}
      formAction={formAction}
      onClick={(e) => {
        if (!window.confirm(message)) e.preventDefault();
      }}
    >
      {children}
    </button>
  );
}
