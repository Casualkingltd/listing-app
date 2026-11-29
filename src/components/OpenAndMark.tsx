"use client";

/** Opens a link (WhatsApp, a supplier website) in a new tab and submits the surrounding form to record it. */
export function OpenAndMark({ href, children, className = "", copy }: { href: string; children: React.ReactNode; className?: string; copy?: string }) {
  return (
    <button
      type="submit"
      className={className}
      onClick={() => {
        if (copy) navigator.clipboard?.writeText(copy).catch(() => {});
        window.open(href, "_blank", "noopener");
      }}
    >
      {children}
    </button>
  );
}

export function CopyButton({ text, children, className = "secondary" }: { text: string; children: React.ReactNode; className?: string }) {
  return (
    <button
      type="button"
      className={className}
      onClick={(e) => {
        const b = e.currentTarget;
        navigator.clipboard?.writeText(text).then(() => {
          const t = b.textContent;
          b.textContent = "Copied";
          setTimeout(() => (b.textContent = t), 1500);
        });
      }}
    >
      {children}
    </button>
  );
}
