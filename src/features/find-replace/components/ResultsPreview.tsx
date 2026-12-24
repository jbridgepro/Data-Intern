/**
 * File path: ./src/features/find-replace/components/ResultsPreview.tsx
 *
 * Front-end: Virtualized Find & Replace results viewer (@tanstack/react-virtual).
 * Features:
 * - O(1) match selection (no results.find inside render loops)
 * - Relative paths with bold filenames, DIR/FILE badges instead of line 0
 * - Open File (openPath) + Reveal in Finder (revealItemInDir) + Copy Path
 * - Deletion preview (strikethrough when replaceQuery === "")
 * - Keyboard navigation (ArrowUp/ArrowDown/Space/Enter) & accessible checkboxes
 * - Semantic theme tokens & single root TooltipProvider
 */

import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { FileResult, Match } from "../utils/searchLogic";
import {
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  Copy,
  Check,
  ExternalLink,
  FolderOpen,
  Search,
  ChevronsUpDown,
} from "lucide-react";
import { cn, rowHeight } from "@/lib/utils";
import { revealItemInDir, openPath } from "@tauri-apps/plugin-opener";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";

interface ResultsPreviewProps {
  results: FileResult[];
  rootPath: string;
  searchId: string | null;
  onToggleMatch: (matchId: string) => void;
  onToggleFileSelection: (matchIds: string[], select: boolean) => void;
  selectedMatches: Set<string>;
  searchQuery: string;
  replaceQuery: string;
  hasSearched: boolean;
  searchDuration: number | null;
}

type FlatRow =
  | { type: "section"; id: string; title: string; count: number; badge: string }
  | {
      type: "file";
      id: string;
      path: string;
      matchIds: string[];
      contentMatchIds: string[];
      matchCount: number;
      isFolder: boolean;
      isCollapsed: boolean;
    }
  | {
      type: "match";
      id: string;
      matchId: string;
      path: string;
      match: Match;
    };

function formatRelativePath(fullPath: string, rootPath: string): {
  fileName: string;
  dirPath: string;
} {
  const normalizedRoot = rootPath.replace(/[/\\]+$/, "");
  const rel =
    normalizedRoot && fullPath.startsWith(normalizedRoot)
      ? fullPath.slice(normalizedRoot.length).replace(/^[/\\]+/, "")
      : fullPath;
  const sepIdx = Math.max(rel.lastIndexOf("/"), rel.lastIndexOf("\\"));
  if (sepIdx === -1) return { fileName: rel, dirPath: "" };
  return {
    fileName: rel.slice(sepIdx + 1),
    dirPath: rel.slice(0, sepIdx),
  };
}

