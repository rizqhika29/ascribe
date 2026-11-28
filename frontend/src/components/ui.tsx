import { useEffect } from "react";
import type { ReactNode } from "react";

export function Spinner({ size = 16 }: { size?: number }) {
  return <span className="spinner" style={{ width: size, height: size }} aria-hidden="true" />;
}

export function Badge({ children, tone = "default" }: { children: ReactNode; tone?: "default" | "accent" | "muted" }) {
  return <span className={"badge badge-" + tone}>{children}</span>;
}

const STATUS_LABELS: Record<string, string> = {
  PENDING: "Pending review",
  CANCELLED: "Cancelled",
  APPROVED: "Approved — appealable",
  REJECTED: "Refused — appealable",
  APPEALED: "On appeal",
  APPEAL_LAPSED: "Appeal lapsed — refunded",
  FINAL_APPROVED: "Licensed",
  FINAL_REJECTED: "Refused",
};

const STATUS_TONES: Record<string, string> = {
  PENDING: "status-pending",
  CANCELLED: "status-muted",
  APPROVED: "status-approved",
  REJECTED: "status-rejected",
  APPEALED: "status-appealed",
  APPEAL_LAPSED: "status-muted",
  FINAL_APPROVED: "status-approved",
  FINAL_REJECTED: "status-rejected",
};

export function StatusChip({ status }: { status: string }) {
  return (
    <span className={"status " + (STATUS_TONES[status] ?? "status-muted")}>
      <span className="status-dot" />
      {STATUS_LABELS[status] ?? status}
    </span>
  );
}

export function Modal({
  open,
  onClose,
  children,
  wide = false,
  title,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  title?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    document.body.classList.add("modal-open");
    return () => {
      window.removeEventListener("keydown", handler);
      document.body.classList.remove("modal-open");
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className={"modal " + (wide ? "modal-wide" : "")} role="dialog" aria-modal="true" aria-label={title}>
        <button className="modal-close" onClick={onClose} aria-label="Close">
          ×
        </button>
        {children}
      </div>
    </div>
  );
}

export function Field({
  label,
  hint,
  children,
  counter,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  counter?: string;
}) {
  return (
    <label className="field">
      <span className="field-head">
        <span className="field-label">{label}</span>
        {counter ? <span className="field-counter">{counter}</span> : null}
      </span>
      {children}
      {hint ? <span className="field-hint">{hint}</span> : null}
    </label>
  );
}

export function EmptyState({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-mark">§</div>
      <h3>{title}</h3>
      <p>{body}</p>
      {action}
    </div>
  );
}

export function CopyButton({ value, label = "Copy" }: { value: string; label?: string }) {
  return (
    <button
      type="button"
      className="copy"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
        } catch {
          /* clipboard is unavailable outside secure contexts */
        }
      }}
      title={value}
    >
      {label}
    </button>
  );
}
