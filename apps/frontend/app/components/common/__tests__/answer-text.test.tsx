import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { formatAnswer } from "@/app/lib/survey/export";
import type { Question } from "@/app/types/survey";
import { AnswerText } from "../answer-text";

const list = [
  { id: "a", label: "*Red*" },
  { id: "b", label: "~~Blue~~" },
];
const question = (type: Question["type"], lists: Partial<Question> = {}): Question => ({
  id: "q", type, title: "Q", required: false, order: 0, ...lists,
});
const html = (q: Question, value: unknown) => renderToStaticMarkup(<AnswerText question={q} value={value} />);

describe("AnswerText", () => {
  it("formats option labels, also next to ids it does not know", () => {
    const q = question("checkboxes", { options: list });
    expect(html(q, "a")).toBe("<em>Red</em>");
    expect(html(q, ["a", "b", "*gone*"])).toBe("<em>Red</em>; <s>Blue</s>; *gone*");
    expect(formatAnswer(q, ["a", "b", "*gone*"])).toBe("Red; Blue; *gone*");
  });

  it("formats grid rows and columns", () => {
    const q = question("checkbox-grid", { rows: [{ id: "r", label: "**Row**" }, { id: "s", label: "S" }], columns: list });
    expect(html(q, { r: ["a", "b"], s: "a" })).toBe(
      '<strong class="font-extrabold">Row</strong>: <em>Red</em>/<s>Blue</s> | S: <em>Red</em>',
    );
    expect(formatAnswer(q, { r: ["a", "b"], s: "a" })).toBe("Row: Red/Blue | S: Red");
    expect(html(question("rating-grid", { rows: [{ id: "r", label: "R" }] }), { r: 3 })).toBe("R: 3");
  });

  it.each(["short-answer", "long-answer", "wordcloud"] as const)("never formats what a respondent typed in %s", (type) => {
    const q = question(type);
    for (const value of ["*x*", ["*x*", "**y**"]]) {
      const literal = [value].flat().join("; ");
      expect(html(q, value)).toBe(literal);
      expect(formatAnswer(q, value)).toBe(literal);
    }
  });
});
