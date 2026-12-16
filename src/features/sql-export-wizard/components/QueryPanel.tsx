/**
 * File path: src/features/sql-export-wizard/components/QueryPanel.tsx
 *
 * Live SQL Query Workbench:
 * - Real multi-DB execution via Rust `execute_sql_query`
 * - Vertical editor-top / results-bottom layout for wide result sets
 * - Read-Only safety toggle, destructive-statement confirmation guard, row limit
 * - Inline Format SQL (using `sql-formatter`), Query History drawer, dialect-aware defaults
 * - Scoped Cmd/Ctrl+Enter execution on the editor textarea
 */

import { useState, useEffect, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { format as formatSql } from "sql-formatter";
import {
  Play,
  Wand2,
  ShieldCheck,
  ShieldAlert,
  History,
  Trash2,
  Clock,
  AlertCircle,
  CheckCircle2,
  X,
} from "lucide-react";
import { DatabaseConnection, ServerType } from "../types";
import { buildConnectionParams } from "../utils/databaseConnection";
import { ResultsGrid } from "./ResultsGrid";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface QueryPanelProps {
  connection: DatabaseConnection | null;
  selectedDatabase: string;
}

interface QueryExecutionResult {
  columns: string[];
  rows: Record<string, unknown>[];
  durationMs: number;
  rowsAffected: number;
  truncated: boolean;
}

interface QueryHistoryEntry {
  id: string;
  sql: string;
  timestamp: string;
  durationMs: number;
  rowCount: number;
}

const HISTORY_STORAGE_KEY = "sql-wizard-query-history";

function getDefaultSqlForDialect(serverType?: ServerType): string {
  switch (serverType) {
    case "mssql":
    case "azure-sql":
      return "SELECT TOP 50 * FROM sys.tables;";
    case "postgresql":
      return "SELECT table_schema, table_name\nFROM information_schema.tables\nWHERE table_schema NOT IN ('pg_catalog', 'information_schema')\nLIMIT 50;";
    case "mysql":
      return "SHOW TABLES;";
    case "sqlite":
      return "SELECT name, type FROM sqlite_master WHERE type IN ('table', 'view') ORDER BY name LIMIT 50;";
    default:
      return "SELECT 1 AS status;";
  }
}

function getFormatterLanguage(serverType?: ServerType): "tsql" | "postgresql" | "mysql" | "sqlite" | "sql" {
  switch (serverType) {
    case "mssql":
    case "azure-sql":
      return "tsql";
    case "postgresql":
      return "postgresql";
    case "mysql":
      return "mysql";
    case "sqlite":
      return "sqlite";
    default:
      return "sql";
  }
}

function isDestructiveSql(sql: string): boolean {
  return /\b(DROP|TRUNCATE)\b/i.test(sql) ||
    (/\b(DELETE|UPDATE)\b/i.test(sql) && !/\bWHERE\b/i.test(sql));
}

export function QueryPanel({ connection, selectedDatabase }: QueryPanelProps) {
  const [sql, setSql] = useState<string>(() =>
    getDefaultSqlForDialect(connection?.serverType),
  );
  const [readOnly, setReadOnly] = useState(true);
  const [maxRows, setMaxRows] = useState<string>("1000");
  const [isRunning, setIsRunning] = useState(false);
  const [result, setResult] = useState<QueryExecutionResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [pendingDestructive, setPendingDestructive] = useState(false);

  const [history, setHistory] = useState<QueryHistoryEntry[]>(() => {
    try {
      const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as QueryHistoryEntry[]) : [];
    } catch {
      return [];
    }
  });

  // Update starter SQL when switching DB engine if user hasn't modified query
  useEffect(() => {
    setSql((prev) => {
      const defaults = [
        getDefaultSqlForDialect("mssql"),
        getDefaultSqlForDialect("postgresql"),
        getDefaultSqlForDialect("mysql"),
        getDefaultSqlForDialect("sqlite"),
        getDefaultSqlForDialect(undefined),
      ];
      if (!prev.trim() || defaults.includes(prev)) {
        return getDefaultSqlForDialect(connection?.serverType);
      }
      return prev;
    });
  }, [connection?.serverType]);

  const executeQueryNow = useCallback(async () => {
    if (!connection) {
      setError("Connect to a database first.");
      return;
    }
    const trimmed = sql.trim();
    if (!trimmed) {
      setError("Enter a SQL query to run.");
      return;
    }

    setPendingDestructive(false);
    setIsRunning(true);
    setError(null);

    try {
      const res = await invoke<QueryExecutionResult>("execute_sql_query", {
        params: buildConnectionParams(connection, selectedDatabase || undefined),
        sql: trimmed,
        maxRows: parseInt(maxRows, 10) || 1000,
        readOnly,
      });
      setResult(res);

      const entry: QueryHistoryEntry = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        sql: trimmed,
        timestamp: new Date().toLocaleTimeString(),
        durationMs: res.durationMs,
        rowCount: res.rows.length || res.rowsAffected,
      };
      setHistory((prev) => {
        const next = [entry, ...prev.filter((h) => h.sql !== trimmed)].slice(0, 30);
        try {
          localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsRunning(false);
    }
  }, [connection, selectedDatabase, sql, maxRows, readOnly]);

  const handleRunClick = useCallback(() => {
    if (!readOnly && isDestructiveSql(sql)) {
      setPendingDestructive(true);
      return;
    }
    executeQueryNow();
  }, [readOnly, sql, executeQueryNow]);

  const handleFormatSql = () => {
    try {
      const formatted = formatSql(sql, {
        language: getFormatterLanguage(connection?.serverType),
        keywordCase: "upper",
      });
      setSql(formatted);
    } catch (err) {
      setError(
        `SQL format failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };

  return (
    <div className="flex flex-col h-full min-h-[520px] rounded-xl border border-border bg-card text-card-foreground shadow-sm overflow-hidden relative">
      {/* Workbench Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-border bg-muted/30 shrink-0">
        <div className="flex items-center gap-2 flex-wrap">
          <Button
            type="button"
            size="sm"
            onClick={handleRunClick}
            disabled={!connection || isRunning}
            className="h-8 gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white"
          >
            <Play className="h-3.5 w-3.5" />
            {isRunning ? "Running..." : "Run Query"}
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleFormatSql}
            className="h-8 gap-1.5 text-xs"
            title="Format SQL"
          >
            <Wand2 className="h-3.5 w-3.5" />
            Format
          </Button>

          <Button
            type="button"
            variant={readOnly ? "secondary" : "destructive"}
            size="sm"
            onClick={() => setReadOnly((v) => !v)}
            aria-pressed={readOnly}
            className="h-8 gap-1.5 text-xs"
            title={
              readOnly
                ? "Read-Only mode blocks INSERT/UPDATE/DELETE/DROP"
                : "Write mode enabled — mutating queries allowed"
            }
          >
            {readOnly ? (
              <>
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                Read-Only
              </>
            ) : (
              <>
                <ShieldAlert className="h-3.5 w-3.5" />
                Write Enabled
              </>
            )}
          </Button>
        </div>

        <div className="flex items-center gap-2">
          <Select value={maxRows} onValueChange={setMaxRows}>
            <SelectTrigger className="h-8 w-[120px] text-xs bg-background" aria-label="Max rows">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="100">Limit 100</SelectItem>
              <SelectItem value="500">Limit 500</SelectItem>
              <SelectItem value="1000">Limit 1,000</SelectItem>
              <SelectItem value="5000">Limit 5,000</SelectItem>
              <SelectItem value="10000">Limit 10,000</SelectItem>
            </SelectContent>
          </Select>

          <Button
            type="button"
            variant={showHistory ? "secondary" : "outline"}
            size="sm"
            onClick={() => setShowHistory((v) => !v)}
            className="h-8 gap-1.5 text-xs"
          >
            <History className="h-3.5 w-3.5" />
            History ({history.length})
          </Button>
        </div>
      </div>

      {/* Query Editor (Top Pane) */}
      <div className="relative border-b border-border bg-background shrink-0">
        <textarea
          value={sql}
          onChange={(e) => setSql(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              handleRunClick();
            }
          }}
          placeholder="Write SQL query here... (⌘Enter / Ctrl+Enter to run)"
          aria-label="SQL query editor"
          spellCheck={false}
          className="w-full h-40 p-3 font-mono text-xs bg-background text-foreground resize-y min-h-[110px] max-h-[320px] focus:outline-none"
        />
        <div className="flex items-center justify-between px-3 py-1 border-t border-border/60 bg-muted/20 text-[11px] text-muted-foreground">
          <span>
            Press <kbd className="px-1 py-0.5 rounded border border-border bg-background font-mono text-[10px]">⌘/Ctrl + Enter</kbd> to execute
          </span>
          {result && (
            <span className="inline-flex items-center gap-2 font-mono">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
              {result.rows.length > 0
                ? `${result.rows.length.toLocaleString()} rows`
                : `${result.rowsAffected} row(s) affected`}
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3 w-3" />
                {result.durationMs}ms
              </span>
            </span>
          )}
        </div>
      </div>

      {/* Error Banner */}
      {error && (
        <div
          role="alert"
          className="flex items-start justify-between gap-2 px-3 py-2 bg-destructive/10 border-b border-destructive/30 text-xs text-destructive shrink-0"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span className="font-mono break-words">{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label="Dismiss query error"
            className="p-0.5 rounded hover:bg-destructive/15"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Results Area (Bottom Pane — full width for wide SQL tables) */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <div className="flex-1 min-w-0 min-h-0">
          {result ? (
            <ResultsGrid
              data={result.rows}
              columns={result.columns}
              truncated={result.truncated}
            />
          ) : (
            <div className="h-full flex flex-col items-center justify-center p-8 text-center text-xs text-muted-foreground">
              {connection
                ? "Run a query to inspect live database results."
                : "Select or create a database connection above to run SQL queries."}
            </div>
          )}
        </div>

        {/* Collapsible Query History Sidebar */}
        {showHistory && (
          <div className="w-72 border-l border-border bg-card flex flex-col shrink-0">
            <div className="flex items-center justify-between px-3 py-2 border-b border-border">
              <span className="text-xs font-semibold">Query History</span>
              {history.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setHistory([]);
                    localStorage.removeItem(HISTORY_STORAGE_KEY);
                  }}
                  className="text-[11px] text-muted-foreground hover:text-destructive inline-flex items-center gap-1"
                >
                  <Trash2 className="h-3 w-3" /> Clear
                </button>
              )}
            </div>
            <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
              {history.length === 0 ? (
                <p className="text-xs text-muted-foreground text-center py-6">
                  No queries run yet.
                </p>
              ) : (
                history.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSql(item.sql)}
                    className="w-full text-left p-2 rounded-lg border border-border bg-background hover:bg-accent/50 transition-colors space-y-1"
                  >
                    <p className="font-mono text-[11px] text-foreground line-clamp-2">
                      {item.sql}
                    </p>
                    <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                      <span>{item.timestamp}</span>
                      <span>
                        {item.rowCount} rows • {item.durationMs}ms
                      </span>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        )}
      </div>

      {/* Destructive Statement Guard Modal */}
      {pendingDestructive && (
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-xs z-50 flex items-center justify-center p-4"
          onClick={() => setPendingDestructive(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="destructive-sql-title"
            onClick={(e) => e.stopPropagation()}
            className="bg-card text-card-foreground border border-border rounded-xl shadow-2xl p-5 max-w-md w-full space-y-4"
          >
            <div className="flex items-center gap-2 text-destructive">
              <ShieldAlert className="h-5 w-5" />
              <h3 id="destructive-sql-title" className="text-base font-semibold">
                Potentially Destructive Query
              </h3>
            </div>
            <p className="text-xs text-muted-foreground">
              This statement contains a <code className="font-mono">DROP</code>,{" "}
              <code className="font-mono">TRUNCATE</code>, or unfiltered{" "}
              <code className="font-mono">DELETE/UPDATE</code> without a{" "}
              <code className="font-mono">WHERE</code> clause. Are you sure you want to execute it?
            </p>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setPendingDestructive(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={executeQueryNow}
              >
                Execute Anyway
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
