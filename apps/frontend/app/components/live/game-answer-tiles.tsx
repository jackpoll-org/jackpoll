import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { InlineText } from "@/app/components/common/inline-text";
import { isAutoScored } from "@/app/lib/survey/grading";
import { answerTile } from "@/app/lib/live/answer-tiles";
import type { Question, QuestionResult } from "@/app/types/survey";

/** Coloured/shaped answer tiles the presenter shows so participants can read. */
export function GameAnswerTiles({
  question,
  result,
  reveal,
}: {
  question: Question;
  result?: Pick<QuestionResult, "optionCounts">;
  reveal: boolean;
}) {
  const options = question.options ?? [];
  const scored = isAutoScored(question);
  const correct = new Set(scored ? (question.correctAnswers ?? []) : []);
  const counts = result?.optionCounts ?? {};
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {options.map((opt, i) => {
        const tile = answerTile(i);
        const isCorrect = correct.has(opt.id);
        return (
          <div
            key={opt.id}
            className={cn(
              "relative flex items-center gap-4 rounded-xl px-5 py-6 text-xl font-semibold text-white transition-all duration-300 ease-out",
              tile.color.split(" ")[0],
              reveal && scored && !isCorrect && "opacity-40",
              reveal && isCorrect && `ring-4 ring-offset-2 ${tile.ring}`,
            )}
          >
            <tile.Shape className="size-8 shrink-0" strokeWidth={2.5} aria-hidden />
            <span className="min-w-0 flex-1 break-words"><InlineText text={opt.label} /></span>
            {reveal && (
              <span key={opt.id} className="tile-reveal-pop flex shrink-0 items-center gap-2">
                {isCorrect && <Check className="size-7 shrink-0" />}
                <span className="tabular-nums text-lg">{counts[opt.id] ?? 0}</span>
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
