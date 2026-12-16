/**
 * File path: src/features/sql-export-wizard/components/PresetDialog.tsx
 *
 * Accessible dialog for saving/editing/deleting export & import presets.
 * Fixes silent save failure by seeding a valid typed configuration marker
 * and eliminates blocking window.alert / window.confirm calls.
 */

import { useState, useEffect } from "react";
import { X, Save, Trash2, AlertCircle } from "lucide-react";
import { ExportTemplate, ImportTemplate } from "../types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface PresetDialogProps {
  type: "export" | "import";
  preset: ExportTemplate | ImportTemplate | null;
  onSave: (preset: ExportTemplate | ImportTemplate) => void;
  onDelete?: (presetId: string) => void;
  onClose: () => void;
}

export function PresetDialog({
  type,
  preset,
  onSave,
  onDelete,
  onClose,
}: PresetDialogProps) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (preset) {
      setName(preset.name);
      setDescription(preset.description || "");
    } else {
      setName("");
      setDescription("");
    }
    setError(null);
    setConfirmDelete(false);
  }, [preset]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const handleSave = () => {
    if (!name.trim()) {
      setError("Please enter a preset name.");
      return;
    }

    // Seed type-guard fields so ExportPanel ('format' in configuration) and
    // ImportPanel ('columnMapping' in configuration) accept new presets cleanly.
    const defaultConfiguration =
      type === "export" ? { format: "csv" } : { columnMapping: [] };

    const presetToSave = preset
      ? {
          ...preset,
          name: name.trim(),
          description: description.trim() || undefined,
          lastUsed: new Date(),
        }
      : {
          id: `preset-${Date.now()}`,
          name: name.trim(),
          description: description.trim() || undefined,
          createdAt: new Date(),
          lastUsed: new Date(),
          configuration: defaultConfiguration as unknown,
        };

    onSave(presetToSave as ExportTemplate | ImportTemplate);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="preset-dialog-title"
        onClick={(e) => e.stopPropagation()}
        className="bg-card text-card-foreground border border-border rounded-xl shadow-2xl max-w-md w-full"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-border">
          <h2
            id="preset-dialog-title"
            className="text-base font-semibold flex items-center gap-2"
          >
            <Save className="h-4 w-4 text-primary" />
            {preset ? "Edit" : "Save"} {type === "export" ? "Export" : "Import"} Preset
          </h2>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={onClose}
            aria-label="Close preset dialog"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="p-5 space-y-4">
          {error && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-lg bg-destructive/10 border border-destructive/30 px-3 py-2 text-xs text-destructive"
            >
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="preset-name">Preset Name *</Label>
            <Input
              id="preset-name"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (error) setError(null);
              }}
              placeholder={`My ${type === "export" ? "Export" : "Import"} Preset`}
              autoFocus
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="preset-description">Description (Optional)</Label>
            <textarea
              id="preset-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Add a description for this preset..."
              className="w-full p-2.5 border border-input rounded-md text-sm bg-background text-foreground resize-none min-h-[80px] focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </div>
        </div>

        <div className="flex items-center justify-between px-5 py-4 border-t border-border">
          <div>
            {preset && onDelete && (
              confirmDelete ? (
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    onClick={() => {
                      onDelete(preset.id);
                      onClose();
                    }}
                  >
                    Confirm Delete
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setConfirmDelete(false)}
                  >
                    Cancel
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setConfirmDelete(true)}
                  className="text-destructive hover:text-destructive"
                >
                  <Trash2 className="h-3.5 w-3.5 mr-1.5" />
                  Delete
                </Button>
              )
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="button" size="sm" onClick={handleSave}>
              <Save className="h-3.5 w-3.5 mr-1.5" />
              Save Preset
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
