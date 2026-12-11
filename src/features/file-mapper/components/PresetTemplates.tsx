/**
 * File: src/features/file-mapper/components/PresetTemplates.tsx
 *
 * Frontend component for preset templates
 */

import { VisualizationConfig, VisualizationStyle } from "../types";
import { FileText, BarChart3, Layers, List } from "lucide-react";
import { PresetTemplatePicker } from "@/components/common/PresetTemplatePicker";

interface PresetTemplate {
  name: string;
  description: string;
  icon: any;
  config: Partial<VisualizationConfig>;
  style: VisualizationStyle;
}

interface PresetTemplatesProps {
  onSelectPreset: (preset: PresetTemplate) => void;
}

const PRESETS: PresetTemplate[] = [
  {
    name: "Documentation Tree",
    description: "Tree View, Include files, Show sizes, Export as Markdown",
    icon: FileText,
    style: "tree",
    config: {
      showFileSizes: true,
      showFileCounts: true,
      lineStyle: "unicode",
      iconStyle: "emoji",
      maxDepth: 5,
    },
  },
  {
    name: "Project Overview",
    description: "Sunburst, Code files only, Color by file type",
    icon: BarChart3,
    style: "sunburst",
    config: {
      colorBy: "type",
      showFileSizes: true,
      maxDepth: 4,
    },
  },
  {
    name: "Storage Analysis",
    description: "Treemap, All files, Size heat map, Find large files",
    icon: Layers,
    style: "treemap",
    config: {
      colorBy: "size",
      showFileSizes: true,
      maxDepth: 5,
    },
  },
  {
    name: "Quick Structure",
    description: "Indented list, Folders only, Max 3 levels",
    icon: List,
    style: "indented",
    config: {
      showFileSizes: false,
      showFileCounts: false,
      maxDepth: 3,
    },
  },
];

export function PresetTemplates({ onSelectPreset }: PresetTemplatesProps) {
  return (
    <PresetTemplatePicker
      title="📚 Preset Templates"
      presets={PRESETS}
      onSelectPreset={onSelectPreset}
    />
  );
}
