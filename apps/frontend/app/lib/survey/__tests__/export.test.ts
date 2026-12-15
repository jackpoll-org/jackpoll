import { describe, it, expect } from "vitest";
import {
  buildResponsesCsv,
  buildTokensCsv,
  formatAnswer,
  labelMap,
  parseTokenList,
} from "@/app/lib/survey/export";
import type { Question, Survey, SurveyResponseDto } from "@/app/types/survey";

function question(overrides: Partial<Question>): Question {
  return {
    id: "q1",
    type: "short-answer",
    title: "Q",
    required: false,
    order: 0,
    ...overrides,
  };
}

describe("labelMap", () => {
  it("maps option, row and column ids to labels", () => {
    const q = question({
      type: "multiple-choice-grid",
      rows: [{ id: "r1", label: "Speed" }],
      columns: [{ id: "c1", label: "Good" }],
      options: [{ id: "o1", label: "A" }],
    });
    expect(labelMap(q)).toEqual({ o1: "A", r1: "Speed", c1: "Good" });
  });
});

describe("formatAnswer", () => {
  it("resolves a single choice id to its label", () => {
    const q = question({
      type: "multiple-choice",
      options: [{ id: "o1", label: "Yes" }],
    });
    expect(formatAnswer(q, "o1")).toBe("Yes");
  });

  it("keeps free text as-is", () => {
    expect(formatAnswer(question({}), "hello world")).toBe("hello world");
  });

  it("does not resolve prototype keys as labels", () => {
    const q = question({ type: "multiple-choice", options: [{ id: "o1", label: "Yes" }] });
    expect(formatAnswer(q, "constructor")).toBe("constructor");
    expect(formatAnswer(q, ["__proto__", "toString"])).toBe("__proto__; toString");
    expect(formatAnswer(q, { constructor: "hasOwnProperty" })).toBe("constructor: hasOwnProperty");
  });

  it("joins checkbox selections by label", () => {
    const q = question({
      type: "checkboxes",
      options: [
        { id: "o1", label: "A" },
        { id: "o2", label: "B" },
      ],
    });
    expect(formatAnswer(q, ["o1", "o2"])).toBe("A; B");
  });

  it("renders grid answers as row: column pairs", () => {
    const q = question({
      type: "multiple-choice-grid",
      rows: [{ id: "r1", label: "Speed" }],
      columns: [{ id: "c1", label: "Good" }],
    });
    expect(formatAnswer(q, { r1: "c1" })).toBe("Speed: Good");
  });

  it("lists uploaded file names", () => {
    const q = question({ type: "file-upload" });
    const files = [
      { key: "k1", url: "http://x/1", filename: "a.png", contentType: "image/png", size: 1 },
    ];
    expect(formatAnswer(q, files)).toBe("a.png");
  });
});

