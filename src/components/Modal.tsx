"use client";

import {
  CheckCircleIcon,
  ExclamationTriangleIcon,
  InformationCircleIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

export type ModalTone = "default" | "danger" | "success" | "warning";

export interface AlertOptions {
  title: string;
  message?: ReactNode;
  buttonLabel?: string;
  tone?: ModalTone;
  icon?: ReactNode;
}

export interface ConfirmOptions {
  title: string;
  message?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: ModalTone;
  icon?: ReactNode;
}

interface PendingModal {
  kind: "alert" | "confirm";
  title: string;
  message?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  buttonLabel?: string;
  tone?: ModalTone;
  icon?: ReactNode;
  resolve: (value: boolean) => void;
}

interface ModalContextValue {
  alert: (options: AlertOptions) => Promise<void>;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
}

const ModalContext = createContext<ModalContextValue | null>(null);

export function ModalProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<PendingModal | null>(null);
  const activeRef = useRef<PendingModal | null>(null);

  const show = useCallback((modal: PendingModal) => {
    activeRef.current = modal;
    setPending(modal);
  }, []);

  const close = useCallback((result: boolean) => {
    const current = activeRef.current;
    activeRef.current = null;
    setPending(null);
    current?.resolve(result);
  }, []);

  const alert = useCallback(
    (options: AlertOptions) =>
      new Promise<void>((resolve) => {
        show({ kind: "alert", ...options, resolve: () => resolve() });
      }),
    [show],
  );

  const confirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        show({ kind: "confirm", ...options, resolve });
      }),
    [show],
  );

  useEffect(() => {
    if (!pending) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") close(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pending, close]);

  return (
    <ModalContext.Provider value={{ alert, confirm }}>
      {children}
      {pending && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-[var(--overlay)] p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) close(false);
          }}
        >
          <div className="modal-panel w-full max-w-sm p-4" role="dialog" aria-modal="true" aria-label={pending.title}>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2 min-w-0">
                {pending.icon ? (
                  pending.icon
                ) : pending.tone === "success" ? (
                  <CheckCircleIcon className="h-4 w-4 shrink-0 mt-0.5 text-positive" />
                ) : pending.tone === "danger" ? (
                  <ExclamationTriangleIcon className="h-4 w-4 shrink-0 mt-0.5 text-negative" />
                ) : (
                  <InformationCircleIcon className="h-4 w-4 shrink-0 mt-0.5 text-accent" />
                )}
                <h2 className="text-sm font-semibold text-ink">{pending.title}</h2>
              </div>
              <button
                type="button"
                onClick={() => close(false)}
                className="text-faint hover:text-ink px-1"
                aria-label="Cerrar"
              >
                <XMarkIcon className="h-4 w-4" />
              </button>
            </div>
            {pending.message && (
              <div className="mt-2 text-xs text-muted leading-relaxed whitespace-pre-line">{pending.message}</div>
            )}
            <div className="mt-4 flex justify-end gap-2">
              {pending.kind === "confirm" && (
                <button type="button" className="btn btn-ghost" onClick={() => close(false)}>
                  {pending.cancelLabel || "Cancelar"}
                </button>
              )}
              <button
                type="button"
                className={`btn ${pending.tone === "danger" ? "btn-danger" : "btn-primary"}`}
                onClick={() => close(true)}
                autoFocus
              >
                {pending.kind === "confirm"
                  ? pending.confirmLabel || "Confirmar"
                  : pending.buttonLabel || "Entendido"}
              </button>
            </div>
          </div>
        </div>
      )}
    </ModalContext.Provider>
  );
}

export function useModal(): ModalContextValue {
  const context = useContext(ModalContext);
  if (!context) throw new Error("useModal debe usarse dentro de ModalProvider");
  return context;
}

/** Modal base para formularios/vistas previas propias (no usa diálogos del navegador). */
export function Modal({
  open,
  title,
  subtitle,
  onClose,
  children,
  footer,
  size = "md",
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
}) {
  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;
  const width =
    size === "sm" ? "max-w-sm" : size === "lg" ? "max-w-2xl" : size === "xl" ? "max-w-4xl" : "max-w-lg";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--overlay)] p-3"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={`modal-panel w-full ${width} p-3`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="flex items-start justify-between gap-2 border-b border-line pb-2">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-ink">{title}</h2>
            {subtitle && <p className="text-[11px] text-muted mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-faint hover:text-ink px-1"
            aria-label="Cerrar"
          >
            <XMarkIcon className="h-4 w-4" />
          </button>
        </div>
        <div className="pt-3">{children}</div>
        {footer && (
          <div className="mt-3 flex flex-wrap justify-end gap-2 border-t border-line pt-3">{footer}</div>
        )}
      </div>
    </div>
  );
}
