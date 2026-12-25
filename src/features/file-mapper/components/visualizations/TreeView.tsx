/**
 * File: src/features/file-mapper/components/visualizations/TreeView.tsx
 *
 * Frontend component for Tree View visualization
 * Displays hierarchical structure with ASCII/Unicode tree lines
 * Supports interactive expansion/collapse and context menu
 * Updated with Layout Match for File Copy Page (FileTree style)
 */

import React, { useState, useEffect, useRef } from "react";
import { FileSystemNode, moveNode, copyNode } from "../../utils/fileSystemScanner";
import { VisualizationConfig } from "../../types";
import { formatFileSize } from "../../utils/fileSystemScanner";
import { useVirtualizer } from '@tanstack/react-virtual';
import { useVirtualizedTree, getAllPaths as getAllPathsHelper, type FlatNode } from '../../hooks/useVirtualizedTree';
import { 
  Folder, 
  File, 
  ChevronRight, 
  ChevronDown, 
  Maximize2,
  Minimize2,
  GripVertical,
  FileText, Database, Image as ImageIcon, Music, Video, Component
} from "lucide-react";
import { rowHeight } from "@/lib/utils";
import { useTreeKeyboard } from "@/hooks/useTreeKeyboard";
import { MoreButton, revealPath, useNodeMenu } from "./NodeMenu";

function classNames(...classes: (string | undefined | null | false)[]) {
  return classes.filter(Boolean).join(" ");
}

interface TreeViewProps {
  data: FileSystemNode;
  config: VisualizationConfig;
  onRefresh?: () => void;
}

