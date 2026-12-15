import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { AnswerValue } from "@/app/lib/survey/validation";
import type { Question } from "@/app/types/survey";

vi.mock("@/app/i18n/context", () => ({ useTranslation: () => ({ t: (k: string) => k }) }));

import { getQuestionTypeDefinition } from "../registry";

const formatted = [
  { id: "a", label: "**Red** car" },
  { id: "b", label: "2 * 3" },
];

function preview(type: Question["type"], value?: AnswerValue) {
  const { Preview } = getQuestionTypeDefinition(type);
  const question = { id: "q", type, title: "Q", required: false, order: 0, options: formatted, rows: formatted, columns: formatted };
  return render(<Preview question={question} value={value} onChange={vi.fn()} />).container;
}

afterEach(cleanup);

describe("formatted option labels", () => {
  it.each(["multiple-choice", "checkboxes", "ranking", "rating-grid"] as const)("renders them in %s", (type) => {
    const container = preview(type);
    expect(container.querySelector("strong")).toHaveTextContent("Red");
    expect(container).toHaveTextContent("Red car");
    expect(container).toHaveTextContent("2 * 3");
    expect(container).not.toHaveTextContent("**");
  });

  it("renders the selected dropdown option", () => {
    const container = preview("dropdown", "a");
    expect(container.querySelector("[data-slot=select-value] strong")).toHaveTextContent("Red");
  });

  it("formats grid headings and keeps the cells' accessible names plain", () => {
    const container = preview("multiple-choice-grid");
    expect(container.querySelector("th strong")).toHaveTextContent("Red");
    expect(container.querySelector("td strong")).toHaveTextContent("Red");
    expect(screen.getByRole("radio", { name: "Red car – 2 * 3" })).toBeTruthy();
  });
});
