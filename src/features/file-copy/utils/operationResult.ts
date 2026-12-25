/**
 * File: src/features/file-copy/utils/operationResult.ts
 *
 * Outcome of a copy or move, and the wording shown for it. The UI reads this
 * instead of guessing the outcome from status text.
 */

export interface OperationResult {
  type: "copy" | "move";
  total: number;
  successful: number;
  failed: number;
  skipped: number;
  cancelled: boolean;
  failures: { name: string; message: string }[];
}

export type OperationOutcome = "success" | "warning" | "error";

const items = (n: number) => `${n} ${n === 1 ? "item" : "items"}`;

export function describeResult(result: OperationResult): {
  outcome: OperationOutcome;
  message: string;
} {
  const { total, successful, failed, skipped, cancelled } = result;
  const done = result.type === "copy" ? "copied" : "moved";

  if (!cancelled && failed === 0 && skipped === 0) {
    return { outcome: "success", message: `${items(successful)} ${done}` };
  }
  if (!cancelled && failed === total) {
    return {
      outcome: "error",
      message: `Nothing was ${done}. ${items(failed)} failed`,
    };
  }

  let message = `${successful} of ${items(total)} ${done}`;
  if (failed > 0) message += `, ${failed} failed`;
  if (skipped > 0) message += `, ${skipped} skipped`;
  return {
    outcome: "warning",
    message: cancelled ? `Cancelled. ${message}` : message,
  };
}

/** "Photo.JPG" becomes "Photo (1).JPG". Folders and dotfiles have no extension. */
export function numberedName(
  name: string,
  counter: number,
  isDirectory: boolean,
): string {
  const dot = isDirectory ? -1 : name.lastIndexOf(".");
  return dot > 0
    ? `${name.slice(0, dot)} (${counter})${name.slice(dot)}`
    : `${name} (${counter})`;
}
