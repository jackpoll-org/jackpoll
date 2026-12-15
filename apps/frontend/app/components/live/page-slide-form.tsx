"use client";

import { InlineText } from "@/app/components/common/inline-text";
import { getQuestionTypeDefinition } from "@/app/components/question-types/registry";
import { isAnswerable } from "@/app/lib/survey/content-block";
import type { AnswerValue } from "@/app/lib/survey/validation";
import type { Question } from "@/app/types/survey";
import { useTranslation } from "@/app/i18n/context";

interface PageSlideFormProps {
  questions: Question[];
  values: Record<string, AnswerValue>;
  onChange: (questionId: string, value: AnswerValue) => void;
}

/** Every question of a live page on a participant's phone, answered together. */
export function PageSlideForm({ questions, values, onChange }: PageSlideFormProps) {
  const { t } = useTranslation();
  return (
    <div className="grid gap-6">
      {questions.map((question) => {
        const { Preview } = getQuestionTypeDefinition(question.type);
        return (
          <section key={question.id} className="grid gap-2">
            {(isAnswerable(question.type) || question.title) && (
              <h3 className="font-medium">
                <InlineText text={question.title} fallback={t("player.untitledQuestion")} />
              </h3>
            )}
            {isAnswerable(question.type) && question.description && (
              <p className="text-sm text-muted-foreground">{question.description}</p>
            )}
            <Preview
              question={question}
              value={values[question.id]}
              onChange={(value) => onChange(question.id, value)}
            />
          </section>
        );
      })}
    </div>
  );
}
