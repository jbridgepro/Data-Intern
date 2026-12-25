/**
 * File: src/features/file-copy/components/ConflictDialog.tsx
 *
 * Lists every name clash before anything is written and asks what to do.
 */

import { useState } from "react";
import { File, Folder } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import type {
  Conflict,
  ConflictDecisions,
  ConflictResolution,
} from "../utils/conflicts";

interface ConflictDialogProps {
  type: "copy" | "move";
  conflicts: Conflict[];
  /** null when the user cancels. */
  onDecide: (decisions: ConflictDecisions | null) => void;
}

const SELECT_CLASS =
  "h-8 rounded-md border border-input bg-background px-2 text-sm";

function describe({ isDirectory, filesReplaced, withSelection }: Conflict) {
  if (withSelection) return "Another selected item has the same name";
  if (!isDirectory) return "Already in the destination";
  if (filesReplaced === null) {
    return "Already exists, but its contents could not be read";
  }
  return filesReplaced > 0
    ? `Folder already exists. Merging replaces ${filesReplaced} ${filesReplaced === 1 ? "file" : "files"} inside`
    : "Folder already exists. Merging replaces no files";
}

export function ConflictDialog({
  type,
  conflicts,
  onDecide,
}: ConflictDialogProps) {
  // Keeping both never loses anything, so it is where every item starts
  const [decisions, setDecisions] = useState<ConflictDecisions>(
    () => new Map(conflicts.map((c) => [c.path, "rename"])),
  );

  const choices = [...decisions.values()];
  const shared = choices.every((c) => c === choices[0]) ? choices[0] : "";

  return (
    <Dialog
      title={
        conflicts.length === 1
          ? "1 item already exists"
          : `${conflicts.length} items already exist`
      }
      description={`Nothing has been ${type === "copy" ? "copied" : "moved"} yet. Choose what to do.`}
      onClose={() => onDecide(null)}
      closeOnBackdrop={false}
      className="max-w-xl"
      footer={
        <>
          <Button
            type="button"
            variant="outline"
            onClick={() => onDecide(null)}
          >
            Cancel
          </Button>
          <Button type="submit" form="conflict-form">
            {type === "copy" ? "Copy" : "Move"}
          </Button>
        </>
      }
    >
      <form
        id="conflict-form"
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          onDecide(decisions);
        }}
      >
        {conflicts.length > 1 && (
          <label className="flex items-center justify-between gap-3 border-b border-border pb-3 text-sm font-medium">
            Apply to all
            <select
              className={SELECT_CLASS}
              value={shared}
              onChange={(e) =>
                setDecisions(
                  new Map(
                    conflicts.map((c) => [
                      c.path,
                      e.target.value as ConflictResolution,
                    ]),
                  ),
                )
              }
            >
              {!shared && (
                <option value="" disabled>
                  Different choices
                </option>
              )}
              <option value="rename">Keep both</option>
              <option value="overwrite">Replace</option>
              <option value="skip">Skip</option>
            </select>
          </label>
        )}
        <ul className="space-y-2">
          {conflicts.map((conflict) => {
            const Icon = conflict.isDirectory ? Folder : File;
            return (
              <li key={conflict.path} className="flex items-center gap-3">
                <Icon
                  aria-hidden
                  className="h-4 w-4 shrink-0 text-muted-foreground"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm" title={conflict.path}>
                    {conflict.name}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {describe(conflict)}
                  </p>
                </div>
                <select
                  aria-label={`What to do with ${conflict.name}`}
                  className={SELECT_CLASS}
                  value={decisions.get(conflict.path)}
                  onChange={(e) =>
                    setDecisions((prev) =>
                      new Map(prev).set(
                        conflict.path,
                        e.target.value as ConflictResolution,
                      ),
                    )
                  }
                >
                  <option value="rename">Keep both</option>
                  <option value="overwrite">
                    {conflict.isDirectory ? "Merge" : "Replace"}
                  </option>
                  <option value="skip">Skip</option>
                </select>
              </li>
            );
          })}
        </ul>
      </form>
    </Dialog>
  );
}
