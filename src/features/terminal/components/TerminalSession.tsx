// File path: ./src/features/terminal/components/TerminalSession.tsx
// Front-end: Real interactive PTY terminal powered by @xterm/xterm + Rust portable-pty.

import { useEffect, useRef, useState, useCallback } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { WebLinksAddon } from "@xterm/addon-web-links";
import "@xterm/xterm/css/xterm.css";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  ChevronDown,
  ChevronUp,
  RotateCcw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { getTheme, toXtermTheme } from "../utils/terminalThemes";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export interface TerminalSessionProps {
  tabId: string;
  isActive: boolean;
  themeId: string;
  fontSize: number;
  scrollback: number;
  initialDirectory?: string;
  onCwdChange?: (cwd: string) => void;
  onStatusChange?: (status: "connecting" | "running" | "exited" | "error") => void;
}

export const TerminalSession = ({
  tabId,
  isActive,
  themeId,
  fontSize,
  scrollback,
  initialDirectory,
  onCwdChange,
  onStatusChange,
}: TerminalSessionProps) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const searchAddonRef = useRef<SearchAddon | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [status, setStatus] = useState<"connecting" | "running" | "exited" | "error">("connecting");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchCaseSensitive, setSearchCaseSensitive] = useState(false);
  const [searchRegex, setSearchRegex] = useState(false);
  const [restartNonce, setRestartNonce] = useState(0);

  const updateStatus = useCallback(
    (next: "connecting" | "running" | "exited" | "error") => {
      setStatus(next);
      onStatusChange?.(next);
    },
    [onStatusChange],
  );

  // Initialize xterm.js and attach to Rust portable-pty session
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    let unlistenOut: UnlistenFn | null = null;
    let unlistenExit: UnlistenFn | null = null;

    const theme = getTheme(themeId);
    const term = new XTerm({
      cursorBlink: true,
      fontSize,
      scrollback,
      fontFamily:
        '"JetBrains Mono", "SF Mono", Menlo, Monaco, Consolas, "Courier New", monospace',
      theme: toXtermTheme(theme),
      allowProposedApi: true,
    });

    const fitAddon = new FitAddon();
    const searchAddon = new SearchAddon();
    const webLinksAddon = new WebLinksAddon((_event, uri) => {
      openUrl(uri).catch(() => window.open(uri, "_blank", "noopener"));
    });

    term.loadAddon(fitAddon);
    term.loadAddon(searchAddon);
    term.loadAddon(webLinksAddon);
    term.open(container);

    termRef.current = term;
    fitAddonRef.current = fitAddon;
    searchAddonRef.current = searchAddon;

    const fitAndNotify = () => {
      if (disposed || !container.offsetWidth || !container.offsetHeight) return;
      try {
        fitAddon.fit();
        invoke("terminal_resize", {
          tabId,
          cols: term.cols,
          rows: term.rows,
        }).catch(() => {});
      } catch {
        // Ignore fit errors when hidden
      }
    };

    // Initial fit on next frame
    requestAnimationFrame(fitAndNotify);

    // Forward user input (including Ctrl+C, arrow keys, TUI keys) to PTY
    const dataDisposable = term.onData((data) => {
      invoke("terminal_write", { tabId, data }).catch(() => {});
    });

    const resizeDisposable = term.onResize(({ cols, rows }) => {
      invoke("terminal_resize", { tabId, cols, rows }).catch(() => {});
    });

    // ResizeObserver for container layout / split / sidebar resize
    const resizeObserver = new ResizeObserver(() => {
      fitAndNotify();
    });
    resizeObserver.observe(container);

    // Start PTY session in Rust
    const startSession = async () => {
      updateStatus("connecting");
      setErrorMessage(null);
      try {
        unlistenOut = await listen<string>(`terminal-output-${tabId}`, (event) => {
          if (!disposed) {
            term.write(event.payload);
          }
        });

        unlistenExit = await listen<boolean>(`terminal-exit-${tabId}`, () => {
          if (!disposed) {
            updateStatus("exited");
            term.writeln("\r\n\x1b[90m[Shell session exited]\x1b[0m");
          }
        });

        const resolvedCwd = await invoke<string>("terminal_create", {
          tabId,
          cwd: initialDirectory || null,
          cols: term.cols || 80,
          rows: term.rows || 24,
        });

        if (!disposed) {
          onCwdChange?.(resolvedCwd);
          updateStatus("running");
          fitAndNotify();
        }
      } catch (err) {
        if (!disposed) {
          const msg = err instanceof Error ? err.message : String(err);
          setErrorMessage(msg);
          updateStatus("error");
          term.writeln(`\x1b[31mFailed to start shell: ${msg}\x1b[0m`);
        }
      }
    };

    startSession();

    return () => {
      disposed = true;
      resizeObserver.disconnect();
      dataDisposable.dispose();
      resizeDisposable.dispose();
      unlistenOut?.();
      unlistenExit?.();
      invoke("terminal_kill", { tabId }).catch(() => {});
      term.dispose();
      termRef.current = null;
      fitAddonRef.current = null;
      searchAddonRef.current = null;
    };
    // Only recreate PTY when tabId or restartNonce changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabId, restartNonce]);

  // Live theme update without restarting PTY
  useEffect(() => {
    if (termRef.current) {
      termRef.current.options.theme = toXtermTheme(getTheme(themeId));
    }
  }, [themeId]);

  // Live font size & scrollback update without restarting PTY
  useEffect(() => {
    if (termRef.current) {
      termRef.current.options.fontSize = fontSize;
      termRef.current.options.scrollback = scrollback;
      if (isActive && fitAddonRef.current) {
        try {
          fitAddonRef.current.fit();
        } catch {
          // ignore
        }
      }
    }
  }, [fontSize, scrollback, isActive]);

  // Refit & focus when tab becomes active
  useEffect(() => {
    if (!isActive) return;
    const id = requestAnimationFrame(() => {
      try {
        fitAddonRef.current?.fit();
        termRef.current?.focus();
      } catch {
        // ignore
      }
    });
    return () => cancelAnimationFrame(id);
  }, [isActive]);

  // Keyboard shortcuts scoped to active terminal: Cmd/Ctrl+F (search), Cmd+K (clear)
  useEffect(() => {
    if (!isActive) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && !e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setSearchOpen(true);
        setTimeout(() => searchInputRef.current?.focus(), 0);
      } else if (e.metaKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        termRef.current?.clear();
      } else if (e.key === "Escape" && searchOpen) {
        setSearchOpen(false);
        searchAddonRef.current?.clearDecorations();
        termRef.current?.focus();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isActive, searchOpen]);

  const runSearch = useCallback(
    (direction: "next" | "prev") => {
      if (!searchAddonRef.current || !searchQuery) return;
      try {
        const opts = {
          caseSensitive: searchCaseSensitive,
          regex: searchRegex,
        };
        if (direction === "next") {
          searchAddonRef.current.findNext(searchQuery, opts);
        } else {
          searchAddonRef.current.findPrevious(searchQuery, opts);
        }
      } catch {
        // Invalid regex in search mode — safely ignored
      }
    },
    [searchQuery, searchCaseSensitive, searchRegex],
  );

  const theme = getTheme(themeId);

  return (
    <div
      className="relative flex flex-col h-full w-full overflow-hidden"
      style={{ backgroundColor: theme.colors.background }}
    >
      {/* Floating Search Bar */}
      {searchOpen && (
        <div
          role="search"
          aria-label="Search terminal output"
          className="absolute top-2.5 right-3 z-20 flex items-center gap-1.5 rounded-lg border border-border bg-popover/95 text-popover-foreground p-1.5 shadow-lg backdrop-blur-md"
        >
          <Search className="h-3.5 w-3.5 text-muted-foreground ml-1 shrink-0" />
          <Input
            ref={searchInputRef}
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              if (e.target.value && searchAddonRef.current) {
                try {
                  searchAddonRef.current.findNext(e.target.value, {
                    caseSensitive: searchCaseSensitive,
                    regex: searchRegex,
                  });
                } catch {
                  // ignore invalid regex while typing
                }
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                runSearch(e.shiftKey ? "prev" : "next");
              } else if (e.key === "Escape") {
                setSearchOpen(false);
                searchAddonRef.current?.clearDecorations();
                termRef.current?.focus();
              }
            }}
            placeholder="Find in terminal..."
            className="h-7 w-44 text-xs"
            aria-label="Search query"
          />
          <button
            type="button"
            onClick={() => setSearchCaseSensitive((v) => !v)}
            aria-pressed={searchCaseSensitive}
            title="Match Case"
            className={`px-1.5 py-0.5 text-[11px] font-mono rounded border transition-colors ${
              searchCaseSensitive
                ? "bg-primary text-primary-foreground border-primary"
                : "border-transparent text-muted-foreground hover:bg-muted"
            }`}
          >
            Aa
          </button>
          <button
            type="button"
            onClick={() => setSearchRegex((v) => !v)}
            aria-pressed={searchRegex}
            title="Use Regular Expression"
            className={`px-1.5 py-0.5 text-[11px] font-mono rounded border transition-colors ${
              searchRegex
                ? "bg-primary text-primary-foreground border-primary"
                : "border-transparent text-muted-foreground hover:bg-muted"
            }`}
          >
            .*
          </button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={() => runSearch("prev")}
            aria-label="Previous match"
            title="Previous match (Shift+Enter)"
          >
            <ChevronUp className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={() => runSearch("next")}
            aria-label="Next match"
            title="Next match (Enter)"
          >
            <ChevronDown className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={() => {
              setSearchOpen(false);
              searchAddonRef.current?.clearDecorations();
              termRef.current?.focus();
            }}
            aria-label="Close search"
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      )}

      {/* Exited / Error Banner */}
      {(status === "exited" || status === "error") && (
        <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-destructive/15 border-b border-destructive/30 text-xs text-foreground">
          <span>
            {status === "error"
              ? `Shell error: ${errorMessage || "Unable to start PTY"}`
              : "Shell session has exited."}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-6 text-xs gap-1"
            onClick={() => setRestartNonce((n) => n + 1)}
          >
            <RotateCcw className="h-3 w-3" />
            Restart Shell
          </Button>
        </div>
      )}

      {/* xterm.js Mount Container */}
      <div
        ref={containerRef}
        className="flex-1 min-h-0 w-full p-2 overflow-hidden"
      />

      {/* Minimal Bottom Action Strip */}
      <div className="flex items-center justify-between px-3 py-1 border-t border-border/60 bg-card/90 text-muted-foreground text-[11px] select-none shrink-0">
        <div className="flex items-center gap-2">
          <span
            className={`h-2 w-2 rounded-full ${
              status === "running"
                ? "bg-emerald-500"
                : status === "connecting"
                  ? "bg-amber-500 animate-pulse"
                  : "bg-destructive"
            }`}
          />
          <span className="capitalize">{status}</span>
          <span className="opacity-50">•</span>
          <span>PTY Login Shell</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setSearchOpen((v) => !v);
              setTimeout(() => searchInputRef.current?.focus(), 0);
            }}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-muted hover:text-foreground transition-colors"
            title="Search output (⌘F / Ctrl+F)"
          >
            <Search className="h-3 w-3" />
            <span>Find</span>
          </button>
          <button
            type="button"
            onClick={() => termRef.current?.clear()}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-muted hover:text-foreground transition-colors"
            title="Clear scrollback (⌘K)"
          >
            <Trash2 className="h-3 w-3" />
            <span>Clear</span>
          </button>
        </div>
      </div>
    </div>
  );
};
