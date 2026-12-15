import { InlineText } from "@/app/components/common/inline-text";
import { getQuestionTypeDefinition } from "@/app/components/question-types/registry";
import { Card, CardContent, CardHeader, CardTitle } from "@/app/components/ui/card";
import { questionIds } from "@/app/lib/survey/a11y";
import { resolvePiping } from "@/app/lib/survey/piping";
import type { AnswerValue } from "@/app/lib/survey/validation";
import type { Question } from "@/app/types/survey";

interface ContentBlockCardProps {
  question: Question;
  answers: Record<string, AnswerValue>;
  questions: Question[];
}

export function ContentBlockCard({ question, answers, questions }: ContentBlockCardProps) {
  const { Preview } = getQuestionTypeDefinition("content");
  const resolve = (text: string | undefined) => resolvePiping(text, answers, questions);
  return (
    <Card id={questionIds(question.id).group}>
      {resolve(question.title).trim() && (
        <CardHeader>
          <CardTitle className="text-base font-semibold">
            <InlineText text={question.title} resolve={resolve} />
          </CardTitle>
        </CardHeader>
      )}
      <CardContent>
        <Preview question={{ ...question, description: resolve(question.description) }} />
      </CardContent>
    </Card>
  );
}
