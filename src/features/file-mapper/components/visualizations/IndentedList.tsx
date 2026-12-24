/**
 * File: src/features/file-mapper/components/visualizations/IndentedList.tsx
 *
 * Frontend component for List View visualization (Table Format)
 * Displays file structure with sortable columns, expand/collapse folders,
 * and context menu (Copy Path, Reveal in Explorer)
 */

import React, { useState, useMemo, useEffect, useRef } from "react";
import { FileSystemNode, formatFileSize } from "../../utils/fileSystemScanner";
import { VisualizationConfig } from "../../types";
import { 
  ArrowUpDown, 
  ArrowUp, 
  ArrowDown, 
  File, 
  Folder, 
  FileText,
  ChevronRight,
  ChevronDown,
  Maximize2,
  Minimize2,
} from "lucide-react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { cn, rowHeight } from "@/lib/utils";
import { useTreeKeyboard } from "@/hooks/useTreeKeyboard";
import { MoreButton, revealPath, useNodeMenu } from "./NodeMenu";
import "./IndentedList.css";

/** Wrapper that applies indentation via CSS variable (no inline style). */
function IndentContent({
  depth,
  children,
  className,
}: {
  depth: number;
  children: React.ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current)
      ref.current.style.setProperty(
        "--indented-list-padding-left",
        `${depth * 20}px`
      );
  }, [depth]);
  return (
    <div ref={ref} className={cn("indented-list-row-content", className)}>
      {children}
    </div>
  );
}

interface IndentedListProps {
  data: FileSystemNode;
  config: VisualizationConfig;
}

type SortField = "name" | "size" | "type" | "date";
type SortDirection = "asc" | "desc";

interface FlatNode {
  node: FileSystemNode;
  depth: number;
}

