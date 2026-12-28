import { describe, expect, it } from "vitest";
import type { Question } from "@/app/types/survey";
import { answeredEmail, EMAIL_PATTERN } from "../validation";

function question(id: string, order: number, pattern = EMAIL_PATTERN): Question {
  return {
    id,
    type: "short-answer",
    title: id,
    required: false,
    order,
    settings: { validation: [{ type: "pattern", pattern }] },
  } as unknown as Question;
}

describe("answeredEmail", () => {
  it("takes the first answered email question", () => {
    const questions = [question("empty", 0), question("mine", 1), question("guest", 2)];
    const answers = { mine: " me@example.org ", guest: "guest@example.org" };
    expect(answeredEmail(questions, answers)).toBe("me@example.org");
  });

  it("ignores unfinished addresses and other formats", () => {
    expect(answeredEmail([question("a", 0)], { a: "me@" })).toBe("");
    for (const a of ["me@example.org;", "me@example..org", "me.@example.org", ".me@example.org", "me@example.org."]) {
      expect(answeredEmail([question("a", 0)], { a })).toBe("");
    }
    expect(answeredEmail([question("a", 0, "^.+$")], { a: "me@example.org" })).toBe("");
  });
});
