/**
 * File: src/components/ui/confirm.tsx
 *
 * confirmAction() and confirmDelete() ask a yes/no question and resolve to the
 * answer. ConfirmHost shows it and is mounted once, in App.tsx.
 */

import { useSyncExternalStore } from "react";
import { Button } from "./button";
import { Dialog } from "./dialog";

interface ConfirmOptions {
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
}

interface Request extends ConfirmOptions {
  resolve: (answer: boolean) => void;
}

let current: Request | null = null;
const listeners = new Set<() => void>();

function show(request: Request | null) {
  current = request;
  listeners.forEach((listener) => listener());
}

function answer(value: boolean) {
  const request = current;
  show(null);
  request?.resolve(value);
}

/** Always asks. */
export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  current?.resolve(false);
  return new Promise((resolve) => show({ ...options, resolve }));
}

/** Asks unless Settings > Safety > Confirm Before Delete is off. */
export function confirmDelete(options: ConfirmOptions): Promise<boolean> {
  return localStorage.getItem("confirm-before-delete") === "false"
    ? Promise.resolve(true)
    : confirmAction(options);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function ConfirmHost() {
  const request = useSyncExternalStore(subscribe, () => current);
  if (!request) return null;

  return (
    <Dialog
      role="alertdialog"
      title={request.title}
      description={request.description}
      onClose={() => answer(false)}
      className="max-w-md"
      footer={
        <>
          <Button type="button" variant="outline" onClick={() => answer(false)}>
            {request.cancelLabel ?? "Cancel"}
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={() => answer(true)}
          >
            {request.confirmLabel}
          </Button>
        </>
      }
    />
  );
}
