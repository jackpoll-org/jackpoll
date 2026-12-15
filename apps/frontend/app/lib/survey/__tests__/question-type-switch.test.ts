import { describe, expect, it } from "vitest";
import type { Question, QuestionType, Survey } from "@/app/types/survey";
import { builderReducer, initialBuilderState, surveyToSave } from "@/app/components/survey-builder/builder-reducer";
import { evaluateCondition } from "../logic";
import { isAutoScored, isManuallyGraded } from "../grading";
import { fitAnswers, switchableTypes, switchLosesSetup, switchType } from "../question-type-switch";

const options = ["a", "b", "c"].map((id) => ({ id, label: id.toUpperCase(), capacity: 5, used: 2 }));
const logic = { match: "all", conditions: [{ questionId: "x", operator: "notEmpty" }] };

function q(type: QuestionType, patch: Partial<Question> = {}): Question {
  return { id: "q", type, title: "T", description: "D", required: true, order: 3, sectionId: "p", points: 4, ...patch };
}

const switched = (question: Question, type: QuestionType, isQuiz = true): Question => ({
  ...question,
  ...switchType(question, type, isQuiz),
});

describe("switchableTypes", () => {
  it("offers only types that keep the question's content", () => {
    expect(switchableTypes("short-answer")).toEqual(["long-answer"]);
    expect(switchableTypes("long-answer")).toEqual(["short-answer"]);
    expect(switchableTypes("checkboxes")).toEqual(["multiple-choice", "dropdown"]);
    expect(switchableTypes("dropdown")).toEqual(["multiple-choice", "checkboxes"]);
    expect(switchableTypes("rating")).toEqual([]);
  });
});

describe("switchType", () => {
  it("drops the answer key when a short answer becomes a long one", () => {
    const before = q("short-answer", {
      correctAnswers: ["Paris"],
      caseSensitiveAnswers: true,
      settings: {
        logic,
        poll: false,
        manualGrading: true,
        answerPoints: { Paris: 2 },
        validation: [{ type: "minLength", value: 2 }, { type: "pattern", pattern: "^a" }],
      },
    });
    const after = switched(before, "long-answer");
    expect(after).toEqual({
      ...before,
      type: "long-answer",
      correctAnswers: null,
      caseSensitiveAnswers: null,
      settings: { logic, poll: false, validation: [{ type: "minLength", value: 2 }] },
    });
    expect(isManuallyGraded(after)).toBe(true);
  });

  it("keeps hand grading when a long answer becomes a short one in a quiz", () => {
    expect(isManuallyGraded(switched(q("long-answer"), "short-answer"))).toBe(true);
    expect(switched(q("long-answer"), "short-answer", false).settings).toEqual({});
    expect(switched(q("long-answer", { settings: { poll: true } }), "short-answer").settings).toEqual({ poll: true });
  });

  it("clears capacities and keeps the answer key when a single choice becomes a multiple choice", () => {
    const after = switched(q("multiple-choice", { options, correctAnswers: ["b"], settings: { logic } }), "checkboxes");
    expect(after.options).toEqual(options.map((o) => ({ ...o, capacity: null })));
    expect(after.correctAnswers).toEqual(["b"]);
    expect(after.settings).toEqual({ logic });
  });

  it("recomputes the answer key from option points in both directions", () => {
    const points = { a: 1, b: 3, c: -1 };
    const single = q("dropdown", { options, correctAnswers: ["b"], settings: { optionPoints: points } });
    const multi = switched(single, "checkboxes");
    expect(multi.correctAnswers).toEqual(["a", "b"]);
    expect(multi.settings).toEqual({ optionPoints: points });
    expect(switched(multi, "multiple-choice").correctAnswers).toEqual(["b"]);
  });

  it("keeps only the first correct option when a multiple choice becomes a single choice", () => {
    const before = q("checkboxes", {
      options,
      correctAnswers: ["c", "b"],
      settings: { partialCredit: true, resultChart: "donut", validation: [{ type: "maxSelected", value: 2 }] },
    });
    const after = switched(before, "multiple-choice");
    expect(after.correctAnswers).toEqual(["b"]);
    expect(after.settings).toEqual({ resultChart: "donut", validation: [] });
    expect(after.options).toBe(options);
    expect(isAutoScored(after)).toBe(true);
  });

  it("changes nothing but the type between single choice and dropdown", () => {
    const before = q("multiple-choice", { options, correctAnswers: ["b"], settings: { logic } });
    expect(switched(before, "dropdown")).toEqual({ ...before, type: "dropdown" });
  });

  it("survives saving and leaves conditions on the question working", () => {
    const before = q("multiple-choice", { options, correctAnswers: ["b"], settings: { resultChart: "wordcloud" } });
    const survey = { id: "s", settings: { isQuiz: true }, questions: [before] } as unknown as Survey;
    const state = builderReducer(initialBuilderState(survey), {
      type: "updateQuestion",
      id: "q",
      patch: switchType(before, "checkboxes", true),
    });
    expect(surveyToSave(state)).toBe(state.survey);
    expect(surveyToSave(state).questions[0].type).toBe("checkboxes");
    for (const operator of ["equals", "contains"] as const) {
      for (const answer of ["b", ["b"]]) {
        expect(evaluateCondition({ questionId: "q", operator, value: "b" }, { q: answer })).toBe(true);
      }
    }
  });
});

describe("switchLosesSetup", () => {
  it("is true only when correct answers, limits or rules would go", () => {
    const unlimited = options.map((o) => ({ ...o, capacity: null }));
    const choice = (type: QuestionType, patch: Partial<Question> = {}) => q(type, { options: unlimited, ...patch });
    expect(switchLosesSetup(q("short-answer", { correctAnswers: ["x"] }), "long-answer", true)).toBe(true);
    expect(switchLosesSetup(q("short-answer", { correctAnswers: [" "] }), "long-answer", true)).toBe(false);
    expect(switchLosesSetup(choice("checkboxes", { correctAnswers: ["a", "b"] }), "dropdown", true)).toBe(true);
    expect(switchLosesSetup(choice("checkboxes", { correctAnswers: ["a"] }), "dropdown", true)).toBe(false);
    expect(switchLosesSetup(choice("multiple-choice", { options }), "checkboxes", false)).toBe(true);
    expect(switchLosesSetup(choice("multiple-choice", { options }), "dropdown", false)).toBe(false);
    const rules = { settings: { validation: [{ type: "minSelected", value: 2 }] } };
    expect(switchLosesSetup(choice("checkboxes", rules), "multiple-choice", false)).toBe(true);
  });
});

describe("fitAnswers", () => {
  it("brings answers saved before a type switch into the current shape", () => {
    const questions = [
      { ...q("checkboxes"), id: "multi" },
      { ...q("multiple-choice"), id: "single" },
      { ...q("dropdown"), id: "ambiguous" },
      { ...q("ranking"), id: "ranking" },
      { ...q("short-answer"), id: "text" },
    ];
    expect(
      fitAnswers(questions, { multi: "a", single: ["a"], ambiguous: ["a", "b"], ranking: ["a"], text: "x", gone: ["y"] }),
    ).toEqual({ multi: ["a"], single: "a", ranking: ["a"], text: "x", gone: ["y"] });
    expect(fitAnswers(questions, { multi: ["a", "b"], single: "a" })).toEqual({ multi: ["a", "b"], single: "a" });
  });
});
