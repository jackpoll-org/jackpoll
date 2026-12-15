"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Bold, Italic, Strikethrough } from "lucide-react";
import { InlineText } from "@/app/components/common/inline-text";
import { Button } from "@/app/components/ui/button";
import { useTranslation } from "@/app/i18n/context";
import { parseInline, type Mark } from "@/app/lib/survey/inline-format";
import { toggleMark } from "@/app/lib/survey/inline-toggle";
import { cn } from "@/lib/utils";

const BUTTONS = [
  { mark: "bold", icon: Bold, labelKey: "builder.format.bold" },
  { mark: "italic", icon: Italic, labelKey: "builder.format.italic" },
  { mark: "strike", icon: Strikethrough, labelKey: "builder.format.strikethrough" },
] as const;

const SHORTCUTS: Record<string, Mark | undefined> = { b: "bold", i: "italic" };

interface InlineFormatFieldProps {
  value: string;
  onChange: (value: string) => void;
  floating?: boolean;
  children: ReactNode;
}

export function InlineFormatField({ value, onChange, floating = false, children }: InlineFormatFieldProps) {
  const { t } = useTranslation();
  const wrapRef = useRef<HTMLDivElement>(null);
  const [selecting, setSelecting] = useState(false);
  const selection = useRef<{ text: string; start: number; end: number } | null>(null);

  useLayoutEffect(() => {
    const next = selection.current;
    if (next?.text !== value) return;
    selection.current = null;
    wrapRef.current?.querySelector("input")?.setSelectionRange(next.start, next.end);
  }, [value]);

  function toggle(mark: Mark) {
    const input = wrapRef.current?.querySelector("input");
    if (!input) return;
    input.focus();
    const next = toggleMark(value, { start: input.selectionStart ?? 0, end: input.selectionEnd ?? 0 }, mark);
    if (next.text === value) return;
    selection.current = next;
    onChange(next.text);
  }

  const preview = parseInline(value).some((s) => s.marks.length > 0) && (
    <p data-testid="format-preview" className="min-w-0 pl-1 text-sm break-words text-muted-foreground">
      <InlineText text={value} />
    </p>
  );
  const buttons = BUTTONS.map(({ mark, icon: Icon, labelKey }) => (
    <Button
      key={mark}
      type="button"
      variant="ghost"
      size="icon-xs"
      aria-label={t(labelKey)}
      title={t(labelKey)}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => toggle(mark)}
    >
      <Icon />
    </Button>
  ));

  return (
    <div
      ref={wrapRef}
      className={cn("grid min-w-0 flex-1 gap-1", floating && "relative")}
      onSelect={(e) => {
        const input = e.target;
        if (input instanceof HTMLInputElement) setSelecting(input.selectionStart !== input.selectionEnd);
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setSelecting(false);
      }}
      onKeyDown={(e) => {
        const mark = SHORTCUTS[e.key.toLowerCase()];
        if (!mark || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
        e.preventDefault();
        toggle(mark);
      }}
    >
      {children}
      {floating ? (
        <>
          {selecting && (
            <div className="absolute right-0 bottom-full z-10 mb-1 flex gap-1 rounded-md border bg-popover p-0.5 shadow-sm">
              {buttons}
            </div>
          )}
          {preview}
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-1">
          {buttons}
          {preview}
        </div>
      )}
    </div>
  );
}
