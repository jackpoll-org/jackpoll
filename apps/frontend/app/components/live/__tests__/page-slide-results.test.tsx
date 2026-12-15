import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import type { Question, QuestionResult } from "@/app/types/survey";

vi.mock("@/app/i18n/context", () => ({ useTranslation: () => ({ t: (k: string) => k }) }));
vi.mock("@/app/components/survey-results/question-result-card", () => ({
  QuestionResultCard: ({ question }: { question: Question }) => <p>{`result ${question.id}`}</p>,
}));

import { PageSlideResults } from "../page-slide-results";

const questions = [
  {
    id: "q1",
    type: "multiple-choice",
    title: "Light in water travels",
    required: false,
    order: 0,
    points: 1,
    correctAnswers: ["slow"],
    options: [
      { id: "fast", label: "faster" },
      { id: "slow", label: "**slower**" },
    ],
  },
  { id: "q2", type: "short-answer", title: "Why?", required: false, order: 1 },
] as Question[];
const results = [
  { questionId: "q1", answered: 2, optionCounts: { slow: 2 } },
  { questionId: "q2", answered: 1 },
] as QuestionResult[];

afterEach(cleanup);

describe("PageSlideResults", () => {
  it("shows every question of the page and holds a game's results until the reveal", () => {
    const { rerender } = render(
      <PageSlideResults questions={questions} results={results} game revealed={false} resultsHidden={false} />,
    );
    expect(screen.getByText("Light in water travels")).toBeTruthy();
    expect(screen.getByText("slower").tagName).toBe("STRONG");
    expect(screen.getByText("live.resultsHiddenUntilReveal")).toBeTruthy();
    expect(screen.queryByText("result q2")).toBeNull();

    rerender(<PageSlideResults questions={questions} results={results} game revealed resultsHidden={false} />);
    expect(screen.getByText("result q2")).toBeTruthy();
    expect(screen.getByText("2")).toBeTruthy();
  });

  it("shows only answer counts while a poll host hides the results", () => {
    render(
      <PageSlideResults questions={questions} results={results} game={false} revealed={false} resultsHidden />,
    );
    expect(screen.getAllByText("live.answeredCount")).toHaveLength(2);
    expect(screen.queryByText("result q1")).toBeNull();
  });

  it("keeps a content block's title and says once that results are hidden", () => {
    const intro = { id: "c1", type: "content", title: "Part 2", required: false, order: 0 } as Question;
    render(
      <PageSlideResults questions={[intro, ...questions]} results={results} game={false} revealed={false} resultsHidden />,
    );
    expect(screen.getByText("Part 2")).toBeTruthy();
    expect(screen.getAllByText("live.resultsHidden")).toHaveLength(1);
  });
});
