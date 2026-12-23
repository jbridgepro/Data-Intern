/**
 * File: src/components/ui/dialog.tsx
 *
 * The one modal dialog. It is open while it is mounted. Focus moves in, Tab
 * stays inside, Escape and the backdrop close it, and focus returns to whatever
 * opened it.
 */

import { useRef, useState, type ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "./button";

export interface DialogProps {
  title: ReactNode;
  description?: ReactNode;
  /** Escape, the backdrop and the close button all call this. */
  onClose: () => void;
  children?: ReactNode;
  /** Stays visible below the scrolling body. */
  footer?: ReactNode;
  /** Size of the panel. */
  className?: string;
  bodyClassName?: string;
  /** Hide the title bar visually, for content that draws its own. */
  hideHeader?: boolean;
  /** Start with focus on the panel itself, not on a control. */
  focusPanel?: boolean;
  /** Set to false for forms, so a stray click does not discard typed data. */
  closeOnBackdrop?: boolean;
  role?: "dialog" | "alertdialog";
}

export function Dialog({ onClose, ...props }: DialogProps) {
  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/60 motion-safe:animate-in motion-safe:fade-in-0" />
        <Panel {...props} />
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function Panel({
  title,
  description,
  children,
  footer,
  className,
  bodyClassName,
  hideHeader,
  focusPanel,
  closeOnBackdrop = true,
  role = "dialog",
}: Omit<DialogProps, "onClose">) {
  const panelRef = useRef<HTMLDivElement>(null);
  // Read while rendering: nothing inside has taken focus yet
  const [opener] = useState(() => document.activeElement as HTMLElement | null);

  return (
    <DialogPrimitive.Content
      ref={panelRef}
      role={role}
      aria-modal="true"
      {...(description ? {} : { "aria-describedby": undefined })}
      onOpenAutoFocus={(e) => {
        // In a form, start at the first field and not at the close button
        const target = focusPanel
          ? panelRef.current
          : panelRef.current?.querySelector<HTMLElement>(
              "form input, form select, form textarea",
            );
        if (!target) return;
        e.preventDefault();
        target.focus();
      }}
      onCloseAutoFocus={(e) => {
        e.preventDefault();
        if (opener?.isConnected) opener.focus();
      }}
      onInteractOutside={(e) => {
        // Toasts sit above the dialog; using one must not close it
        const inToast = (e.target as HTMLElement).closest?.("[data-toaster]");
        if (inToast || !closeOnBackdrop) {
          e.preventDefault();
        }
      }}
      className={cn(
        "fixed left-1/2 top-1/2 z-50 flex max-h-[85vh] w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-2xl outline-none motion-safe:animate-in motion-safe:fade-in-0",
        className,
      )}
    >
      {hideHeader ? (
        <DialogPrimitive.Title className="sr-only">
          {title}
        </DialogPrimitive.Title>
      ) : (
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0 space-y-1">
            <DialogPrimitive.Title className="flex items-center gap-2 text-base font-semibold break-words">
              {title}
            </DialogPrimitive.Title>
            {description && (
              <DialogPrimitive.Description className="text-sm text-muted-foreground">
                {description}
              </DialogPrimitive.Description>
            )}
          </div>
          {role === "dialog" && (
            <DialogPrimitive.Close asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 shrink-0"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </Button>
            </DialogPrimitive.Close>
          )}
        </div>
      )}
      {children && (
        <div
          className={cn("min-h-0 flex-1 overflow-y-auto p-5", bodyClassName)}
        >
          {children}
        </div>
      )}
      {footer && (
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border px-5 py-4">
          {footer}
        </div>
      )}
    </DialogPrimitive.Content>
  );
}