export function TreeView({ data, config, onRefresh }: TreeViewProps) {
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(new Set());
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [dragOverPath, setDragOverPath] = useState<string | null>(null);
  const parentRef = useRef<HTMLDivElement>(null);
  const { menu, openAt, openFrom } = useNodeMenu();

  // Flatten the tree for virtualization
  const flatNodes = useVirtualizedTree(data, expandedPaths);

  // Virtual scrolling configuration
  const virtualizer = useVirtualizer({
    count: flatNodes.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => rowHeight(36),
    overscan: 10, // Render 10 extra rows above/below viewport for smooth scrolling
    // Not CSS padding, which scrolling to a row would not count
    paddingStart: 8,
    paddingEnd: 8,
    rangeExtractor: (range) => tree.rangeExtractor(range),
  });

  const toggleSelect = (index: number) => {
    const { path } = flatNodes[index].node;
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  };

  const selectRange = (anchor: number, to: number, keepOthers = false) => {
    const range = flatNodes
      .slice(Math.min(anchor, to), Math.max(anchor, to) + 1)
      .map(({ node }) => node.path);
    setSelectedPaths((prev) => new Set(keepOthers ? [...prev, ...range] : range));
  };

  const tree = useTreeKeyboard({
    label: `Files in ${data.name}`,
    rows: flatNodes,
    getRow: ({ node, depth, hasChildren, isExpanded }: FlatNode) => ({
      key: node.path,
      label: node.name,
      level: depth,
      expandable: hasChildren,
      expanded: isExpanded,
    }),
    rowHeight: rowHeight(36),
    scrollToIndex: (index) => virtualizer.scrollToIndex(index),
    onToggleExpand: (index) => toggleExpand(flatNodes[index].node.path),
    onOpen: (index) => revealPath(flatNodes[index].node.path),
    onToggleSelect: toggleSelect,
    onSelectRange: (anchor, to) => selectRange(anchor, to),
    onSelectAll: () => setSelectedPaths(new Set(flatNodes.map(({ node }) => node.path))),
    onMenu: (index, element) => openFrom(element, flatNodes[index].node, parentRef.current),
  });

  // Initialize with all expanded when data changes (default behavior)
  useEffect(() => {
    setExpandedPaths(getAllPathsHelper(data));
  }, [data]);

  // Toggle expansion for a specific folder
  const toggleExpand = (path: string) => {
    const newExpanded = new Set(expandedPaths);
    if (newExpanded.has(path)) {
      newExpanded.delete(path);
    } else {
      newExpanded.add(path);
    }
    setExpandedPaths(newExpanded);
  };

  const handleExpandAll = () => {
    setExpandedPaths(getAllPathsHelper(data));
  };

  const handleCollapseAll = () => {
    // Only keep root expanded
    const rootPath = new Set<string>();
    if (data.isDirectory) rootPath.add(data.path);
    setExpandedPaths(rootPath);
  };

  const handleNodeClick = (e: React.MouseEvent, index: number) => {
    e.stopPropagation(); // Prevent parent click
    const addToSelection = e.metaKey || e.ctrlKey;

    if (e.shiftKey && addToSelection) {
      selectRange(tree.activeIndex, index, true);
    } else if (e.shiftKey) {
      tree.selectRange(index);
    } else if (addToSelection) {
      tree.toggleSelect(index);
    } else {
      setSelectedPaths(new Set([flatNodes[index].node.path]));
      tree.setAnchor(index);
    }
    tree.activate(index);
  };

  const handleDragStart = (e: React.DragEvent, index: number) => {
    e.stopPropagation();
    const { node } = flatNodes[index];
    
    let pathsToDrag = Array.from(selectedPaths);
    if (!selectedPaths.has(node.path)) {
      pathsToDrag = [node.path];
      setSelectedPaths(new Set<string>([node.path]));
      tree.setAnchor(index);
      tree.activate(index);
    }
    
    e.dataTransfer.setData("application/json", JSON.stringify(pathsToDrag));
    e.dataTransfer.effectAllowed = "copyMove";
  };

  const handleDragOver = (e: React.DragEvent, node: FileSystemNode) => {
    e.preventDefault(); // Allow drop
    e.stopPropagation();
    
    if (node.isDirectory) {
      setDragOverPath(node.path);
      e.dataTransfer.dropEffect = e.altKey ? "copy" : "move";
    } else {
      setDragOverPath(null);
    }
  };

  const handleDrop = async (e: React.DragEvent, targetNode: FileSystemNode) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverPath(null);

    if (!targetNode.isDirectory) return;

    const transferData = e.dataTransfer.getData("application/json");
    if (!transferData) return;

    const sourcePaths: string[] = JSON.parse(transferData);
    const isCopy = e.altKey;

    let modified = false;

    for (const sourcePath of sourcePaths) {
      if (targetNode.path.startsWith(sourcePath) && targetNode.path !== sourcePath) {
        console.warn("Cannot move folder into itself");
        continue;
      }
      
      const fileName = sourcePath.split(/[/\\]/).pop();
      const destPath = `${targetNode.path}/${fileName}`; 
      
      if (destPath === sourcePath) continue;

      try {
        if (isCopy) {
           const findNode = (n: FileSystemNode, p: string): FileSystemNode | null => {
              if (n.path === p) return n;
              if (n.children) {
                 for (const c of n.children) {
                   const res = findNode(c, p);
                   if (res) return res;
                 }
              }
              return null;
           };
           
           const nodeToCopy = findNode(data, sourcePath);
           const isDir = nodeToCopy?.isDirectory || false;
           await copyNode(sourcePath, destPath, isDir);
        } else {
           await moveNode(sourcePath, destPath);
        }
        modified = true;
      } catch (err) {
        console.error("File operation failed:", err);
      }
    }

    if (modified && onRefresh) {
      onRefresh();
    }
  };

  // Helper to determine icon (Visual Match)
  const getIcon = (node: FileSystemNode, isSelected: boolean) => {
    if (node.isDirectory)
        return <Folder className={classNames("h-4 w-4 shrink-0", isSelected ? "text-blue-500" : "text-blue-500/80")} />;

    const ext = node.extension;
    if (["png", "jpg", "jpeg", "gif", "svg"].includes(ext || ""))
        return <ImageIcon className="h-4 w-4 text-purple-500 shrink-0" />;
    if (["mp4", "mov", "avi"].includes(ext || ""))
        return <Video className="h-4 w-4 text-red-500 shrink-0" />;
    if (["mp3", "wav"].includes(ext || ""))
        return <Music className="h-4 w-4 text-pink-500 shrink-0" />;
    if (["json", "xml", "yaml", "sql"].includes(ext || ""))
        return <Database className="h-4 w-4 text-yellow-500 shrink-0" />;
    if (["js", "ts", "jsx", "tsx"].includes(ext || ""))
        return <Component className="h-4 w-4 text-blue-400 shrink-0" />;
    if (["txt", "md"].includes(ext || ""))
        return <FileText className="h-4 w-4 text-slate-500 shrink-0" />;

    return <File className={classNames("h-4 w-4 shrink-0", isSelected ? "text-slate-500" : "text-gray-400")} />;
  };

  // New virtualized rendering function for flat nodes
  const renderNodeVirtualized = (flatNode: FlatNode, index: number) => {
    const { node, depth, hasChildren, isExpanded } = flatNode;

    const isSelected = selectedPaths.has(node.path);
    const isDragOver = dragOverPath === node.path;

    const sizeInfo =
      config.showFileSizes && !node.isDirectory
        ? ` (${formatFileSize(node.size)})`
        : "";

    const countInfo =
      config.showFileCounts && node.isDirectory
        ? ` [${node.fileCount || 0}, ${node.folderCount || 0}]`
        : "";

    // Calculate indentation based on depth
    const indentPx = depth * 24; // 24px per level

    return (
      <div role="presentation" className="h-full font-sans text-sm">
        <div
          {...tree.rowProps(index)}
          aria-selected={isSelected}
          style={{ paddingLeft: `${indentPx}px` }}
          className={classNames(
            "flex h-full items-center px-2 rounded-sm cursor-pointer transition-colors group mx-1",
            isSelected
              ? "bg-blue-50 dark:bg-blue-900/20 border-l-2 border-blue-500 dark:border-blue-400 pl-[calc(0.5rem-2px)]"
              : isDragOver
                ? "bg-blue-50 dark:bg-blue-900/40 border-l-2 border-blue-400 border-dashed pl-[calc(0.5rem-2px)]"
                : "hover:bg-slate-100 dark:hover:bg-slate-800/50 border-l-2 border-transparent pl-[calc(0.5rem-2px)]"
          )}
          onClick={(e) => handleNodeClick(e, index)}
          onContextMenu={(e) => {
             handleNodeClick(e, index);
             openAt(e, node, parentRef.current);
          }}
          draggable
          onDragStart={(e) => handleDragStart(e, index)}
          onDragOver={(e) => handleDragOver(e, node)}
          onDrop={(e) => handleDrop(e, node)}
        >
          {/* Expand Toggle */}
          {node.isDirectory ? (
             <button
              type="button"
              tabIndex={-1}
              aria-hidden
              className={classNames(
                "inline-flex items-center justify-center hover:bg-slate-200 dark:hover:bg-slate-700 rounded shrink-0 transition-colors mr-1 cursor-pointer",
                !hasChildren && "opacity-50 pointer-events-none"
              )}
              onClick={(e) => {
                e.stopPropagation();
                toggleExpand(node.path);
                tree.activate(index);
              }}
            >
              {isExpanded ? (
                <ChevronDown className="h-4 w-4 text-slate-500" />
              ) : (
                <ChevronRight className="h-4 w-4 text-slate-500" />
              )}
            </button>
          ) : (
             <span className="w-6 pointer-coarse:w-11 shrink-0 mr-1" />
          )}

          {/* Icon */}
          <span className="mr-2">{getIcon(node, isSelected)}</span>

          {/* Name */}
          <span className={classNames(
            "truncate select-none",
            isSelected ? "text-slate-900 dark:text-slate-100 font-medium" : "text-slate-700 dark:text-slate-300"
          )}>
            {node.name}
          </span>

          {/* Info Badges */}
          <div className="ml-auto flex items-center gap-2 text-xs text-muted-foreground opacity-70">
              {sizeInfo}
              {countInfo}
          </div>
          <MoreButton
            name={node.name}
            inTree
            className="ml-1"
            onOpen={(element) => {
              tree.activate(index);
              openFrom(element, node, parentRef.current);
            }}
          />
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full bg-transparent rounded-lg overflow-hidden">
      {/* Visual Toolbar - Keeping this as it adds value over simple Copy Tree, 
          but matching styling to be integrated. */}
      {/* If strictly matching "Browser Directory" layout of copy move page, 
          Copy Move page doesn't have a mini toolbar INSIDE the tree (FileTree.tsx doesn't have one).
          However, File Mapper implies enhanced visualization. I will keep it but make it very subtle.
      */}
      <div className="flex items-center gap-2 p-2 border-b border-slate-200/50 dark:border-slate-800/50 bg-slate-50/50 dark:bg-slate-900/50 backdrop-blur-sm sticky top-0 z-10">
         <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider pl-1">Tree Navigation</div>
         <div className="ml-auto flex items-center gap-1">
            <button
              onClick={handleExpandAll}
              className="inline-flex items-center justify-center p-1.5 text-slate-500 hover:text-blue-600 hover:bg-white dark:hover:bg-slate-800 rounded transition"
              title="Expand All"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={handleCollapseAll}
              className="inline-flex items-center justify-center p-1.5 text-slate-500 hover:text-blue-600 hover:bg-white dark:hover:bg-slate-800 rounded transition"
              title="Collapse All"
            >
              <Minimize2 className="h-3.5 w-3.5" />
            </button>
         </div>
      </div>

      {/* Tree Content with Virtualization */}
      <div
        ref={parentRef}
        {...tree.treeProps}
        className="flex-1 overflow-auto px-2 custom-scrollbar"
      >
        <div
          role="presentation"
          style={{
            height: `${virtualizer.getTotalSize()}px`,
            width: '100%',
            position: 'relative',
          }}
        >
          {virtualizer.getVirtualItems().map((virtualRow) => {
            const flatNode = flatNodes[virtualRow.index];
            if (!flatNode) return null;

            return (
              <div
                key={flatNode.node.path}
                role="presentation"
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  height: `${virtualRow.size}px`,
                  transform: `translateY(${virtualRow.start}px)`,
                }}
              >
                {renderNodeVirtualized(flatNode, virtualRow.index)}
              </div>
            );
          })}
        </div>
      </div>

      {menu}
    </div>
  );
}
