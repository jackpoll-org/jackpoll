"use client";

import { InlineText } from "@/app/components/common/inline-text";
import { QuestionResultCard } from "@/app/components/survey-results/question-result-card";
import { isAnswerable } from "@/app/lib/survey/content-block";
import { scoresOrder } from "@/app/lib/survey/grading";
import type { Question, QuestionResult } from "@/app/types/survey";
import { useTranslation } from "@/app/i18n/context";
import { GameAnswerTiles } from "./game-answer-tiles";
import { InfoSlide } from "./info-slide";

interface PageSlideResultsProps {
  questions: Question[];
  results: QuestionResult[];
  game: boolean;
  revealed: boolean;
  resultsHidden: boolean;
  colors?: string[] | null;
}

function hasTiles(question: Question): boolean {
  return (question.options?.length ?? 0) > 0 && !scoresOrder(question);
}

/** A whole page on the presenter screen: every question with its tiles or result. */
export function PageSlideResults({
  questions,
  results,
  game,
  revealed,
  resultsHidden,
  colors,
}: PageSlideResultsProps) {
  const { t } = useTranslation();
  return (
    <div className="mx-auto grid w-full max-w-3xl gap-8">
      {!game && resultsHidden && (
        <p className="text-center text-sm text-muted-foreground">{t("live.resultsHidden")}</p>
      )}
      {questions.map((question) => {
        if (!isAnswerable(question.type)) {
          return (
            <section key={question.id} className="grid gap-3">
              {question.title && <h2 className="text-xl font-semibold"><InlineText text={question.title} /></h2>}
              <InfoSlide slide={question} />
            </section>
          );
        }
        const result = results.find((r) => r.questionId === question.id);
        const showsCard = game ? revealed && !hasTiles(question) : !resultsHidden;
        if (showsCard && result && result.answered > 0) {
          return <QuestionResultCard key={question.id} result={result} question={question} colors={colors} />;
        }
        return (
          <section key={question.id} className="grid gap-3">
            <h2 className="text-xl font-semibold">
              <InlineText text={question.title} fallback={t("player.untitledQuestion")} />
            </h2>
            {game && hasTiles(question) ? (
              <GameAnswerTiles question={question} result={result} reveal={revealed} />
            ) : game && !revealed ? (
              <p className="text-sm text-muted-foreground">{t("live.resultsHiddenUntilReveal")}</p>
            ) : resultsHidden ? (
              <p className="text-sm text-muted-foreground tabular-nums">
                {t("live.answeredCount", { count: String(result?.answered ?? 0) })}
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">{t("live.awaitingAnswers")}</p>
            )}
          </section>
        );
      })}
    </div>
  );
}
