/**
 * File: src/components/ui/toaster.tsx
 *
 * Shows the messages raised with toast(). Mounted once, in App.tsx.
 */

import { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useToast, useToasts, type ToastItem } from "./use-toast";

const AUTO_DISMISS_MS = 5000;
const AUTO_DISMISS_WITH_ACTION_MS = 10000;

const ICONS = {
  default: { Icon: Info, color: "text-blue-600 dark:text-blue-400" },
  success: { Icon: CheckCircle2, color: "text-green-600 dark:text-green-400" },
  destructive: { Icon: AlertCircle, color: "text-red-600 dark:text-red-400" },
};

const ToastCard = ({ item }: { item: ToastItem }) => {
  const { dismiss } = useToast();
  const reduceMotion = useReducedMotion();
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = hovered || focused;
  const isError = item.variant === "destructive";
  const hasAction = !!item.action;
  const { Icon, color } = ICONS[item.variant ?? "default"];

  useEffect(() => {
    if (isError || paused) return;
    const timer = setTimeout(
      () => dismiss(item.id),
      hasAction ? AUTO_DISMISS_WITH_ACTION_MS : AUTO_DISMISS_MS,
    );
    return () => clearTimeout(timer);
  }, [isError, hasAction, paused, item.id, dismiss]);

  const offset = reduceMotion ? 0 : 16;

  return (
    <motion.li
      layout={!reduceMotion}
      initial={{ opacity: 0, y: offset }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: offset }}
      transition={{ duration: 0.2 }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      className={cn(
        "pointer-events-auto flex items-start gap-3 rounded-lg border bg-popover p-3 text-popover-foreground shadow-lg",
        isError && "border-red-300 dark:border-red-800",
      )}
    >
      <Icon aria-hidden className={cn("mt-0.5 h-5 w-5 shrink-0", color)} />
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-medium break-words">{item.title}</p>
        {item.description && (
          <p className="mt-0.5 max-h-32 overflow-y-auto break-words text-muted-foreground">
            {item.description}
          </p>
        )}
      </div>
      {item.action && (
        <button
          type="button"
          onClick={() => {
            item.action?.onClick();
            dismiss(item.id);
          }}
          className="h-7 shrink-0 rounded-md border px-2.5 text-sm font-medium hover:bg-accent focus-visible:outline-2 focus-visible:outline-current pointer-coarse:h-11"
        >
          {item.action.label}
        </button>
      )}
      <button
        type="button"
        onClick={() => dismiss(item.id)}
        aria-label={`Dismiss: ${item.title}`}
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md hover:bg-accent focus-visible:outline-2 focus-visible:outline-current pointer-coarse:h-11 pointer-coarse:w-11"
      >
        <X aria-hidden className="h-4 w-4" />
      </button>
    </motion.li>
  );
};

/** Always in the page, so screen readers notice text being added to them. */
const Announcer = ({
  items,
  live,
}: {
  items: ToastItem[];
  live: "polite" | "assertive";
}) => (
  <div className="sr-only" aria-live={live}>
    {items.map((t) => (
      <p key={t.id}>{[t.title, t.description].filter(Boolean).join(". ")}</p>
    ))}
  </div>
);

export const Toaster = () => {
  const toasts = useToasts();

  return (
    <>
      <Announcer
        live="polite"
        items={toasts.filter((t) => t.variant !== "destructive")}
      />
      <Announcer
        live="assertive"
        items={toasts.filter((t) => t.variant === "destructive")}
      />
      <ul
        aria-label="Notifications"
        data-toaster
        className="pointer-events-none fixed bottom-4 right-4 z-[10000] flex w-[360px] max-w-[calc(100vw-2rem)] flex-col gap-2"
      >
        <AnimatePresence initial={false}>
          {toasts.map((t) => (
            <ToastCard key={t.id} item={t} />
          ))}
        </AnimatePresence>
      </ul>
    </>
  );
};
