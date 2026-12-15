import type { Option, Survey } from "@/app/types/survey";
import { localizeSurvey, resolveContentLocale } from "@/app/lib/survey/content-i18n";
import { plainInline } from "@/app/lib/survey/inline-format";
import { questionsOnPlayerPages } from "@/app/lib/survey/pagination";

const MAX_FORMATTED_LENGTH = 200_000;

function OptionList({ options, plain }: { options?: Option[] | null; plain: (text: string) => string }) {
  if (!options?.length) return null;
  return (
    <ul className="list-disc pl-5">
      {options.map((option) => (
        <li key={option.id}>{plain(option.label)}</li>
      ))}
    </ul>
  );
}

export function SurveyNoscript({
  survey: source,
  locale,
  notice,
}: {
  survey: Survey | null;
  locale: string;
  notice: string;
}) {
  if (!source) return null;
  const survey = localizeSurvey(source, resolveContentLocale(source, locale));
  const questions = questionsOnPlayerPages(survey);
  const length = questions
    .flatMap((q) => [q.title, ...[q.options, q.rows, q.columns].flatMap((list) => list?.map((o) => o.label) ?? [])])
    .reduce((sum, text) => sum + (text?.length ?? 0), 0);
  const plain = length > MAX_FORMATTED_LENGTH ? (text: string) => text : plainInline;
  return (
    <noscript>
      <article className="mx-auto max-w-2xl space-y-4 px-4 py-8">
        <h1 className="text-2xl font-bold">{survey.title}</h1>
        {survey.description && <p>{survey.description}</p>}
        <ol className="list-decimal space-y-4 pl-5">
          {questions.map((question) => (
            <li key={question.id}>
              <h2 className="font-semibold">{plain(question.title)}</h2>
              {question.description && <p>{question.description}</p>}
              <OptionList options={question.options} plain={plain} />
              <OptionList options={question.rows} plain={plain} />
              <OptionList options={question.columns} plain={plain} />
            </li>
          ))}
        </ol>
        <p>{notice}</p>
      </article>
    </noscript>
  );
}