export function IndentedList({ data, config }: IndentedListProps) {
  const [sortField, setSortField] = useState<SortField>("name");
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc");
  const parentRef = useRef<HTMLDivElement>(null);
  const { menu, openAt, openFrom } = useNodeMenu();

  /** Set of folder paths that are expanded (children visible). Root is always expanded implicitly. */
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(() => new Set([data.path]));

  // Keep root expanded when data changes (e.g. new scan)
  useEffect(() => {
    setExpandedPaths((prev) => {
      const next = new Set(prev);
      next.add(data.path);
      return next;
    });
  }, [data.path]);

  const toggleExpand = (path: string) => {
    setExpandedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  };

  const expandAll = () => {
    const allPaths = new Set<string>();
    const collect = (node: FileSystemNode) => {
      if (node.isDirectory && node.path) allPaths.add(node.path);
      node.children?.forEach(collect);
    };
    collect(data);
    setExpandedPaths(allPaths);
  };

  const collapseAll = () => {
    setExpandedPaths(new Set([data.path]));
  };

  // Sort nodes recursively (preserves tree structure, sorts within each level)
  const sortNodesRecursive = (nodes: FileSystemNode[]): FileSystemNode[] => {
    return [...nodes]
      .sort((a, b) => {
        let comparison = 0;
        switch (sortField) {
          case "name":
            comparison = a.name.localeCompare(b.name);
            break;
          case "size":
            comparison = (a.size || 0) - (b.size || 0);
            break;
          case "type":
            const extA = a.extension || (a.isDirectory ? "Folder" : "");
            const extB = b.extension || (b.isDirectory ? "Folder" : "");
            comparison = extA.localeCompare(extB);
            break;
          case "date":
            const dateA = a.modifiedDate ? new Date(a.modifiedDate).getTime() : 0;
            const dateB = b.modifiedDate ? new Date(b.modifiedDate).getTime() : 0;
            comparison = dateA - dateB;
            break;
        }
        return sortDirection === "asc" ? comparison : -comparison;
      })
      .map((node) => ({
        ...node,
        children: node.children ? sortNodesRecursive(node.children) : undefined,
      }));
  };

  // Flatten the tree, respecting expanded state (only include children of expanded folders)
  const sortedFlattenedNodes = useMemo(() => {
    const sortedData = {
      ...data,
      children: data.children ? sortNodesRecursive(data.children) : [],
    };
    const result: FlatNode[] = [];
    const traverse = (node: FileSystemNode, depth: number) => {
      result.push({ node, depth });
      const isExpanded = node.path === data.path || expandedPaths.has(node.path);
      if (node.isDirectory && node.children && isExpanded) {
        node.children.forEach((child) => traverse(child, depth + 1));
      }
    };
    traverse(sortedData, 0);
    return result;
  }, [data, sortField, sortDirection, expandedPaths]);

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection(prev => prev === "asc" ? "desc" : "asc");
    } else {
      setSortField(field);
      setSortDirection("asc");
    }
  };

  const virtualizer = useVirtualizer({
    count: sortedFlattenedNodes.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => rowHeight(37),
    overscan: 10,
    rangeExtractor: (range) => tree.rangeExtractor(range),
  });

  const tree = useTreeKeyboard({
    label: `Files in ${data.name}`,
    rows: sortedFlattenedNodes,
    getRow: ({ node, depth }: FlatNode) => ({
      key: node.path,
      label: node.name,
      level: depth,
      expandable: Boolean(node.isDirectory && node.children?.length),
      expanded: node.path === data.path || expandedPaths.has(node.path),
      alwaysOpen: node.path === data.path,
    }),
    rowHeight: rowHeight(37),
    scrollToIndex: (index) => virtualizer.scrollToIndex(index),
    onToggleExpand: (index) => toggleExpand(sortedFlattenedNodes[index].node.path),
    onOpen: (index) => revealPath(sortedFlattenedNodes[index].node.path),
    onMenu: (index, element) =>
      openFrom(element, sortedFlattenedNodes[index].node, parentRef.current),
  });

  const SortIcon = ({ field }: { field: SortField }) => {
    if (sortField !== field) return <ArrowUpDown className="h-3 w-3 opacity-30" />;
    return sortDirection === "asc" ? <ArrowUp className="h-3 w-3 text-blue-500" /> : <ArrowDown className="h-3 w-3 text-blue-500" />;
  };

  const formatDate = (date: Date | null | string) => {
    if (!date) return "-";
    return new Date(date).toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    });
  };

  return (
    <div className="h-full flex flex-col bg-white dark:bg-slate-900 rounded-lg shadow-sm border border-slate-200 dark:border-slate-800 overflow-hidden">
      {/* Table Header */}
      <div className="flex items-center px-4 py-3 bg-slate-50 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 uppercase tracking-wider sticky top-0 z-10">
        <div className="flex-1 flex items-center gap-2">
          <button
            className="flex items-center gap-2 hover:text-slate-700 dark:hover:text-slate-300 transition-colors"
            onClick={() => handleSort("name")}
          >
            <span>Name</span>
            <SortIcon field="name" />
          </button>
          <div className="flex items-center gap-1 ml-2 pl-2 border-l border-slate-200 dark:border-slate-700">
            <button
              onClick={expandAll}
              className="inline-flex items-center justify-center p-1 rounded hover:bg-slate-200/60 dark:hover:bg-slate-700/60 hover:text-slate-700 dark:hover:text-slate-300 transition-colors"
              title="Expand all folders"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={collapseAll}
              className="inline-flex items-center justify-center p-1 rounded hover:bg-slate-200/60 dark:hover:bg-slate-700/60 hover:text-slate-700 dark:hover:text-slate-300 transition-colors"
              title="Collapse all folders"
            >
              <Minimize2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
        
        {config.showFileSizes && (
            <button 
              className="w-32 flex items-center justify-end gap-2 hover:text-slate-700 dark:hover:text-slate-300 transition-colors"
              onClick={() => handleSort("size")}
            >
              <span>Size</span>
              <SortIcon field="size" />
            </button>
        )}
        
        <button 
          className="w-24 flex items-center gap-2 pl-4 hover:text-slate-700 dark:hover:text-slate-300 transition-colors"
          onClick={() => handleSort("type")}
        >
          <span>Type</span>
          <SortIcon field="type" />
        </button>
        
        <button 
          className="w-40 flex items-center gap-2 pl-4 hover:text-slate-700 dark:hover:text-slate-300 transition-colors"
          onClick={() => handleSort("date")}
        >
          <span>Date</span>
          <SortIcon field="date" />
        </button>
        {/* The width of the "more" button in each row */}
        <span className="w-6 shrink-0 pointer-coarse:w-11" />
      </div>

      {/* Table Body */}
      <div
        ref={parentRef}
        {...tree.treeProps}
        className="flex-1 overflow-auto custom-scrollbar"
      >
        <div
          role="presentation"
          className="relative w-full"
          style={{ height: virtualizer.getTotalSize() }}
        >
            {virtualizer.getVirtualItems().map(({ index, size, start }) => {
              const item = sortedFlattenedNodes[index];
              if (!item) return null;
              const isFolder = item.node.isDirectory;
              const hasChildren = isFolder && item.node.children && item.node.children.length > 0;
              const isExpanded = hasChildren && (item.node.path === data.path || expandedPaths.has(item.node.path));
              return (
            <div 
                key={item.node.path}
                {...tree.rowProps(index)}
                style={{ height: size, transform: `translateY(${start}px)` }}
                className="absolute inset-x-0 top-0 flex items-center px-4 border-b border-slate-100 dark:border-slate-800/50 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors text-sm group cursor-default"
                onClick={() => tree.activate(index)}
                onContextMenu={(e) => {
                  tree.activate(index);
                  openAt(e, item.node, parentRef.current);
                }}
            >
                {/* Name & Indentation (with expand/collapse for folders) */}
                <IndentContent depth={item.depth} className="flex-1 min-w-0 flex items-center gap-2">
                    {/* Expand/collapse chevron for folders */}
                    {isFolder ? (
                      <button
                        type="button"
                        onClick={() => hasChildren && toggleExpand(item.node.path)}
                        className={cn(
                          "shrink-0 flex items-center justify-center rounded hover:bg-slate-200/60 dark:hover:bg-slate-700/60 transition-colors",
                          !hasChildren && "invisible"
                        )}
                        tabIndex={-1}
                        aria-hidden
                        title={isExpanded ? "Collapse" : "Expand"}
                      >
                        {hasChildren ? (
                          isExpanded ? (
                            <ChevronDown className="h-4 w-4 text-slate-500" />
                          ) : (
                            <ChevronRight className="h-4 w-4 text-slate-500" />
                          )
                        ) : null}
                      </button>
                    ) : (
                      <span className="w-6 pointer-coarse:w-11 shrink-0" aria-hidden />
                    )}
                    {isFolder ? (
                      <Folder className={cn("h-4 w-4 shrink-0", isExpanded ? "text-blue-500" : "text-blue-400")} />
                    ) : (
                      item.node.extension === "pdf" ? (
                        <FileText className="h-4 w-4 text-red-500 shrink-0" />
                      ) : (
                        <File className="h-4 w-4 text-slate-400 shrink-0" />
                      )
                    )}
                    <span className={cn(
                        "truncate font-medium select-none",
                        isFolder ? "text-slate-700 dark:text-slate-200" : "text-slate-600 dark:text-slate-400"
                    )}>
                        {item.node.name}
                    </span>
                </IndentContent>

                {/* Size */}
                {config.showFileSizes && (
                    <div className="w-32 text-right font-mono text-xs text-slate-500 dark:text-slate-400 shrink-0 select-none">
                        {item.node.isDirectory ? "-" : formatFileSize(item.node.size)}
                    </div>
                )}

                {/* Type */}
                <div className="w-24 pl-4 text-xs text-slate-500 dark:text-slate-400 shrink-0 truncate select-none">
                    {item.node.isDirectory ? "Folder" : (item.node.extension || "File").toUpperCase()}
                </div>

                {/* Date */}
                <div className="w-40 pl-4 text-xs text-slate-500 dark:text-slate-400 shrink-0 flex items-center gap-2 select-none">
                    {formatDate(item.node.modifiedDate as any)}
                </div>
                <MoreButton
                  name={item.node.name}
                  inTree
                  onOpen={(element) => {
                    tree.activate(index);
                    openFrom(element, item.node, parentRef.current);
                  }}
                />
            </div>
            );
            })}
        </div>
      </div>
      
      {/* Footer Stats Summary */}
      <div className="px-4 py-2 bg-slate-50 dark:bg-slate-900/50 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-400 flex justify-between select-none">
         <span>{sortedFlattenedNodes.length} items shown</span>
         <span>Sorted by {sortField} ({sortDirection})</span>
      </div>

      {menu}
    </div>
  );
}
