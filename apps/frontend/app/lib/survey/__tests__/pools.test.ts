import { describe, expect, it } from "vitest";
import type { Question, Survey } from "@/app/types/survey";
import { activePools, countDraws, pickDraw, poolCandidates } from "../pools";
import { shuffleSurvey } from "../shuffle";

function q(id: string, sectionId: string | null = null, type: Question["type"] = "short-answer"): Question {
  return { id, type, title: id, required: true, order: 0, sectionId };
}

const questionPoints = { a: 1, b: 1, c: 2, d: 2 };

function survey(settings: Partial<Survey["settings"]> = {}): Survey {
  return {
    id: "s1",
    title: "S",
    status: "published",
    settings: {
      isQuiz: true,
      questionPools: [{ sectionId: null, count: 2, points: 3, questionPoints }],
      ...settings,
    },
    questions: [q("intro", null, "content"), q("a"), q("b"), q("c"), q("d"), q("e", "p2")],
  } as unknown as Survey;
}

const pointsOf = (s: Survey) => s.questions.map((x) => questionPoints[x.id as keyof typeof questionPoints] ?? 0);
const ids = (s: Survey) => s.questions.map((x) => x.id);

describe("pickDraw", () => {
  it("picks questions that add up to the target, or null when none do", () => {
    const picked = pickDraw([1, 1, 2, 2], 2, 3)!;
    expect(picked).toHaveLength(2);
    expect(picked.reduce((sum, i) => sum + [1, 1, 2, 2][i], 0)).toBe(3);
    expect(pickDraw([1, 1, 2, 2], 2, 5)).toBeNull();
    expect(pickDraw([1, 1, 2, 2], 3, null)).toEqual([0, 1, 2]);
  });

  it("skips questions worth more than the target instead of growing without bound", () => {
    expect(pickDraw([2_000_000_000, 1, 2], 2, 3)).toEqual([1, 2]);
    expect(pickDraw([1, 2, 999_997, 5, 7, 11, 13, 17, 19, 23], 5, 1_000_000)).toBeNull();
  });
});

describe("countDraws", () => {
  it("counts the ways to reach the target, capped at two", () => {
    expect(countDraws([1, 1, 2, 2], 2, 3)).toBe(2);
    expect(countDraws([1, 2, 5], 2, 3)).toBe(1);
    expect(countDraws([1, 2, 5], 2, 4)).toBe(0);
    expect(countDraws([2, 2, 2], 2, 4)).toBe(2);
  });
});

describe("poolCandidates", () => {
  it("leaves out word clouds and questions shown only by conditional logic", () => {
    const s = survey();
    s.questions.push(q("cloud", null, "wordcloud"), {
      ...q("cond"),
      settings: { logic: { match: "all", conditions: [{ questionId: "a", operator: "notEmpty" }] } },
    });
    expect(poolCandidates(s, null).map((x) => x.id)).toEqual(["a", "b", "c", "d"]);
  });
});

describe("question pools in the player", () => {
  it("keeps the drawn questions, content blocks and other pages", () => {
    for (const seed of ["s1", "s2", "s3", "s4", "s5", "s6"]) {
      const out = shuffleSurvey(survey(), seed);
      expect(out.questions).toHaveLength(4);
      expect(ids(out)[0]).toBe("intro");
      expect(ids(out)).toContain("e");
      expect(pointsOf(out).reduce((sum, p) => sum + p, 0)).toBe(3);
      expect(ids(shuffleSurvey(survey(), seed))).toEqual(ids(out));
    }
  });

  it("varies the draw between respondents", () => {
    const draws = new Set(["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8"].map((seed) => ids(shuffleSurvey(survey(), seed)).join()));
    expect(draws.size).toBeGreaterThan(1);
  });

  it("shows the stored draw when editing", () => {
    expect(ids(shuffleSurvey(survey(), "s1", ["b", "d"]))).toEqual(["intro", "b", "d", "e"]);
  });

  it("draws nothing in live mode or when the pool keeps every question", () => {
    expect(activePools(survey({ liveMode: true }))).toEqual([]);
    const all = survey({ questionPools: [{ sectionId: null, count: 4 }] });
    expect(shuffleSurvey(all, "x")).toBe(all);
  });
});
