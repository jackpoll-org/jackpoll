import { Fragment } from "react";
import { InlineText } from "@/app/components/common/inline-text";
import { answerParts } from "@/app/lib/survey/export";
import type { Question } from "@/app/types/survey";

export function AnswerText({ question, value }: { question: Question; value: unknown }) {
  return answerParts(question, value).map((part, i) => (
    <Fragment key={i}>{part.isLabel ? <InlineText text={part.text} /> : part.text}</Fragment>
  ));
}
