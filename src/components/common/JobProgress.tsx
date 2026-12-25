/**
 * File: src/components/common/JobProgress.tsx
 *
 * Frontend components: progress of a running job with a button to cancel it, and the result
 * after cancelling.
 */

import { useLayoutEffect, useRef } from "react";
import { motion } from "framer-motion";
import { AlertTriangle, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";

interface JobProgressProps {
  /** 0 to 100. */
  value: number;
  cancelling: boolean;
  onCancel: () => void;
  /** Takes the focus if the job ends while Cancel has it. */
  returnFocus: React.RefObject<HTMLElement | null>;
}

export function JobProgress({ value, cancelling, onCancel, returnFocus }: JobProgressProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const button = cancelRef.current;
    return () => {
      if (button && document.activeElement === button) returnFocus.current?.focus();
    };
  }, [returnFocus]);

  return (
    <div className="flex items-end gap-3">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span role="status">
            {cancelling ? "Cancelling after the current item..." : "Progress"}
          </span>
          <span>{Math.round(value)}%</span>
        </div>
        <Progress value={value} className="h-2" />
      </div>
      <Button
        ref={cancelRef}
        variant="outline"
        size="sm"
        onClick={onCancel}
        loading={cancelling}
        title="Cancel (Esc)"
      >
        <X /> Cancel
      </Button>
    </div>
  );
}

export function JobCancelled({ message }: { message: string }) {
  return (
    <motion.div
      role="status"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -10 }}
      className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs font-medium text-amber-800 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-300"
    >
      <AlertTriangle className="h-4 w-4 shrink-0" />
      {message}
    </motion.div>
  );
}
