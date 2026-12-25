/**
 * File: src/features/file-mapper/components/visualizations/SizeAnalysis.tsx
 *
 * Frontend component for Size Distribution Analysis (d3-free dashboard view).
 */

import { useMemo } from "react";
import { FileSystemNode } from "../../utils/fileSystemScanner";
import { VisualizationConfig } from "../../types";
import {
  formatFileSize,
  getTotalSize,
  getTotalFileCount,
  getTotalFolderCount
} from "../../utils/fileSystemScanner";
import {
    HardDrive,
    File,
    Folder,
    PieChart as PieIcon,
    BarChart3
} from "lucide-react";
import { MoreButton, useNodeMenu } from "./NodeMenu";

interface SizeAnalysisProps {
  data: FileSystemNode;
  config: VisualizationConfig;
}

const COLORS = [
  "#3b82f6", "#10b981", "#8b5cf6", "#f59e0b",
  "#ec4899", "#06b6d4", "#84cc16", "#6366f1",
];

interface RankedItem {
  name: string;
  path: string;
  size: number;
  sizeFormatted: string;
}

function RankedBarList({
  items,
  maxSize,
  openAt,
  openFrom,
}: {
  items: RankedItem[];
  maxSize: number;
} & Pick<ReturnType<typeof useNodeMenu>, "openAt" | "openFrom">) {
  return (
    <div className="space-y-2">
      {items.map((item, index) => {
        const widthPercent = maxSize > 0 ? Math.max(4, (item.size / maxSize) * 100) : 0;
        return (
          <div
            key={item.path}
            className="group cursor-context-menu"
            onContextMenu={(e) => openAt(e, item)}
          >
            <div className="flex items-center gap-1 text-xs mb-1">
              <span className="min-w-0 flex-1 truncate text-slate-600 dark:text-slate-300 pr-2">{item.name}</span>
              <span className="font-mono text-slate-500 shrink-0">{item.sizeFormatted}</span>
              <MoreButton name={item.name} onOpen={(element) => openFrom(element, item)} />
            </div>
            <div className="h-2 rounded-full bg-slate-200/60 dark:bg-slate-800/60 overflow-hidden">
              <div
                className="h-full rounded-full transition-all"
                style={{
                  width: `${widthPercent}%`,
                  backgroundColor: COLORS[index % COLORS.length],
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function SizeAnalysis({ data, config }: SizeAnalysisProps) {
  const { menu, openAt, openFrom } = useNodeMenu();

  const { fileTypeStats, topFiles, topFolders, summaryStats } = useMemo(() => {
     const stats: Record<string, { count: number; totalSize: number }> = {};
     const topFilesList: RankedItem[] = [];
     const topFoldersList: RankedItem[] = [];

     const totalSize = getTotalSize(data);
     const totalFiles = getTotalFileCount(data);
     const totalFolders = getTotalFolderCount(data);

     const processNode = (node: FileSystemNode) => {
        if (!node.isDirectory) {
            const ext = node.extension ? node.extension.toLowerCase() : "unknown";
            if (!stats[ext]) stats[ext] = { count: 0, totalSize: 0 };
            stats[ext].count++;
            stats[ext].totalSize += node.size;
            topFilesList.push({
              name: node.name,
              path: node.path,
              size: node.size,
              sizeFormatted: formatFileSize(node.size),
            });
        } else {
            const size = getTotalSize(node);
            topFoldersList.push({
              name: node.name,
              path: node.path,
              size,
              sizeFormatted: formatFileSize(size),
            });
            if (node.children) node.children.forEach(processNode);
        }
     };

     if (data.children) data.children.forEach(processNode);

     topFilesList.sort((a, b) => b.size - a.size);
     topFoldersList.sort((a, b) => b.size - a.size);

     const pieData = Object.entries(stats)
        .map(([name, s]) => ({ name: `.${name}`, value: s.totalSize, count: s.count }))
        .sort((a,b) => b.value - a.value)
        .slice(0, 8);

     return {
         fileTypeStats: pieData,
         topFiles: topFilesList.slice(0, 10),
         topFolders: topFoldersList.slice(0, 10),
         summaryStats: { totalSize, totalFiles, totalFolders }
     };
  }, [data]);

  const maxFileSize = topFiles[0]?.size ?? 0;
  const maxFolderSize = topFolders[0]?.size ?? 0;
  const typeTotal = fileTypeStats.reduce((sum, item) => sum + item.value, 0);

  return (
    <div className="h-full overflow-y-auto p-6 custom-scrollbar bg-slate-50/50 dark:bg-black/20">
      <div className="max-w-6xl mx-auto space-y-6 pb-10">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
             <div className="bg-white/60 dark:bg-slate-900/60 backdrop-blur-md border border-slate-200/60 dark:border-slate-800/60 rounded-xl p-5 shadow-sm flex items-center gap-4">
                <div className="p-3 bg-blue-500/10 rounded-lg"><HardDrive className="h-6 w-6 text-blue-600 dark:text-blue-400" /></div>
                <div>
                   <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Total Storage</p>
                   <h3 className="text-2xl font-bold text-slate-900 dark:text-slate-100 mt-0.5">{formatFileSize(summaryStats.totalSize)}</h3>
                </div>
             </div>
             <div className="bg-white/60 dark:bg-slate-900/60 backdrop-blur-md border border-slate-200/60 dark:border-slate-800/60 rounded-xl p-5 shadow-sm flex items-center gap-4">
                <div className="p-3 bg-emerald-500/10 rounded-lg"><File className="h-6 w-6 text-emerald-600 dark:text-emerald-400" /></div>
                <div>
                   <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Total Files</p>
                   <h3 className="text-2xl font-bold text-slate-900 dark:text-slate-100 mt-0.5">{summaryStats.totalFiles.toLocaleString()}</h3>
                </div>
             </div>
             <div className="bg-white/60 dark:bg-slate-900/60 backdrop-blur-md border border-slate-200/60 dark:border-slate-800/60 rounded-xl p-5 shadow-sm flex items-center gap-4">
                <div className="p-3 bg-violet-500/10 rounded-lg"><Folder className="h-6 w-6 text-violet-600 dark:text-violet-400" /></div>
                <div>
                   <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Folders</p>
                   <h3 className="text-2xl font-bold text-slate-900 dark:text-slate-100 mt-0.5">{summaryStats.totalFolders.toLocaleString()}</h3>
                </div>
             </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white/60 dark:bg-slate-900/60 backdrop-blur-md border border-slate-200/60 dark:border-slate-800/60 rounded-xl p-6 shadow-sm">
                <div className="flex items-center gap-2 mb-6">
                    <PieIcon className="h-5 w-5 text-slate-400" />
                    <h3 className="text-lg font-semibold text-slate-800 dark:text-slate-200">Storage Distribution</h3>
                </div>
                <div className="space-y-3">
                  {fileTypeStats.map((entry, index) => {
                    const pct = typeTotal > 0 ? (entry.value / typeTotal) * 100 : 0;
                    return (
                      <div key={entry.name}>
                        <div className="flex justify-between text-xs mb-1">
                          <span className="text-slate-600 dark:text-slate-300">{entry.name} ({entry.count})</span>
                          <span className="font-mono text-slate-500">{formatFileSize(entry.value)}</span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-200/60 dark:bg-slate-800/60 overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{ width: `${pct}%`, backgroundColor: COLORS[index % COLORS.length] }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
            </div>

            <div className="bg-white/60 dark:bg-slate-900/60 backdrop-blur-md border border-slate-200/60 dark:border-slate-800/60 rounded-xl p-6 shadow-sm">
                <div className="flex items-center gap-2 mb-6">
                    <BarChart3 className="h-5 w-5 text-slate-400" />
                    <h3 className="text-lg font-semibold text-slate-800 dark:text-slate-200">Largest Files</h3>
                </div>
                <RankedBarList items={topFiles} maxSize={maxFileSize} openAt={openAt} openFrom={openFrom} />
            </div>

            <div className="lg:col-span-2 bg-white/60 dark:bg-slate-900/60 backdrop-blur-md border border-slate-200/60 dark:border-slate-800/60 rounded-xl p-6 shadow-sm">
                <div className="flex items-center gap-2 mb-6">
                    <Folder className="h-5 w-5 text-slate-400" />
                    <h3 className="text-lg font-semibold text-slate-800 dark:text-slate-200">Largest Folders</h3>
                </div>
                <RankedBarList items={topFolders} maxSize={maxFolderSize} openAt={openAt} openFrom={openFrom} />
            </div>
        </div>
      </div>
      {menu}
    </div>
  );
}
