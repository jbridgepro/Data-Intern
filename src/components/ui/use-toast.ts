import { useSyncExternalStore } from "react";

const TOAST_LIMIT = 3;

export interface ToastOptions {
  title: string;
  description?: string;
  /** "destructive" toasts stay until dismissed. */
  variant?: "default" | "success" | "destructive";
  action?: { label: string; onClick: () => void };
}

export interface ToastItem extends ToastOptions {
  id: string;
}

let toasts: ToastItem[] = [];
let count = 0;
const listeners = new Set<() => void>();

function setToasts(next: ToastItem[]) {
  toasts = next;
  listeners.forEach((listener) => listener());
}

function dismiss(id: string) {
  setToasts(toasts.filter((t) => t.id !== id));
}

function toast(options: ToastOptions) {
  const id = String(++count);
  let next = [...toasts, { ...options, id }];
  if (next.length > TOAST_LIMIT) {
    // Make room by dropping the oldest message that is not an error, if any.
    const oldest =
      next.slice(0, -1).find((t) => t.variant !== "destructive") ?? next[0];
    next = next.filter((t) => t !== oldest);
  }
  setToasts(next);
  return { id, dismiss: () => dismiss(id) };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Current toasts. Only the Toaster needs this. */
export function useToasts() {
  return useSyncExternalStore(subscribe, () => toasts);
}

const api = { toast, dismiss };

export function useToast() {
  return api;
}

/** After removing something that can be put back. */
export function toastUndo(title: string, onUndo: () => void) {
  toast({ title, action: { label: "Undo", onClick: onUndo } });
}

export { toast };