describe("buildResponsesCsv", () => {
  const survey: Survey = {
    id: "s1",
    ownerId: "o1",
    title: "Feedback",
    status: "published",
    settings: {
      allowMultipleResponses: false,
      showProgressBar: false,
      shuffleQuestions: false,
      isQuiz: false,
      showLiveResults: false,
      postSubmitSummary: false,
      showPoweredBy: false,
    rateLimit: false,
    onePerBrowser: false,
    requireCaptcha: false,
    },
    questions: [question({ id: "q1", title: "*Name*" })],
    createdAt: "2026-06-11T00:00:00Z",
    updatedAt: "2026-06-11T00:00:00Z",
  };

  it("includes a header and one row per response, escaping commas", () => {
    const responses: SurveyResponseDto[] = [
      {
        id: "r1",
        submittedAt: "2026-06-11T10:00:00Z",
        durationMs: 5000,
        answers: [{ questionId: "q1", value: "Ada, the great" }],
      },
    ];
    const csv = buildResponsesCsv(survey, responses);
    const lines = csv.split("\n");
    expect(lines[0]).toBe("Response ID,Submitted at,Duration (s),Name");
    expect(lines[1]).toContain('"Ada, the great"');
    expect(lines[1]).toContain("5.0");
  });

  it("adds score and grade columns when responses carry them", () => {
    const csv = buildResponsesCsv(survey, [
      {
        id: "r1",
        submittedAt: "2026-06-11T10:00:00Z",
        score: 14,
        maxScore: 27,
        grade: "4",
        answers: [{ questionId: "q1", value: "Ada" }],
      },
      { id: "r2", submittedAt: "2026-06-11T11:00:00Z", answers: [] },
    ]);
    const lines = csv.split("\n");
    expect(lines[0]).toBe("Response ID,Submitted at,Duration (s),Score,Max score,Grade,Name");
    expect(lines[1]).toBe("r1,2026-06-11T10:00:00Z,,14,27,4,Ada");
    expect(lines[2]).toBe("r2,2026-06-11T11:00:00Z,,,,,");
  });

  it("neutralises spreadsheet formulas and quotes carriage returns", () => {
    const answers = ["=HYPERLINK(\"x\")", "+1", "-1", "@SUM(A1)", "\tcmd", "a\rb"];
    const csv = buildResponsesCsv(
      survey,
      answers.map((value, i) => ({
        id: `r${i}`,
        submittedAt: "2026-06-11T10:00:00Z",
        answers: [{ questionId: "q1", value }],
      })),
    );
    expect(csv.split("\n").slice(1).map((line) => line.split(",").slice(3).join(","))).toEqual([
      '"\'=HYPERLINK(""x"")"',
      "'+1",
      "'-1",
      "'@SUM(A1)",
      "'\tcmd",
      '"a\rb"',
    ]);
  });

  it("adds columns for questions only older run versions asked", () => {
    const csv = buildResponsesCsv(
      survey,
      [
        {
          id: "r1",
          submittedAt: "2026-06-11T10:00:00Z",
          answers: [
            { questionId: "q1", value: "Ada" },
            { questionId: "old", value: "Kept" },
          ],
        },
      ],
      [
        { questionId: "q1", title: "Name", type: "short-answer" },
        { questionId: "old", title: "Former question", type: "short-answer" },
      ],
    );
    const lines = csv.split("\n");
    expect(lines[0]).toBe("Response ID,Submitted at,Duration (s),Name,Former question");
    expect(lines[1]).toBe("r1,2026-06-11T10:00:00Z,,Ada,Kept");
  });

  it("leaves content blocks out of the columns (public #7)", () => {
    const withContent: Survey = {
      ...survey,
      questions: [
        question({ id: "c1", type: "content", title: "Read this" }),
        question({ id: "q1", title: "Name" }),
      ],
    };
    const csv = buildResponsesCsv(withContent, [
      { id: "r1", submittedAt: "2026-06-11T10:00:00Z", answers: [{ questionId: "q1", value: "Ada" }] },
    ]);
    expect(csv.split("\n")[0]).toBe("Response ID,Submitted at,Duration (s),Name");
  });

  it("orders columns like the player: by page, then question order", () => {
    const paged: Survey = {
      ...survey,
      sections: [{ id: "p2", title: "Two", order: 0 }],
      questions: [
        question({ id: "q1", title: "Later page", order: 0, sectionId: "p2" }),
        question({ id: "q2", title: "First page", order: 1 }),
      ],
    };
    const csv = buildResponsesCsv(paged, []);
    expect(csv.split("\n")[0]).toBe("Response ID,Submitted at,Duration (s),First page,Later page");
  });

  it("adds a token column when responses carry respondent tokens", () => {
    const csv = buildResponsesCsv(survey, [
      { id: "r1", submittedAt: "2026-06-11T10:00:00Z", respondentToken: "T-1", answers: [] },
      { id: "r2", submittedAt: "2026-06-11T11:00:00Z", answers: [] },
    ]);
    const lines = csv.split("\n");
    expect(lines[0]).toBe("Response ID,Submitted at,Duration (s),Token,Name");
    expect(lines[1]).toBe("r1,2026-06-11T10:00:00Z,,T-1,");
    expect(lines[2]).toBe("r2,2026-06-11T11:00:00Z,,,");
  });
});

describe("parseTokenList", () => {
  it("takes one trimmed token per line, skipping blanks and duplicates", () => {
    expect(parseTokenList(" alice \r\n\nbob\nalice\n")).toEqual(["alice", "bob"]);
  });
});

describe("formatted labels in the CSV", () => {
  it("drops markers from labels and keeps a respondent's own asterisks", () => {
    const survey = {
      settings: {},
      questions: [
        question({ id: "c", type: "checkboxes", title: "C", options: [{ id: "o1", label: "**A**" }, { id: "o2", label: "2 * 3" }] }),
        question({ id: "t", order: 1, title: "T" }),
      ],
    } as unknown as Survey;
    const response = {
      id: "r1",
      submittedAt: "2026-06-11",
      answers: [{ questionId: "c", value: ["o1", "o2"] }, { questionId: "t", value: "*x*" }],
    } as SurveyResponseDto;
    expect(buildResponsesCsv(survey, [response]).split("\n")[1]).toBe("r1,2026-06-11,,A; 2 * 3,*x*");
  });
});

describe("buildTokensCsv", () => {
  it("lists each token with its prefilled link and whether it was used", () => {
    const csv = buildTokensCsv(
      [
        { id: "1", token: "A,B", createdAt: "x", usedAt: "2026-06-11T10:00:00Z" },
        { id: "2", token: "C", createdAt: "x" },
      ],
      (token) => `https://app.test/s/abc?token=${encodeURIComponent(token)}`,
    );
    expect(csv.split("\n")).toEqual([
      "token,link,used",
      '"A,B",https://app.test/s/abc?token=A%2CB,yes',
      "C,https://app.test/s/abc?token=C,no",
    ]);
  });
});
