/**
 * File path: ./src/features/find-replace/components/FindToolbar.tsx
 *
 * Front-end: Toolbar for Find & Replace with live regex validation,
 * history dropdown (no stale closure), clear buttons, case-preserving replace,
 * gitignore/hidden-file toggles, ARIA pressed states, and semantic tokens.
 */

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  FolderSearch,
  Search,
  Replace,
  Settings2,
  Regex,
  CaseSensitive,
  WholeWord,
  FileText,
  File,
  Folder,
  History,
  X,
  Trash2,
  AlertTriangle,
  ALargeSmall,
} from "lucide-react";
import { Label } from "@/components/ui/label";
import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { cn } from "@/lib/utils";

interface FindToolbarProps {
  currentPath: string;
  onPathChange: (path: string) => void;
  onBrowse: () => void;
  recentPaths: string[];

  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  onSearch: (queryOverride?: string) => void;

  replaceQuery: string;
  onReplaceQueryChange: (q: string) => void;

  matchCase: boolean;
  onToggleMatchCase: () => void;
  useRegex: boolean;
  onToggleUseRegex: () => void;
  wholeWord: boolean;
  onToggleWholeWord: () => void;
  preserveCase: boolean;
  onTogglePreserveCase: () => void;

  includePattern: string;
  onIncludePatternChange: (val: string) => void;
  excludePattern: string;
  onExcludePatternChange: (val: string) => void;
  respectGitignore: boolean;
  onToggleRespectGitignore: () => void;
  includeHidden: boolean;
  onToggleIncludeHidden: () => void;

  target: "content" | "filename" | "folder" | "all";
  onTargetChange: (val: "content" | "filename" | "folder" | "all") => void;

  isSearching: boolean;

  searchHistory: string[];
  onClearSearchHistory: () => void;
}

