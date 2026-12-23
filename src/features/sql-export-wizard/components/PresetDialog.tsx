/**
 * File path: src/features/sql-export-wizard/components/PresetDialog.tsx
 *
 * Accessible dialog for saving/editing export & import presets.
 * Fixes silent save failure by seeding a valid typed configuration marker
 * and eliminates blocking window.alert / window.confirm calls.
 */

import { useRef, useState, type FormEvent } from "react";
import { Save } from "lucide-react";
import { ExportTemplate, ImportTemplate } from "../types";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, focusFirstInvalid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

interface PresetDialogProps {
  type: "export" | "import";
  preset: ExportTemplate | ImportTemplate | null;
  onSave: (preset: ExportTemplate | ImportTemplate) => void;
  onClose: () => void;
}

export function PresetDialog({
  type,
  preset,
  onSave,
  onClose,
}: PresetDialogProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const [name, setName] = useState(preset?.name ?? "");
  const [description, setDescription] = useState(preset?.description ?? "");
  const [error, setError] = useState<string | null>(null);

  const handleSave = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Enter a preset name.");
      focusFirstInvalid(formRef.current);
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
    <Dialog
      title={
        <>
          <Save className="h-4 w-4 text-primary" />
          {preset ? "Edit" : "Save"} {type === "export" ? "Export" : "Import"}{" "}
          Preset
        </>
      }
      onClose={onClose}
      closeOnBackdrop={false}
      className="max-w-md"
      footer={
        <>
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="preset-form" size="sm">
            Save Preset
          </Button>
        </>
      }
    >
      <form
        id="preset-form"
        ref={formRef}
        noValidate
        onSubmit={handleSave}
        className="space-y-4"
      >
        <Field label="Preset Name" error={error}>
          {(control) => (
            <Input
              {...control}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setError(null);
              }}
              placeholder={`My ${type === "export" ? "Export" : "Import"} Preset`}
            />
          )}
        </Field>
        <Field label="Description (optional)">
          {(control) => (
            <textarea
              {...control}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="min-h-[80px] w-full resize-none rounded-md border border-input bg-background p-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
            />
          )}
        </Field>
      </form>
    </Dialog>
  );
}
