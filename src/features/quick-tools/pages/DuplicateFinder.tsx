/**
 * File path: src/features/quick-tools/pages/DuplicateFinder.tsx
 *
 * Real recursive SHA-256 Duplicate File Finder backed by Rust `duplicate_service.rs`.
 * Features:
 * - Size → 4KB partial SHA-256 → full SHA-256 verification
 * - Cancellation, recursive & hidden-file toggles, min file size filter
 * - Smart auto-select ("Keep Oldest", "Keep Newest", "Keep Shortest Path")
 * - Safe Move-to-Trash with confirmation dialog and Reveal in Folder
 */

import React, { useState, useRef, useMemo, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  FolderOpen,
  Search,
  Trash2,
  AlertCircle,
  CheckCircle2,
  X,
  Loader2,
  Files,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

interface DuplicateFileEntry {
  path: string;
  name: string;
  size: number;
  modifiedMs: number;
}

interface DuplicateGroup {
  hash: string;
  size: number;
  files: DuplicateFileEntry[];
}

interface DuplicateScanResult {
  groups: DuplicateGroup[];
  totalFilesScanned: number;
  totalWastedBytes: number;
  cancelled: boolean;
}

function formatBytes(bytes: number): string {
  if (bytes <= 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
  return `${(bytes / Math.pow(k, i)).toFixed(i === 0 ? 0 : 2)} ${sizes[i]}`;
}

export const DuplicateFinder: React.FC = () => {
  const [directory, setDirectory] = useState("");
  const [recursive, setRecursive] = useState(true);
  const [ignoreHidden, setIgnoreHidden] = useState(true);
  const [minSizeKb, setMinSizeKb] = useState("0");

  const [scanning, setScanning] = useState(false);
  const [hasScanned, setHasScanned] = useState(false);
  const [progressText, setProgressText] = useState("");
  const [groups, setGroups] = useState<DuplicateGroup[]>([]);
  const [scannedCount, setScannedCount] = useState(0);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [showTrashConfirm, setShowTrashConfirm] = useState(false);
  const [trashing, setTrashing] = useState(false);

  const activeScanIdRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (activeScanIdRef.current) {
        invoke("cancel_duplicate_scan", { scanId: activeScanIdRef.current }).catch(() => {});
      }
    };
  }, []);

  const handleSelectDirectory = async () => {
    try {
      const selected = await open({ directory: true, multiple: false });
      if (selected && typeof selected === "string") {
        setDirectory(selected);
        setError(null);
      }
    } catch (e) {
      setError(String(e));
    }
  };

  const handleScan = async () => {
    if (!directory.trim()) {
      setError("Please select a directory to scan.");
      return;
    }

    const scanId =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `dup-${Date.now()}`;
    activeScanIdRef.current = scanId;

    setScanning(true);
    setHasScanned(true);
    setError(null);
    setStatusMessage(null);
    setGroups([]);
    setSelectedPaths(new Set());
    setProgressText("Starting scan...");

    let unlisten: UnlistenFn | null = null;
    try {
      unlisten = await listen<{ phase: string; scanned: number }>(
        `dup-progress-${scanId}`,
        (event) => {
          setProgressText(
            `${event.payload.phase} (${event.payload.scanned.toLocaleString()} files)`,
          );
        },
      );

      const minBytes = Math.max(0, Math.round((parseFloat(minSizeKb) || 0) * 1024));
      const res = await invoke<DuplicateScanResult>("scan_duplicates", {
        rootPath: directory,
        options: {
          recursive,
          minSizeBytes: minBytes,
          ignoreHidden,
        },
        scanId,
      });

      setGroups(res.groups);
      setScannedCount(res.totalFilesScanned);
      if (res.cancelled) {
        setStatusMessage("Scan cancelled.");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      unlisten?.();
      activeScanIdRef.current = null;
      setScanning(false);
      setProgressText("");
    }
  };

  const handleCancelScan = () => {
    if (activeScanIdRef.current) {
      invoke("cancel_duplicate_scan", { scanId: activeScanIdRef.current }).catch(() => {});
    }
  };

  const toggleSelect = (path: string) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  /** Smart auto-selection: keeps 1 file per group and selects the rest for trash. */
  const autoSelect = (strategy: "keep-oldest" | "keep-newest" | "keep-shortest") => {
    const next = new Set<string>();
    for (const group of groups) {
      if (group.files.length <= 1) continue;
      const sorted = [...group.files].sort((a, b) => {
        if (strategy === "keep-oldest") return a.modifiedMs - b.modifiedMs;
        if (strategy === "keep-newest") return b.modifiedMs - a.modifiedMs;
        return a.path.length - b.path.length;
      });
      // Keep sorted[0], select all others
      for (let i = 1; i < sorted.length; i++) {
        next.add(sorted[i].path);
      }
    }
    setSelectedPaths(next);
  };

  const handleTrashSelected = async () => {
    if (selectedPaths.size === 0) return;
    setTrashing(true);
    setShowTrashConfirm(false);
    try {
      const paths = Array.from(selectedPaths);
      const count = await invoke<number>("trash_duplicate_files", { paths });
      const removed = new Set(paths);
      setGroups((prev) =>
        prev
          .map((g) => ({
            ...g,
            files: g.files.filter((f) => !removed.has(f.path)),
          }))
          .filter((g) => g.files.length > 1),
      );
      setSelectedPaths(new Set());
      setStatusMessage(
        `Moved ${count} duplicate file${count !== 1 ? "s" : ""} to Trash.`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setTrashing(false);
    }
  };

  const totalWastedBytes = useMemo(
    () =>
      groups.reduce(
        (acc, g) => acc + g.size * Math.max(0, g.files.length - 1),
        0,
      ),
    [groups],
  );

  const selectedBytes = useMemo(() => {
    let total = 0;
    for (const g of groups) {
      for (const f of g.files) {
        if (selectedPaths.has(f.path)) total += f.size;
      }
    }
    return total;
  }, [groups, selectedPaths]);

  return (
    <div className="h-full flex flex-col bg-background text-foreground overflow-hidden">
      {/* Controls Bar */}
      <div className="p-4 border-b border-border bg-card/50 space-y-3 shrink-0">
        <div className="flex flex-wrap items-end gap-2.5">
          <div className="flex-1 min-w-[240px] space-y-1">
            <Label htmlFor="dup-directory" className="text-xs">
              Directory to Scan
            </Label>
            <div className="flex gap-2">
              <Input
                id="dup-directory"
                value={directory}
                onChange={(e) => setDirectory(e.target.value)}
                placeholder="Select a folder to scan for exact SHA-256 duplicates..."
                className="bg-background"
                disabled={scanning}
              />
              <Button
                type="button"
                variant="outline"
                onClick={handleSelectDirectory}
                disabled={scanning}
                className="gap-1.5 shrink-0"
              >
                <FolderOpen className="h-4 w-4" />
                Browse
              </Button>
            </div>
          </div>

          <div className="w-28 space-y-1">
            <Label htmlFor="dup-min-kb" className="text-xs">
              Min Size (KB)
            </Label>
            <Input
              id="dup-min-kb"
              type="number"
              min={0}
              value={minSizeKb}
              onChange={(e) => setMinSizeKb(e.target.value)}
              className="bg-background"
              disabled={scanning}
            />
          </div>

          {scanning ? (
            <Button
              type="button"
              variant="destructive"
              onClick={handleCancelScan}
              className="gap-1.5"
            >
              <X className="h-4 w-4" />
              Cancel
            </Button>
          ) : (
            <Button
              type="button"
              onClick={handleScan}
              disabled={!directory.trim()}
              className="gap-1.5"
            >
              <Search className="h-4 w-4" />
              Scan Duplicates
            </Button>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
          <div className="flex items-center gap-4">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={recursive}
                onChange={(e) => setRecursive(e.target.checked)}
                disabled={scanning}
                className="rounded border-border"
              />
              <span>Scan subfolders recursively</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={ignoreHidden}
                onChange={(e) => setIgnoreHidden(e.target.checked)}
                disabled={scanning}
                className="rounded border-border"
              />
              <span>Skip hidden files &amp; .git / node_modules</span>
            </label>
          </div>

          {scanning && (
            <span className="inline-flex items-center gap-1.5 text-primary font-medium">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {progressText || "Scanning..."}
            </span>
          )}
        </div>
      </div>

      {/* Banners */}
      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 px-4 py-2 bg-destructive/10 border-b border-destructive/30 text-xs text-destructive"
        >
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {error}
          </span>
          <button type="button" onClick={() => setError(null)} aria-label="Dismiss error">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {statusMessage && (
        <div className="flex items-center justify-between gap-2 px-4 py-2 bg-emerald-500/10 border-b border-emerald-500/30 text-xs text-foreground">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
            {statusMessage}
          </span>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            aria-label="Dismiss message"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Action & Summary Strip when duplicates exist */}
      {groups.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-border bg-muted/30 text-xs shrink-0">
          <div className="flex items-center gap-3 flex-wrap">
            <span>
              <strong>{groups.length}</strong> duplicate group
              {groups.length !== 1 ? "s" : ""}
            </span>
            <span className="text-muted-foreground">•</span>
            <span>
              Reclaimable: <strong className="text-primary">{formatBytes(totalWastedBytes)}</strong>
            </span>
            <span className="text-muted-foreground">•</span>
            <span className="text-muted-foreground">
              {scannedCount.toLocaleString()} files scanned
            </span>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-muted-foreground mr-1 inline-flex items-center gap-1">
              <Sparkles className="h-3 w-3" /> Auto-select:
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              onClick={() => autoSelect("keep-oldest")}
            >
              Keep Oldest
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              onClick={() => autoSelect("keep-newest")}
            >
              Keep Newest
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              onClick={() => autoSelect("keep-shortest")}
            >
              Keep Shortest Path
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              className="h-7 text-xs gap-1.5 ml-1"
              disabled={selectedPaths.size === 0 || trashing}
              onClick={() => setShowTrashConfirm(true)}
            >
              <Trash2 className="h-3.5 w-3.5" />
              Trash Selected ({selectedPaths.size} • {formatBytes(selectedBytes)})
            </Button>
          </div>
        </div>
      )}

      {/* Results List */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {groups.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center p-8">
            <div className="p-4 rounded-2xl bg-muted/60 mb-3">
              <Files className="h-8 w-8 text-muted-foreground" />
            </div>
            <h3 className="text-sm font-semibold text-foreground">
              {hasScanned && !scanning
                ? "No duplicate files found"
                : "Find exact duplicate files"}
            </h3>
            <p className="text-xs text-muted-foreground mt-1 max-w-sm">
              {hasScanned && !scanning
                ? `Scanned ${scannedCount.toLocaleString()} files with SHA-256 verification and found zero exact duplicates.`
                : "Select a folder above to recursively compare files by size and SHA-256 content hash."}
            </p>
          </div>
        ) : (
          groups.map((group) => (
            <div
              key={group.hash}
              className="rounded-xl border border-border bg-card text-card-foreground shadow-xs overflow-hidden"
            >
              <div className="flex items-center justify-between px-4 py-2 bg-muted/40 border-b border-border text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-foreground">
                    {group.files.length} identical copies
                  </span>
                  <span className="text-muted-foreground">•</span>
                  <span className="font-mono text-muted-foreground">
                    {formatBytes(group.size)} each
                  </span>
                </div>
                <span className="font-mono text-[10px] text-muted-foreground">
                  SHA-256: {group.hash.slice(0, 12)}…
                </span>
              </div>

              <div className="divide-y divide-border/50">
                {group.files.map((file) => {
                  const checked = selectedPaths.has(file.path);
                  return (
                    <div
                      key={file.path}
                      className={cn(
                        "flex items-center gap-3 px-4 py-2.5 text-xs transition-colors",
                        checked ? "bg-destructive/10" : "hover:bg-muted/40",
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSelect(file.path)}
                        aria-label={`Select ${file.name} for removal`}
                        className="rounded border-border"
                      />
                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-foreground truncate">
                          {file.name}
                        </p>
                        <p
                          className="text-[11px] font-mono text-muted-foreground truncate"
                          title={file.path}
                        >
                          {file.path}
                        </p>
                      </div>
                      <span className="text-[11px] text-muted-foreground whitespace-nowrap hidden sm:inline">
                        {file.modifiedMs
                          ? new Date(file.modifiedMs).toLocaleDateString()
                          : ""}
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground shrink-0"
                        onClick={() => revealItemInDir(file.path).catch(() => {})}
                      >
                        Reveal
                      </Button>
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Trash Confirmation Dialog */}
      {showTrashConfirm && (
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-xs z-50 flex items-center justify-center p-4"
          onClick={() => setShowTrashConfirm(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="trash-dup-title"
            onClick={(e) => e.stopPropagation()}
            className="bg-card text-card-foreground border border-border rounded-xl shadow-2xl p-5 max-w-md w-full space-y-4"
          >
            <h3 id="trash-dup-title" className="text-base font-semibold">
              Move {selectedPaths.size} file{selectedPaths.size !== 1 ? "s" : ""} to Trash?
            </h3>
            <p className="text-xs text-muted-foreground">
              This will move <strong>{selectedPaths.size}</strong> selected duplicate
              file{selectedPaths.size !== 1 ? "s" : ""} ({formatBytes(selectedBytes)}) to
              your system Trash so they can still be recovered if needed.
            </p>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setShowTrashConfirm(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={handleTrashSelected}
              >
                Move to Trash
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
