"use client";

import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import type { ReactNode } from "react";
import { Plus, X } from "lucide-react";
import { InlineFormatField } from "@/app/components/common/inline-format-field";
import { Button } from "@/app/components/ui/button";
import { Input } from "@/app/components/ui/input";
import { plainInline } from "@/app/lib/survey/inline-format";
import type { Option } from "@/app/types/survey";
import {
  addOptionLines,
  createOption,
  removeOption,
  reorderOptions,
  updateOptionCapacity,
  updateOptionLabel,
} from "../helpers";
import { useTranslation } from "@/app/i18n/context";
import { SortableOptionRow } from "./sortable-option-row";
import { BulkOptionsDialog } from "./bulk-options-dialog";

interface OptionListEditorProps {
  label: string;
  options: Option[];
  onChange: (options: Option[]) => void;
  addLabel?: string;
  /** Default label prefix for newly added items (e.g. "Option", "Row"). */
  itemNoun?: string;
  /** Show a per-option quota input (single-select choices, #38). */
  showCapacity?: boolean;
  renderLeading?: (option: Option, index: number) => ReactNode;
  renderTrailing?: (option: Option, index: number) => ReactNode;
}

/**
 * Reusable editor for an ordered list of labelled options. Used for choice
 * options as well as grid rows and columns. Rows are reorderable by drag or
 * keyboard via their grip handle (#10); list order is the display order.
 */
export function OptionListEditor({
  label,
  options,
  onChange,
  addLabel,
  itemNoun,
  showCapacity = false,
  renderLeading,
  renderTrailing,
}: OptionListEditorProps) {
  const { t } = useTranslation();
  const noun = itemNoun ?? t("qedit.noun.option");
  const addText = addLabel ?? t("qedit.addOption");
  function handleAdd() {
    onChange([...options, createOption("")]);
  }
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  function handleDragEnd({ active, over }: DragEndEvent) {
    if (!over) return;
    const next = reorderOptions(options, String(active.id), String(over.id));
    if (next !== options) onChange(next);
  }

  return (
    <div className="grid gap-2">
      <span className="text-sm font-medium">{label}</span>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext items={options.map((o) => o.id)} strategy={verticalListSortingStrategy}>
          {options.map((option, index) => (
            <SortableOptionRow key={option.id} id={option.id} label={plainInline(option.label) || noun}>
              {renderLeading?.(option, index)}
              <InlineFormatField
                floating
                value={option.label}
                onChange={(next) => onChange(updateOptionLabel(options, option.id, next))}
              >
                <Input
                  value={option.label}
                  onChange={(e) => onChange(updateOptionLabel(options, option.id, e.target.value))}
                  placeholder={`${noun} ${index + 1}`}
                  aria-label={t("qedit.optionLabel", { noun })}
                />
              </InlineFormatField>
              {showCapacity && (
                <Input
                  type="number"
                  min={0}
                  className="w-24"
                  value={option.capacity ?? ""}
                  placeholder={t("qedit.limit")}
                  aria-label={t("qedit.capacityFor", { label: plainInline(option.label) || noun })}
                  onChange={(e) =>
                    onChange(
                      updateOptionCapacity(
                        options,
                        option.id,
                        e.target.value === "" ? null : Math.max(0, Number(e.target.value)),
                      ),
                    )
                  }
                />
              )}
              {renderTrailing?.(option, index)}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t("qedit.removeItem", { label: plainInline(option.label) || noun })}
                onClick={() => onChange(removeOption(options, option.id))}
                disabled={options.length <= 1}
              >
                <X className="size-4" />
              </Button>
            </SortableOptionRow>
          ))}
        </SortableContext>
      </DndContext>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" onClick={handleAdd}>
          <Plus className="size-4" />
          {addText}
        </Button>
        <BulkOptionsDialog onAdd={(text) => onChange(addOptionLines(options, text))} />
      </div>
    </div>
  );
}
