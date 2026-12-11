/**
 * File path: src/components/common/PresetTemplatePicker.tsx
 *
 * Frontend: reusable preset template picker used across file/folder features.
 */

import type { LucideIcon } from "lucide-react";

export interface PresetTemplateItem {
  name: string;
  description: string;
  icon: LucideIcon;
}

interface PresetTemplatePickerProps<T extends PresetTemplateItem> {
  title: string;
  presets: T[];
  onSelectPreset: (preset: T) => void;
}

export function PresetTemplatePicker<T extends PresetTemplateItem>({
  title,
  presets,
  onSelectPreset,
}: PresetTemplatePickerProps<T>) {
  return (
    <div className="bg-slate-50 dark:bg-slate-800/50 rounded-lg p-4 space-y-3">
      <div className="flex items-center gap-2 mb-2">
        <span className="text-sm font-semibold text-slate-700 dark:text-slate-200">
          {title}
        </span>
      </div>
      <div className="grid grid-cols-1 gap-2">
        {presets.map((preset) => {
          const Icon = preset.icon;
          return (
            <button
              key={preset.name}
              type="button"
              onClick={() => onSelectPreset(preset)}
              className="w-full text-left p-3 bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-blue-500 dark:hover:border-blue-500 hover:shadow-sm transition-all"
            >
              <div className="flex items-start gap-3">
                <Icon className="h-5 w-5 text-blue-500 mt-0.5 flex-shrink-0" />
                <div className="flex-1 min-w-0">
                  <div className="font-medium text-slate-700 dark:text-slate-200 mb-1 text-sm">
                    {preset.name}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {preset.description}
                  </div>
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