export const ResultsPreview = ({
  results,
  rootPath,
  searchId,
  onToggleMatch,
  onToggleFileSelection,
  selectedMatches,
  searchQuery,
  replaceQuery,
  hasSearched,
}: ResultsPreviewProps) => {
  const [collapsedFiles, setCollapsedFiles] = useState<Set<string>>(new Set());
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [focusedRowIndex, setFocusedRowIndex] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Reset collapse state ONLY when a new search begins (not on every streamed batch)
  useEffect(() => {
    setCollapsedFiles(new Set());
    setFocusedRowIndex(null);
  }, [searchId]);

  const toggleFileCollapse = useCallback((key: string) => {
    setCollapsedFiles((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const handleCopyPath = useCallback(async (path: string) => {
    try {
      await navigator.clipboard.writeText(path);
      setCopiedPath(path);
      setTimeout(() => setCopiedPath((prev) => (prev === path ? null : prev)), 1800);
    } catch {
      // ignore clipboard failures
    }
  }, []);

  // Build flattened list of virtualizable rows
  const flatRows = useMemo<FlatRow[]>(() => {
    const folderResults: FileResult[] = [];
    const filenameResults: FileResult[] = [];
    const contentResults: FileResult[] = [];

    for (const res of results) {
      const folderM = res.matches.filter((m) => m.source === "folder");
      const filenameM = res.matches.filter((m) => m.source === "filename");
      const contentM = res.matches.filter((m) => m.source === "content");
      if (folderM.length) folderResults.push({ path: res.path, matches: folderM });
      if (filenameM.length) filenameResults.push({ path: res.path, matches: filenameM });
      if (contentM.length) contentResults.push({ path: res.path, matches: contentM });
    }

    const rows: FlatRow[] = [];

    const appendGroup = (
      sectionKey: string,
      title: string,
      badge: string,
      group: FileResult[],
      isFolder: boolean,
    ) => {
      if (group.length === 0) return;
      const total = group.reduce((acc, g) => acc + g.matches.length, 0);
      rows.push({ type: "section", id: `sec:${sectionKey}`, title, count: total, badge });

      for (const file of group) {
        const fileKey = `${sectionKey}:${file.path}`;
        const isCollapsed = collapsedFiles.has(fileKey);
        const matchIds = file.matches.map((m) => `${file.path}:${m.line}:${m.matchIndex}`);
        const contentMatchIds = file.matches
          .filter((m) => m.source === "content")
          .map((m) => `${file.path}:${m.line}:${m.matchIndex}`);

        rows.push({
          type: "file",
          id: fileKey,
          path: file.path,
          matchIds,
          contentMatchIds,
          matchCount: file.matches.length,
          isFolder,
          isCollapsed,
        });

        if (!isCollapsed) {
          for (const m of file.matches) {
            const matchId = `${file.path}:${m.line}:${m.matchIndex}`;
            rows.push({
              type: "match",
              id: `${sectionKey}:${matchId}`,
              matchId,
              path: file.path,
              match: m,
            });
          }
        }
      }
    };

    appendGroup("content", "Content Matches", "CONTENT", contentResults, false);
    appendGroup("filename", "File Name Matches", "FILE", filenameResults, false);
    appendGroup("folder", "Folder Matches", "DIR", folderResults, true);

    return rows;
  }, [results, collapsedFiles]);

  const rowVirtualizer = useVirtualizer({
    count: flatRows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (idx) => {
      const row = flatRows[idx];
      if (!row) return 34;
      if (row.type === "section") return 36;
      if (row.type === "file") return rowHeight(38);
      return rowHeight(32);
    },
    overscan: 12,
  });

  // Keyboard navigation across virtual rows
  const handleListKeyDown = (e: React.KeyboardEvent) => {
    if (flatRows.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      const next =
        focusedRowIndex === null
          ? 0
          : Math.min(flatRows.length - 1, focusedRowIndex + 1);
      setFocusedRowIndex(next);
      rowVirtualizer.scrollToIndex(next, { align: "auto" });
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      const prev =
        focusedRowIndex === null ? 0 : Math.max(0, focusedRowIndex - 1);
      setFocusedRowIndex(prev);
      rowVirtualizer.scrollToIndex(prev, { align: "auto" });
    } else if (e.key === " " && focusedRowIndex !== null) {
      const row = flatRows[focusedRowIndex];
      if (row?.type === "match" && row.match.source === "content") {
        e.preventDefault();
        onToggleMatch(row.matchId);
      } else if (row?.type === "file") {
        e.preventDefault();
        toggleFileCollapse(row.id);
      }
    } else if (e.key === "Enter" && focusedRowIndex !== null) {
      const row = flatRows[focusedRowIndex];
      if (row?.type === "match" || row?.type === "file") {
        e.preventDefault();
        openPath(row.path).catch(() => revealItemInDir(row.path).catch(() => {}));
      }
    }
  };

  const allFileKeys = useMemo(
    () => flatRows.filter((r) => r.type === "file").map((r) => r.id),
    [flatRows],
  );
  const allCollapsed =
    allFileKeys.length > 0 && allFileKeys.every((k) => collapsedFiles.has(k));

  const toggleAllCollapsed = () => {
    if (allCollapsed) setCollapsedFiles(new Set());
    else setCollapsedFiles(new Set(allFileKeys));
  };

  if (results.length === 0) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-8 text-center">
        <div className="p-4 rounded-2xl bg-muted/60 mb-4">
          <Search className="h-8 w-8 text-muted-foreground" />
        </div>
        <h3 className="text-sm font-semibold text-foreground">
          {hasSearched ? "No matches found" : "Search across your files"}
        </h3>
        <p className="text-xs text-muted-foreground mt-1 max-w-sm">
          {hasSearched
            ? `No results matched "${searchQuery}". Try adjusting your filters, regex, or case sensitivity.`
            : "Pick a folder, enter a search term or regex, and press Enter to preview matches with instant replace and Undo."}
        </p>
      </div>
    );
  }

  return (
    <TooltipProvider delayDuration={300}>
      <div className="h-full flex flex-col">
        {/* Compact Results Toolbar */}
        <div className="flex items-center justify-between px-4 py-1.5 border-b border-border bg-card/40 text-xs text-muted-foreground shrink-0">
          <span>
            Use <kbd className="px-1 py-0.5 rounded border border-border bg-background font-mono text-[10px]">↑</kbd>{" "}
            <kbd className="px-1 py-0.5 rounded border border-border bg-background font-mono text-[10px]">↓</kbd> to navigate,{" "}
            <kbd className="px-1 py-0.5 rounded border border-border bg-background font-mono text-[10px]">Space</kbd> to select,{" "}
            <kbd className="px-1 py-0.5 rounded border border-border bg-background font-mono text-[10px]">Enter</kbd> to open
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={toggleAllCollapsed}
            className="h-6 px-2 text-xs gap-1 text-muted-foreground hover:text-foreground"
          >
            <ChevronsUpDown className="h-3.5 w-3.5" />
            {allCollapsed ? "Expand All" : "Collapse All"}
          </Button>
        </div>

        {/* Virtualized Scroll Viewport */}
        <div
          ref={scrollRef}
          tabIndex={0}
          onKeyDown={handleListKeyDown}
          aria-label="Search results"
          className="flex-1 overflow-y-auto"
        >
          <div
            style={{
              height: `${rowVirtualizer.getTotalSize()}px`,
              width: "100%",
              position: "relative",
            }}
          >
            {rowVirtualizer.getVirtualItems().map((vRow) => {
              const row = flatRows[vRow.index];
              if (!row) return null;
              const isFocused = focusedRowIndex === vRow.index;

              return (
                <div
                  key={row.id}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    height: `${vRow.size}px`,
                    transform: `translateY(${vRow.start}px)`,
                  }}
                >
                  {row.type === "section" && (
                    <div className="h-full flex items-center justify-between px-4 bg-muted/70 border-b border-border text-xs font-semibold text-foreground">
                      <span>{row.title}</span>
                      <span className="rounded-full bg-background border border-border px-2 py-0.5 text-[11px] font-mono tabular-nums text-muted-foreground">
                        {row.count.toLocaleString()}
                      </span>
                    </div>
                  )}

                  {row.type === "file" && (() => {
                    const { fileName, dirPath } = formatRelativePath(row.path, rootPath);
                    const selectedInFile = row.contentMatchIds.filter((id) =>
                      selectedMatches.has(id),
                    ).length;
                    const allSelected =
                      row.contentMatchIds.length > 0 &&
                      selectedInFile === row.contentMatchIds.length;
                    const someSelected = selectedInFile > 0 && !allSelected;

                    return (
                      <div
                        className={cn(
                          "group/file h-full flex items-center gap-2 px-3 bg-card/80 border-b border-border/60 hover:bg-accent/50 transition-colors",
                          isFocused && "ring-1 ring-inset ring-ring bg-accent/60",
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => toggleFileCollapse(row.id)}
                          aria-expanded={!row.isCollapsed}
                          aria-label={row.isCollapsed ? `Expand ${fileName}` : `Collapse ${fileName}`}
                          className="inline-flex items-center justify-center p-0.5 rounded text-muted-foreground hover:text-foreground"
                        >
                          {row.isCollapsed ? (
                            <ChevronRight className="h-4 w-4" />
                          ) : (
                            <ChevronDown className="h-4 w-4" />
                          )}
                        </button>

                        {row.contentMatchIds.length > 0 && (
                          <button
                            type="button"
                            role="checkbox"
                            aria-checked={
                              allSelected ? true : someSelected ? "mixed" : false
                            }
                            aria-label={`Select all matches in ${fileName}`}
                            onClick={() =>
                              onToggleFileSelection(row.contentMatchIds, !allSelected)
                            }
                            className={cn(
                              "h-4 w-4 rounded border flex items-center justify-center shrink-0 transition-colors",
                              allSelected || someSelected
                                ? "bg-primary border-primary text-primary-foreground"
                                : "border-border bg-background hover:border-primary/60",
                            )}
                          >
                            {allSelected && <Check className="h-3 w-3" />}
                            {someSelected && (
                              <span className="h-0.5 w-2 bg-primary-foreground rounded" />
                            )}
                          </button>
                        )}

                        {row.isFolder ? (
                          <Folder className="h-4 w-4 text-amber-500 shrink-0" />
                        ) : (
                          <FileText className="h-4 w-4 text-primary shrink-0" />
                        )}

                        <button
                          type="button"
                          onClick={() => toggleFileCollapse(row.id)}
                          className="flex items-baseline gap-2 min-w-0 flex-1 text-left"
                        >
                          <span className="text-xs font-semibold text-foreground truncate">
                            {fileName}
                          </span>
                          {dirPath && (
                            <span className="text-[11px] text-muted-foreground truncate">
                              {dirPath}
                            </span>
                          )}
                        </button>

                        <span className="text-[11px] font-mono tabular-nums text-muted-foreground bg-muted px-1.5 py-0.5 rounded shrink-0">
                          {row.matchCount}
                        </span>

                        <div className="flex items-center gap-0.5 opacity-0 group-hover/file:opacity-100 hover-none:opacity-100 group-focus-within/file:opacity-100 transition-opacity shrink-0">
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <button
                                type="button"
                                onClick={() => openPath(row.path).catch(() => {})}
                                aria-label={`Open ${fileName}`}
                                className="inline-flex items-center justify-center p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                              </button>
                            </TooltipTrigger>
                            <TooltipContent>Open file</TooltipContent>
                          </Tooltip>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <button
                                type="button"
                                onClick={() => revealItemInDir(row.path).catch(() => {})}
                                aria-label={`Reveal ${fileName} in folder`}
                                className="inline-flex items-center justify-center p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted"
                              >
                                <FolderOpen className="h-3.5 w-3.5" />
                              </button>
                            </TooltipTrigger>
                            <TooltipContent>Reveal in folder</TooltipContent>
                          </Tooltip>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <button
                                type="button"
                                onClick={() => handleCopyPath(row.path)}
                                aria-label={`Copy path for ${fileName}`}
                                className="inline-flex items-center justify-center p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted"
                              >
                                {copiedPath === row.path ? (
                                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </TooltipTrigger>
                            <TooltipContent>Copy path</TooltipContent>
                          </Tooltip>
                        </div>
                      </div>
                    );
                  })()}

                  {row.type === "match" && (() => {
                    const m = row.match;
                    const isContent = m.source === "content";
                    const isSelected = selectedMatches.has(row.matchId);
                    const idx = m.matchIndexUtf16 ?? m.matchIndex;
                    const len = m.lengthUtf16 ?? m.length;
                    const before = m.content.slice(0, idx);
                    const matched = m.content.slice(idx, idx + len);
                    const after = m.content.slice(idx + len);

                    return (
                      <div
                        role={isContent ? "checkbox" : undefined}
                        aria-checked={isContent ? isSelected : undefined}
                        onClick={() => {
                          setFocusedRowIndex(vRow.index);
                          if (isContent) onToggleMatch(row.matchId);
                        }}
                        className={cn(
                          "h-full flex items-center gap-2.5 pl-9 pr-4 border-b border-border/30 font-mono text-xs transition-colors",
                          isContent ? "cursor-pointer" : "cursor-default opacity-85",
                          isSelected
                            ? "bg-primary/10"
                            : "bg-background hover:bg-muted/50",
                          isFocused && "ring-1 ring-inset ring-ring",
                        )}
                      >
                        {isContent ? (
                          <span
                            className={cn(
                              "h-3.5 w-3.5 rounded border flex items-center justify-center shrink-0",
                              isSelected
                                ? "bg-primary border-primary text-primary-foreground"
                                : "border-border bg-card",
                            )}
                          >
                            {isSelected && <Check className="h-2.5 w-2.5" />}
                          </span>
                        ) : (
                          <span className="h-3.5 w-3.5 shrink-0" />
                        )}

                        {isContent ? (
                          <span className="w-10 text-right text-[11px] text-muted-foreground tabular-nums shrink-0 select-none">
                            {m.line}
                          </span>
                        ) : (
                          <span className="w-10 text-center text-[10px] font-sans font-semibold uppercase rounded bg-muted text-muted-foreground px-1 py-0.5 shrink-0">
                            {m.source === "folder" ? "DIR" : "FILE"}
                          </span>
                        )}

                        <div className="truncate flex-1 text-foreground">
                          <span className="text-muted-foreground">{before}</span>
                          <mark
                            className={cn(
                              "rounded px-0.5 font-semibold",
                              isContent && replaceQuery === ""
                                ? "bg-destructive/20 text-destructive line-through"
                                : "bg-amber-400/35 dark:bg-amber-500/30 text-foreground",
                            )}
                          >
                            {matched}
                          </mark>
                          {isContent && replaceQuery !== "" && (
                            <span className="ml-0.5 rounded px-0.5 bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 font-semibold">
                              {replaceQuery}
                            </span>
                          )}
                          <span className="text-muted-foreground">{after}</span>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </TooltipProvider>
  );
};
