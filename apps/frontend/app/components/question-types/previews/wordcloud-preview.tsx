"use client";

import { useState } from "react";
import { Check, X } from "lucide-react";
import { Button } from "@/app/components/ui/button";
import { Input } from "@/app/components/ui/input";
import { Badge } from "@/app/components/ui/badge";
import { wordcloudConfig } from "../editors/wordcloud-editor";
import type { QuestionPreviewProps } from "../types";
import { addWord } from "@/app/lib/survey/words";
import { useTranslation } from "@/app/i18n/context";

/**
 * Preview / answer renderer for wordcloud questions. Respondents add up to
 * `maxWords` short words.
 *
 * Two modes:
 *  - Instant (player, `instantWords` set): each word is sent live as its own
 *    response; the player owns the draft so its Submit / Next can send it too.
 *  - Batch (builder preview / edit, `onChange` set): words are collected as
 *    removable chips and stored in the answer as string[]. The word being typed
 *    is already part of the answer, so submitting never drops it.
 */
export function WordcloudPreview({
  question,
  value,
  onChange,
  instantWords,
  disabled,
}: QuestionPreviewProps) {
  const { t } = useTranslation();
  const { maxWords } = wordcloudConfig(question.settings);
  const instant = !!instantWords;

  const [batchDraft, setBatchDraft] = useState("");
  const [draftStored, setDraftStored] = useState(false);
  const stored = Array.isArray(value) ? (value as string[]) : [];
  const words = instantWords?.sent ?? (draftStored ? stored.slice(0, -1) : stored);
  const draft = instantWords?.draft ?? batchDraft;
  const busy = !!instantWords?.sending;
  const interactive = (instant || !!onChange) && !disabled;
  const full = words.length >= maxWords;

  function changeDraft(raw: string) {
    if (instantWords) {
      instantWords.onDraftChange(raw);
      return;
    }
    const next = addWord(words, raw);
    setBatchDraft(raw);
    setDraftStored(next !== words);
    onChange?.(next);
  }

  function commitDraft() {
    if (instantWords) {
      instantWords.onSend();
      return;
    }
    setBatchDraft("");
    setDraftStored(false);
  }

  function removeWord(index: number) {
    // Sent words can't be unsent; only batch chips are removable.
    if (instant || !onChange) return;
    const kept = words.filter((_, i) => i !== index);
    const next = addWord(kept, batchDraft);
    setDraftStored(next !== kept);
    onChange(next);
  }

  return (
    <div className="grid gap-2">
      {words.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {words.map((word, i) => (
            <Badge key={`${word}-${i}`} variant="secondary" className="gap-1">
              {instant && <Check className="size-3 text-green-600" />}
              <span className="break-words">{word}</span>
              {!instant && interactive && (
                <button
                  type="button"
                  aria-label={t("wordcloud.removeWord", { word })}
                  className="-mr-1 rounded-sm opacity-70 hover:opacity-100"
                  onClick={() => removeWord(i)}
                >
                  <X className="size-3" />
                </button>
              )}
            </Badge>
          ))}
        </div>
      )}

      {interactive && !full && (
        <div className="flex gap-2">
          <Input
            value={draft}
            disabled={busy}
            placeholder={t("wordcloud.addWord")}
            onChange={(e) => changeDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === ",") {
                e.preventDefault();
                commitDraft();
              }
            }}
          />
          <Button
            type="button"
            variant="outline"
            disabled={busy || !draft.trim()}
            onClick={commitDraft}
          >
            {t("common.add")}
          </Button>
        </div>
      )}

      {interactive && (
        <p className="text-xs text-muted-foreground tabular-nums">
          {full
            ? t("wordcloud.allUsed")
            : t("wordcloud.remaining", {
                count: String(Math.max(0, maxWords - words.length)),
              })}
        </p>
      )}
    </div>
  );
}
