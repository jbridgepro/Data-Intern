/**
 * File path: ./src/features/find-replace/components/FindActions.tsx
 *
 * Front-end: Action bar for Find & Replace with honest progress indicator,
 * accurate post-search empty state, and semantic theme tokens.
 */

import { Button } from "@/components/ui/button";
import {
  Search,
  ReplaceAll,
  RefreshCw,
  X,
  CheckCircle,
  AlertCircle,
  Clock,
  CheckSquare,
  Square,
} from "lucide-react";
import { cn } from "@/lib/utils";

interface FindActionsProps {
  onFindAll: () => void;
  onReplaceAll: () => void;
  onReplaceSelected: () => void;
  onStop: () => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  resultCount: number;
  contentResultCount: number;
  selectedCount: number;
  fileCount: number;
  isSearching: boolean;
  hasSearched: boolean;
  statusMessage: string | null;
  searchDuration: number | null;
  scannedCount: number;
}

export const FindActions = ({
  onFindAll,
  onReplaceAll,
  onReplaceSelected,
  onStop,
  onSelectAll,
  onClearSelection,
  resultCount,
  contentResultCount,
  selectedCount,
  fileCount,
  isSearching,
  hasSearched,
  statusMessage,
  searchDuration,
  scannedCount,
}: FindActionsProps) => {
  const formatDuration = (ms: number): string => {
    if (ms < 1000) return `${ms}ms`;
    return `${(ms / 1000).toFixed(1)}s`;
  };

  return (
    <div className="border-t border-border bg-card/90 backdrop-blur z-10 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Left: Stats & Status */}
        <div className="flex items-center gap-3 text-sm flex-1 min-w-0">
          {isSearching ? (
            <div className="flex items-center gap-3 w-full max-w-md">
              <div className="flex items-center gap-2 text-muted-foreground whitespace-nowrap">
                <RefreshCw className="h-3.5 w-3.5 animate-spin text-primary" />
                <span>Searching...</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  ({scannedCount.toLocaleString()} scanned •{" "}
                  {resultCount.toLocaleString()} matches)
                </span>
              </div>
              <div className="h-1.5 flex-1 rounded-full bg-muted overflow-hidden">
                <div className="h-full w-1/3 bg-primary rounded-full animate-pulse" />
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2.5 flex-wrap">
              {resultCount > 0 ? (
                <>
                  <div className="flex items-center gap-1.5 text-sm">
                    <span className="font-semibold text-foreground tabular-nums">
                      {resultCount.toLocaleString()}
                    </span>
                    <span className="text-muted-foreground">
                      {resultCount === 1 ? "match" : "matches"} in
                    </span>
                    <span className="font-semibold text-foreground tabular-nums">
                      {fileCount.toLocaleString()}
                    </span>
                    <span className="text-muted-foreground">
                      {fileCount === 1 ? "item" : "items"}
                    </span>
                  </div>

                  {searchDuration != null && (
                    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground bg-muted rounded-full px-2 py-0.5 tabular-nums">
                      <Clock className="h-3 w-3" />
                      {formatDuration(searchDuration)}
                    </span>
                  )}

                  <span className="text-border">|</span>

                  {selectedCount > 0 && (
                    <>
                      <div className="flex items-center gap-1.5 text-xs">
                        <CheckSquare className="h-3.5 w-3.5 text-primary" />
                        <span className="font-semibold text-foreground tabular-nums">
                          {selectedCount}
                        </span>
                        <span className="text-muted-foreground">selected</span>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2 text-xs text-muted-foreground hover:text-foreground"
                        onClick={onClearSelection}
                      >
                        Clear
                      </Button>
                    </>
                  )}
                  {contentResultCount > 0 && selectedCount < contentResultCount && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-6 px-2 text-xs text-primary hover:bg-primary/10"
                      onClick={onSelectAll}
                    >
                      <Square className="h-3 w-3 mr-1" />
                      Select All Content
                    </Button>
                  )}
                </>
              ) : (
                <div className="text-muted-foreground text-xs">
                  {hasSearched
                    ? `No matches found (${scannedCount.toLocaleString()} files scanned)`
                    : "Ready to search"}
                </div>
              )}

              {statusMessage && !isSearching && statusMessage !== "Done." && (
                <div
                  className={cn(
                    "flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium",
                    statusMessage.includes("fail") || statusMessage.includes("Error")
                      ? "bg-destructive/15 text-destructive"
                      : statusMessage.includes("Done")
                        ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                        : "bg-primary/10 text-primary",
                  )}
                >
                  {statusMessage.includes("fail") ||
                  statusMessage.includes("Error") ? (
                    <AlertCircle className="h-3 w-3 shrink-0" />
                  ) : statusMessage.includes("Done") ? (
                    <CheckCircle className="h-3 w-3 shrink-0" />
                  ) : null}
                  <span className="truncate max-w-md">{statusMessage}</span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right: Action Buttons */}
        <div className="flex items-center gap-2 shrink-0">
          {isSearching ? (
            <Button
              type="button"
              variant="destructive"
              onClick={onStop}
              className="min-w-[100px]"
            >
              <X className="mr-1.5 h-4 w-4" />
              Stop
            </Button>
          ) : (
            <>
              <Button
                type="button"
                variant="secondary"
                onClick={onFindAll}
                className="min-w-[105px]"
              >
                <Search className="mr-1.5 h-4 w-4" />
                Find All
              </Button>

              <div className="h-7 w-px bg-border mx-0.5" />

              <Button
                type="button"
                variant="outline"
                onClick={onReplaceSelected}
                disabled={selectedCount === 0}
                className="min-w-[105px]"
              >
                Replace
                {selectedCount > 0 && (
                  <span className="ml-1.5 text-[11px] bg-primary/15 text-primary rounded-full px-1.5 py-0 tabular-nums">
                    {selectedCount}
                  </span>
                )}
              </Button>

              <Button
                type="button"
                onClick={onReplaceAll}
                disabled={contentResultCount === 0}
                className="min-w-[115px]"
              >
                <ReplaceAll className="mr-1.5 h-4 w-4" />
                Replace All
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
