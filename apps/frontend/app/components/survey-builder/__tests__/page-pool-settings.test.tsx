import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import type { Question, Survey } from "@/app/types/survey";

const updateSettings = vi.fn();
let survey: Survey;

vi.mock("../builder-context", () => ({
  useBuilder: () => ({ survey, updateSettings }),
}));
vi.mock("@/app/i18n/context", () => ({
  useTranslation: () => ({ t: (k: string) => k, locale: "en" }),
}));

import { PagePoolSettings } from "../page-pool-settings";

function q(id: string, points: number): Question {
  return { id, type: "short-answer", title: id, required: true, order: 0, sectionId: null, points, correctAnswers: ["x"] };
}

function make(points: number[], pool?: Survey["settings"]["questionPools"]): Survey {
  return {
    id: "s1",
    title: "T",
    status: "draft",
    settings: { isQuiz: true, questionPools: pool },
    questions: points.map((p, i) => q(`q${i}`, p)),
  } as unknown as Survey;
}

beforeEach(() => {
  cleanup();
  updateSettings.mockClear();
});

describe("PagePoolSettings", () => {
  it("turns on a pool that draws all but one question", () => {
    survey = make([1, 1, 1]);
    render(<PagePoolSettings sectionId={null} />);
    fireEvent.click(screen.getByRole("switch"));
    expect(updateSettings).toHaveBeenCalledWith({ questionPools: [{ sectionId: null, count: 2 }] });
  });

  it("asks for points when the questions differ", () => {
    survey = make([1, 1, 2, 2], [{ sectionId: null, count: 2 }]);
    render(<PagePoolSettings sectionId={null} />);
    expect(screen.getByText("builder.pool.needsPoints")).toBeTruthy();
  });

  it("flags points no draw can reach and warns when only one draw fits", () => {
    survey = make([1, 2, 5], [{ sectionId: null, count: 2, points: 4 }]);
    render(<PagePoolSettings sectionId={null} />);
    expect(screen.getByText("builder.pool.noDraw")).toBeTruthy();
    cleanup();
    survey = make([1, 2, 5], [{ sectionId: null, count: 2, points: 3 }]);
    render(<PagePoolSettings sectionId={null} />);
    expect(screen.getByText("builder.pool.oneDraw")).toBeTruthy();
    cleanup();
    survey = make([1, 1, 2, 2], [{ sectionId: null, count: 2, points: 3 }]);
    render(<PagePoolSettings sectionId={null} />);
    expect(screen.getByText("builder.pool.summaryPoints")).toBeTruthy();
  });
});