export const FindToolbar = ({
  currentPath,
  onPathChange,
  onBrowse,
  recentPaths,
  searchQuery,
  onSearchQueryChange,
  onSearch,
  replaceQuery,
  onReplaceQueryChange,
  matchCase,
  onToggleMatchCase,
  useRegex,
  onToggleUseRegex,
  wholeWord,
  onToggleWholeWord,
  preserveCase,
  onTogglePreserveCase,
  includePattern,
  onIncludePatternChange,
  excludePattern,
  onExcludePatternChange,
  respectGitignore,
  onToggleRespectGitignore,
  includeHidden,
  onToggleIncludeHidden,
  target,
  onTargetChange,
  isSearching,
  searchHistory,
  onClearSearchHistory,
}: FindToolbarProps) => {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  const settingsRef = useRef<HTMLDivElement>(null);
  const historyRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Live regex syntax check when regex mode is enabled
  const regexError = useMemo(() => {
    if (!useRegex || !searchQuery) return null;
    try {
      new RegExp(searchQuery);
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : "Invalid regex";
    }
  }, [useRegex, searchQuery]);

  // Close popovers on outside click or Escape
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (settingsRef.current && !settingsRef.current.contains(event.target as Node)) {
        setShowAdvanced(false);
      }
      if (historyRef.current && !historyRef.current.contains(event.target as Node)) {
        setShowHistory(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowAdvanced(false);
        setShowHistory(false);
      }
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const handleHistorySelect = useCallback(
    (query: string) => {
      onSearchQueryChange(query);
      setShowHistory(false);
      onSearch(query);
    },
    [onSearchQueryChange, onSearch],
  );

  const activeFilterCount = [
    includePattern.trim(),
    excludePattern.trim(),
    !respectGitignore ? "no-gitignore" : "",
    includeHidden ? "hidden" : "",
  ].filter(Boolean).length;

  return (
    <div className="flex flex-col border-b border-border bg-card/60 backdrop-blur z-20 relative">
      {/* Row 1: Path & Recent Folders */}
      <div className="flex flex-wrap items-center gap-2.5 px-4 py-2.5 border-b border-border/60">
        <div className="relative flex-1 min-w-[240px] max-w-2xl">
          <FolderSearch className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={currentPath}
            onChange={(e) => onPathChange(e.target.value)}
            placeholder="Folder to search in..."
            aria-label="Folder to search in"
            className="pl-9 pr-10 pointer-coarse:pr-12 bg-background"
            disabled={isSearching}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="absolute right-1 top-1/2 -translate-y-1/2 h-7 w-7"
            onClick={onBrowse}
            disabled={isSearching}
            title="Browse for folder"
            aria-label="Browse for folder"
          >
            <Folder className="h-4 w-4 text-muted-foreground" />
          </Button>
        </div>

        {recentPaths.length > 0 && (
          <Select value="" onValueChange={onPathChange} disabled={isSearching}>
            <SelectTrigger className="w-[155px] h-9 text-xs bg-background" aria-label="Recent folders">
              <SelectValue placeholder="Recent folders..." />
            </SelectTrigger>
            <SelectContent>
              {recentPaths.map((p) => (
                <SelectItem key={p} value={p} className="text-xs">
                  <span className="truncate max-w-[240px] block" title={p}>
                    {p.split(/[/\\]/).pop() || p}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        <Select
          value={target}
          onValueChange={(v) =>
            onTargetChange(v as "content" | "filename" | "folder" | "all")
          }
          disabled={isSearching}
        >
          <SelectTrigger className="w-[150px] h-9 text-xs bg-background" aria-label="Search target">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">
              <span className="flex items-center gap-1.5">
                <Search className="h-3.5 w-3.5" /> All Targets
              </span>
            </SelectItem>
            <SelectItem value="content">
              <span className="flex items-center gap-1.5">
                <FileText className="h-3.5 w-3.5" /> File Contents
              </span>
            </SelectItem>
            <SelectItem value="filename">
              <span className="flex items-center gap-1.5">
                <File className="h-3.5 w-3.5" /> File Names
              </span>
            </SelectItem>
            <SelectItem value="folder">
              <span className="flex items-center gap-1.5">
                <Folder className="h-3.5 w-3.5" /> Folder Names
              </span>
            </SelectItem>
          </SelectContent>
        </Select>

        {/* Advanced Filters Popover */}
        <div ref={settingsRef} className="relative">
          <Button
            type="button"
            variant={activeFilterCount > 0 ? "secondary" : "outline"}
            size="sm"
            onClick={() => setShowAdvanced((v) => !v)}
            aria-expanded={showAdvanced}
            aria-haspopup="dialog"
            className="h-9 gap-1.5 text-xs"
          >
            <Settings2 className="h-3.5 w-3.5" />
            <span>Filters</span>
            {activeFilterCount > 0 && (
              <span className="rounded-full bg-primary text-primary-foreground px-1.5 py-0 text-[10px] font-semibold">
                {activeFilterCount}
              </span>
            )}
          </Button>

          {showAdvanced && (
            <div
              role="dialog"
              aria-label="File filter options"
              className="absolute right-0 top-full mt-1.5 w-80 rounded-xl border border-border bg-popover text-popover-foreground shadow-xl p-4 space-y-3.5 z-50"
            >
              <div className="space-y-1.5">
                <Label htmlFor="fr-include-pattern" className="text-xs">
                  Include patterns (comma-separated globs)
                </Label>
                <Input
                  id="fr-include-pattern"
                  value={includePattern}
                  onChange={(e) => onIncludePatternChange(e.target.value)}
                  placeholder="e.g. *.ts, *.tsx, src/**"
                  className="h-8 text-xs font-mono"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="fr-exclude-pattern" className="text-xs">
                  Exclude patterns (comma-separated globs)
                </Label>
                <Input
                  id="fr-exclude-pattern"
                  value={excludePattern}
                  onChange={(e) => onExcludePatternChange(e.target.value)}
                  placeholder="e.g. node_modules/**, dist/**, *.min.js"
                  className="h-8 text-xs font-mono"
                />
              </div>
              <div className="space-y-2 pt-1 border-t border-border">
                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={respectGitignore}
                    onChange={onToggleRespectGitignore}
                    className="rounded border-border"
                  />
                  <span>Respect .gitignore files</span>
                </label>
                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeHidden}
                    onChange={onToggleIncludeHidden}
                    className="rounded border-border"
                  />
                  <span>Include hidden files &amp; folders (still skips .git)</span>
                </label>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Row 2: Search & Replace Inputs */}
      <div className="grid grid-cols-1 md:pointer-fine:grid-cols-2 xl:grid-cols-2 gap-2.5 px-4 py-2.5">
        {/* Search Input + inline toggles */}
        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute left-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            ref={searchInputRef}
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !regexError) {
                e.preventDefault();
                onSearch();
              }
            }}
            placeholder="Find text or regex... (⌘F)"
            aria-label="Find query"
            aria-invalid={Boolean(regexError)}
            className={cn(
              "pl-9 pr-[156px] pointer-coarse:pr-60 bg-background font-mono text-sm",
              regexError && "border-destructive",
            )}
            disabled={isSearching}
          />

          <div className="absolute right-1.5 flex items-center gap-0.5">
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchQueryChange("")}
                aria-label="Clear search query"
                className="inline-flex items-center justify-center p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}

            {/* History dropdown trigger */}
            <div ref={historyRef} className="relative">
              <button
                type="button"
                onClick={() => setShowHistory((v) => !v)}
                aria-label="Search history"
                aria-expanded={showHistory}
                title="Recent searches"
                className={cn(
                  "inline-flex items-center justify-center p-1 rounded transition-colors",
                  showHistory
                    ? "bg-primary/15 text-primary"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted",
                )}
              >
                <History className="h-3.5 w-3.5" />
              </button>

              {showHistory && (
                <div className="absolute right-0 top-full mt-1.5 w-64 rounded-xl border border-border bg-popover text-popover-foreground shadow-xl p-1.5 z-50">
                  <div className="flex items-center justify-between px-2 py-1 border-b border-border mb-1">
                    <span className="text-[11px] font-medium text-muted-foreground">
                      Recent Searches
                    </span>
                    {searchHistory.length > 0 && (
                      <button
                        type="button"
                        onClick={onClearSearchHistory}
                        className="text-[11px] text-muted-foreground hover:text-destructive inline-flex items-center gap-1"
                      >
                        <Trash2 className="h-3 w-3" /> Clear
                      </button>
                    )}
                  </div>
                  {searchHistory.length === 0 ? (
                    <div className="px-2 py-3 text-xs text-muted-foreground text-center">
                      No recent searches
                    </div>
                  ) : (
                    <div className="max-h-48 overflow-y-auto space-y-0.5">
                      {searchHistory.map((item) => (
                        <button
                          key={item}
                          type="button"
                          onClick={() => handleHistorySelect(item)}
                          className="w-full text-left px-2 py-1.5 rounded-md text-xs font-mono truncate hover:bg-accent hover:text-accent-foreground"
                        >
                          {item}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={onToggleMatchCase}
              aria-pressed={matchCase}
              aria-label="Match Case"
              title="Match Case"
              className={cn(
                "inline-flex items-center justify-center p-1 rounded transition-colors",
                matchCase
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted",
              )}
            >
              <CaseSensitive className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onToggleWholeWord}
              aria-pressed={wholeWord}
              aria-label="Match Whole Word"
              title="Match Whole Word"
              className={cn(
                "inline-flex items-center justify-center p-1 rounded transition-colors",
                wholeWord
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted",
              )}
            >
              <WholeWord className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onToggleUseRegex}
              aria-pressed={useRegex}
              aria-label="Use Regular Expression"
              title="Use Regular Expression (supports $1, $2 capture groups)"
              className={cn(
                "inline-flex items-center justify-center p-1 rounded transition-colors",
                useRegex
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted",
              )}
            >
              <Regex className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Replace Input + Preserve Case toggle */}
        <div className="relative flex items-center">
          <Replace className="pointer-events-none absolute left-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            value={replaceQuery}
            onChange={(e) => onReplaceQueryChange(e.target.value)}
            placeholder={
              useRegex
                ? "Replace with... (supports $1, $2 — empty deletes)"
                : "Replace with... (leave empty to delete)"
            }
            aria-label="Replace with"
            className="pl-9 pr-16 pointer-coarse:pr-24 bg-background font-mono text-sm"
            disabled={isSearching}
          />
          <div className="absolute right-1.5 flex items-center gap-0.5">
            {replaceQuery && (
              <button
                type="button"
                onClick={() => onReplaceQueryChange("")}
                aria-label="Clear replace text"
                className="inline-flex items-center justify-center p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={onTogglePreserveCase}
              aria-pressed={preserveCase}
              aria-label="Preserve Case"
              title="Preserve Case (foo→bar, Foo→Bar, FOO→BAR)"
              className={cn(
                "inline-flex items-center justify-center p-1 rounded transition-colors",
                preserveCase
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted",
              )}
            >
              <ALargeSmall className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Inline regex syntax warning */}
      {regexError && (
        <div className="px-4 pb-2 flex items-center gap-1.5 text-xs text-destructive">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{regexError}</span>
        </div>
      )}
    </div>
  );
};
