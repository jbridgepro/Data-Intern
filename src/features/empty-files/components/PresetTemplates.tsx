/**
 * File: src/features/empty-files/components/PresetTemplates.tsx
 *
 * Predefined preset templates for common file creation patterns
 */

import { FileConfig } from "../utils/fileGenerator";
import { FileText, Code, Image, FileSpreadsheet, File, Database } from "lucide-react";
import { PresetTemplatePicker } from "@/components/common/PresetTemplatePicker";

export interface FilePresetTemplate {
  name: string;
  description: string;
  icon: any;
  config: Partial<FileConfig>;
}

export const FILE_PRESET_TEMPLATES: FilePresetTemplate[] = [
  {
    name: "Documentation Set",
    description: "README, LICENSE, CHANGELOG, and CONTRIBUTING files",
    icon: FileText,
    config: {
      creationMode: "list",
      fileList: "README.md, LICENSE.md, CHANGELOG.md, CONTRIBUTING.md, CODE_OF_CONDUCT.md",
      useNumbering: false,
      extensions: ["md"],
    },
  },
  {
    name: "Web Components",
    description: "Numbered React component files",
    icon: Code,
    config: {
      creationMode: "pattern",
      baseName: "Component",
      count: 5,
      useNumbering: true,
      startNumber: 1,
      digitCount: 2,
      numberPosition: "suffix",
      separator: "",
      extensions: ["tsx"],
    },
  },
  {
    name: "Test Files",
    description: "Test files with .test extension",
    icon: FileText,
    config: {
      creationMode: "pattern",
      baseName: "test",
      count: 10,
      useNumbering: true,
      startNumber: 1,
      digitCount: 2,
      numberPosition: "suffix",
      separator: "_",
      extensions: ["test.ts"],
    },
  },
  {
    name: "Placeholder Images",
    description: "Numbered placeholder image files",
    icon: Image,
    config: {
      creationMode: "pattern",
      baseName: "placeholder",
      count: 20,
      useNumbering: true,
      startNumber: 1,
      digitCount: 3,
      numberPosition: "suffix",
      separator: "_",
      extensions: ["jpg"],
    },
  },
  {
    name: "Data CSV Files",
    description: "Timestamped CSV data files",
    icon: FileSpreadsheet,
    config: {
      creationMode: "pattern",
      baseName: "data",
      count: 1,
      useNumbering: false,
      useDate: true,
      dateFormat: "YYYY-MM-DD",
      datePosition: "suffix",
      separator: "_",
      extensions: ["csv"],
    },
  },
  {
    name: "Configuration Files",
    description: "Common config files for projects",
    icon: File,
    config: {
      creationMode: "list",
      fileList: ".env, .gitignore, .eslintrc, .prettierrc, tsconfig.json, package.json",
      useNumbering: false,
      extensions: ["json"],
    },
  },
  {
    name: "Database Scripts",
    description: "Numbered SQL migration scripts",
    icon: Database,
    config: {
      creationMode: "pattern",
      baseName: "migration",
      count: 5,
      useNumbering: true,
      startNumber: 1,
      digitCount: 3,
      numberPosition: "prefix",
      separator: "_",
      useDate: true,
      dateFormat: "YYYYMMDD",
      datePosition: "suffix",
      extensions: ["sql"],
    },
  },
  {
    name: "CSV Template: User-ID-Email",
    description: "CSV with columns: Username, UserID, Email",
    icon: FileSpreadsheet,
    config: {
      creationMode: "csv",
      extensions: ["txt"],
      csvDelimiter: "_",
      csvColumnOrder: ["Username", "UserID", "Email"],
      csvColumnConfig: {
        Username: { enabled: true, prefix: "", suffix: "" },
        UserID: { enabled: true, prefix: "ID", suffix: "" },
        Email: { enabled: true, prefix: "", suffix: "" },
      },
      csvRows: [],
      csvHeaders: [],
    },
  },
];

interface FilePresetTemplatesProps {
  onSelectPreset: (preset: FilePresetTemplate) => void;
}

export function FilePresetTemplates({ onSelectPreset }: FilePresetTemplatesProps) {
  return (
    <PresetTemplatePicker
      title="📄 Quick Start Templates"
      presets={FILE_PRESET_TEMPLATES}
      onSelectPreset={onSelectPreset}
    />
  );
}
