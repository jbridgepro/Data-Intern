import {
  type LucideIcon,
  ArrowRightLeft,
  Calculator,
  Database,
  Files,
  FileVideo,
  Mic,
  Wand2,
} from "lucide-react";

export type ToolCategory = "dev" | "utility" | "data";

export interface ToolMetadata {
  id: string;
  name: string;
  description: string;
  icon: LucideIcon;
  route: string;
  category: ToolCategory;
  keywords?: string[];
}

export const TOOL_CATEGORY_LABELS: Record<ToolCategory | "all", string> = {
  all: "All Tools",
  dev: "Developer",
  data: "Data & Files",
  utility: "Utilities",
};

export const toolsConfig: ToolMetadata[] = [
  {
    id: "sql-formatter",
    name: "SQL Formatter",
    description: "Build, validate, and beautify SQL queries across dialects.",
    icon: Database,
    route: "sql-formatter",
    category: "dev",
    keywords: ["sql", "query", "format", "beautify", "postgres", "mysql", "tsql"],
  },
  {
    id: "calculator",
    name: "Pro Calculator",
    description: "Scientific, engineering, finance, trades, and property calculators.",
    icon: Calculator,
    route: "calculator",
    category: "utility",
    keywords: ["math", "scientific", "loan", "finance", "ohm", "engineering"],
  },
  {
    id: "unit-converter",
    name: "Unit Converter",
    description: "Convert length, weight, temperature, volume, speed, time, and data.",
    icon: ArrowRightLeft,
    route: "unit-converter",
    category: "utility",
    keywords: ["units", "length", "weight", "temperature", "bytes", "volume"],
  },
  {
    id: "prompt-optimizer",
    name: "Prompt Optimizer",
    description: "Refine, structure, and iterate on prompts with AI and templates.",
    icon: Wand2,
    route: "prompt-optimizer",
    category: "dev",
    keywords: ["ai", "llm", "prompt", "templates", "rewrite"],
  },
  {
    id: "duplicate-finder",
    name: "Duplicate Finder",
    description: "Recursively detect exact duplicate files via SHA-256 and clean up safely.",
    icon: Files,
    route: "duplicate-finder",
    category: "data",
    keywords: ["dedupe", "hash", "sha256", "storage", "cleanup", "trash"],
  },
  {
    id: "audio-transcription",
    name: "Audio Transcription",
    description: "Record or upload audio and transcribe locally or via Groq Whisper.",
    icon: Mic,
    route: "audio-transcription",
    category: "utility",
    keywords: ["voice", "whisper", "speech", "audio", "srt", "transcript"],
  },
  {
    id: "file-converter",
    name: "File Converter",
    description: "Convert video, audio, images, documents, and spreadsheets with live estimates.",
    icon: FileVideo,
    route: "file-converter",
    category: "data",
    keywords: ["ffmpeg", "video", "audio", "image", "pdf", "csv", "xlsx", "convert"],
  },
];

export function getToolById(toolId?: string): ToolMetadata | undefined {
  if (!toolId) return undefined;
  return toolsConfig.find((tool) => tool.id === toolId);
}
