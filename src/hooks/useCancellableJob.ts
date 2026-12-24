/**
 * File: src/hooks/useCancellableJob.ts
 *
 * Frontend: state for a job that runs item by item and can be cancelled with a button or Escape.
 * The job checks the token before each item, so it stops after the current one.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  CancellationTokenSource,
  type CancellationToken,
} from "@/features/file-mapper/utils/cancellationToken";

export function useCancellableJob() {
  const source = useRef<CancellationTokenSource | null>(null);
  const [state, setState] = useState<"idle" | "running" | "cancelling">("idle");

  const start = (): CancellationToken => {
    source.current = new CancellationTokenSource();
    setState("running");
    return source.current.token;
  };

  const finish = () => {
    source.current = null;
    setState("idle");
  };

  const cancel = useCallback(() => {
    if (!source.current) return;
    source.current.cancel();
    setState("cancelling");
  }, []);

  useEffect(() => {
    if (state !== "running") return;
    const onKeyDown = (e: KeyboardEvent) => {
      // In a field, Escape belongs to the field
      const inField = (e.target as Element | null)?.closest?.("input, textarea, select");
      if (e.key === "Escape" && !e.defaultPrevented && !inField) cancel();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [state, cancel]);

  return { running: state !== "idle", cancelling: state === "cancelling", start, finish, cancel };
}

/** "Cancelled. 37 of 500 folders created. 2 already existed." */
export function describeCancelled(
  noun: string,
  counts: { created: number; total: number; existed?: number; failed?: number },
) {
  const { created, total, existed = 0, failed = 0 } = counts;
  return [
    `Cancelled. ${created} of ${total} ${noun} created.`,
    existed > 0 && `${existed} already existed.`,
    failed > 0 && `${failed} failed.`,
  ]
    .filter(Boolean)
    .join(" ");
}
