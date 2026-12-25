/**
 * File path: src/features/sql-export-wizard/components/DatabaseExplorer.tsx
 *
 * Live Database Schema Explorer backed by Rust `get_database_schema`.
 * Features real table/column introspection, PK badges, recursive search,
 * refresh, inline paddingLeft (Tailwind v4 safe), and accessible tree roles.
 */

import { useState, useEffect, useCallback, useMemo } from "react";
import {
  ChevronRight,
  ChevronDown,
  Database,
  Table2,
  Columns3,
  KeyRound,
  RefreshCw,
  Search,
  AlertCircle,
  X,
} from "lucide-react";
import { DatabaseConnection, DatabaseTable } from "../types";
import { fetchDatabaseSchema } from "../utils/sqlAiService";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface DatabaseExplorerProps {
  connection: DatabaseConnection | null;
  selectedDatabase: string;
  selectedTable: { schema: string; name: string } | null;
  onTableSelect: (table: DatabaseTable) => void;
}

export function DatabaseExplorer({
  connection,
  selectedDatabase,
  selectedTable,
  onTableSelect,
}: DatabaseExplorerProps) {
  const [tables, setTables] = useState<DatabaseTable[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedSchemas, setExpandedSchemas] = useState<Set<string>>(new Set());
  const [expandedTables, setExpandedTables] = useState<Set<string>>(new Set());

  const loadSchema = useCallback(async () => {
    if (!connection) {
      setTables([]);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const resp = await fetchDatabaseSchema(
        connection,
        selectedDatabase || undefined,
      );
      const list = resp.tables || [];
      setTables(list);
      // Auto-expand first schema group
      if (list.length > 0) {
        setExpandedSchemas(new Set([list[0].schema || "main"]));
      }
    } catch (err: unknown) {
      setTables([]);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [connection, selectedDatabase]);

  useEffect(() => {
    loadSchema();
  }, [loadSchema]);

  const groupedBySchema = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const map = new Map<string, DatabaseTable[]>();

    for (const table of tables) {
      const matchesTable = !q || table.name.toLowerCase().includes(q);
      const matchingCols = q
        ? (table.columns || []).filter((c) => c.name.toLowerCase().includes(q))
        : table.columns || [];

      if (!matchesTable && matchingCols.length === 0) continue;

      const schemaName = table.schema || "default";
      if (!map.has(schemaName)) map.set(schemaName, []);
      map.get(schemaName)!.push(table);
    }
    return Array.from(map.entries());
  }, [tables, searchQuery]);

  const toggleSchema = (schema: string) => {
    setExpandedSchemas((prev) => {
      const next = new Set(prev);
      if (next.has(schema)) next.delete(schema);
      else next.add(schema);
      return next;
    });
  };

  const toggleTableExpand = (key: string) => {
    setExpandedTables((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <div className="flex flex-col h-full min-h-0 rounded-xl border border-border bg-card text-card-foreground shadow-sm overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2.5 border-b border-border bg-muted/30 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Database className="h-4 w-4 text-primary shrink-0" />
          <span className="text-xs font-semibold text-foreground truncate">
            {selectedDatabase || connection?.name || "Database Explorer"}
          </span>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={loadSchema}
          disabled={!connection || loading}
          className="h-7 w-7 text-muted-foreground hover:text-foreground"
          aria-label="Refresh schema"
          title="Refresh schema"
        >
          <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
        </Button>
      </div>

      {/* Search */}
      <div className="p-2 border-b border-border shrink-0">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter tables or columns..."
            aria-label="Filter tables or columns"
            className="h-8 pl-8 pr-7 text-xs bg-background"
            disabled={!connection}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="Clear filter"
              className="inline-flex items-center justify-center absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Tree Content */}
      <div
        role="tree"
        aria-label="Database objects"
        className="flex-1 overflow-y-auto p-1.5 space-y-0.5 text-xs"
      >
        {!connection ? (
          <div className="p-6 text-center text-muted-foreground">
            Connect to a database to browse schemas, tables, and columns.
          </div>
        ) : error ? (
          <div className="m-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-destructive space-y-1.5">
            <div className="flex items-center gap-1.5 font-medium">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>Schema load failed</span>
            </div>
            <p className="text-[11px] opacity-90 break-words">{error}</p>
          </div>
        ) : loading && tables.length === 0 ? (
          <div className="p-6 text-center text-muted-foreground">
            Loading schema...
          </div>
        ) : groupedBySchema.length === 0 ? (
          <div className="p-6 text-center text-muted-foreground">
            {searchQuery
              ? `No tables or columns match "${searchQuery}".`
              : "No tables found in this database."}
          </div>
        ) : (
          groupedBySchema.map(([schemaName, schemaTables]) => {
            const isSchemaExpanded =
              Boolean(searchQuery.trim()) || expandedSchemas.has(schemaName);
            return (
              <div key={schemaName} role="treeitem" aria-expanded={isSchemaExpanded}>
                <button
                  type="button"
                  onClick={() => toggleSchema(schemaName)}
                  className="flex w-full items-center gap-1.5 px-2 py-1.5 rounded-md text-left font-semibold text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors"
                >
                  {isSchemaExpanded ? (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span className="truncate flex-1">{schemaName}</span>
                  <span className="text-[10px] font-mono bg-muted px-1.5 py-0.5 rounded">
                    {schemaTables.length}
                  </span>
                </button>

                {isSchemaExpanded && (
                  <div role="group" className="space-y-0.5 mt-0.5">
                    {schemaTables.map((table) => {
                      const tableKey = `${schemaName}.${table.name}`;
                      const isTableExpanded =
                        Boolean(searchQuery.trim()) || expandedTables.has(tableKey);
                      const isSelected =
                        selectedTable?.name === table.name &&
                        selectedTable?.schema === table.schema;

                      return (
                        <div
                          key={tableKey}
                          role="treeitem"
                          aria-expanded={isTableExpanded}
                          aria-selected={isSelected}
                        >
                          <div
                            style={{ paddingLeft: 16 }}
                            className={cn(
                              "flex items-center gap-1 pr-2 py-1 rounded-md transition-colors",
                              isSelected
                                ? "bg-primary/15 text-primary font-medium"
                                : "hover:bg-muted/60 text-foreground",
                            )}
                          >
                            <button
                              type="button"
                              onClick={() => toggleTableExpand(tableKey)}
                              aria-label={
                                isTableExpanded
                                  ? `Collapse ${table.name}`
                                  : `Expand ${table.name}`
                              }
                              className="inline-flex items-center justify-center p-0.5 text-muted-foreground hover:text-foreground shrink-0"
                            >
                              {isTableExpanded ? (
                                <ChevronDown className="h-3 w-3" />
                              ) : (
                                <ChevronRight className="h-3 w-3" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => onTableSelect(table)}
                              className="flex items-center gap-1.5 flex-1 min-w-0 text-left py-0.5"
                            >
                              <Table2 className="h-3.5 w-3.5 text-primary shrink-0" />
                              <span className="truncate font-mono">{table.name}</span>
                              <span className="text-[10px] text-muted-foreground ml-auto shrink-0">
                                {table.columns?.length ?? 0}
                              </span>
                            </button>
                          </div>

                          {isTableExpanded && table.columns && table.columns.length > 0 && (
                            <div role="group" className="space-y-0.5 mt-0.5">
                              {table.columns.map((col) => (
                                <div
                                  key={col.name}
                                  style={{ paddingLeft: 38 }}
                                  className="flex items-center justify-between gap-2 pr-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground rounded"
                                >
                                  <span className="flex items-center gap-1.5 min-w-0 truncate">
                                    {col.isPrimaryKey ? (
                                      <KeyRound className="h-3 w-3 text-amber-500 shrink-0" />
                                    ) : (
                                      <Columns3 className="h-3 w-3 opacity-60 shrink-0" />
                                    )}
                                    <span className="truncate font-mono">{col.name}</span>
                                  </span>
                                  <span className="text-[10px] font-mono opacity-75 shrink-0">
                                    {col.dataType}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
