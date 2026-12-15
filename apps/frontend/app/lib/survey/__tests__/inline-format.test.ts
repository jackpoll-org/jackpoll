import { describe, expect, it } from "vitest";
import { parseInline, plainInline } from "../inline-format";
import cases from "./fixtures/inline-format.json";

const rendered = (text: string) =>
  parseInline(text)
    .map((s) => (s.marks.length > 0 ? `[${s.marks.map((m) => m[0]).join("")}:${s.text}]` : s.text))
    .join("");

describe("parseInline", () => {
  it.each(cases)("reads %j", (source, plain, formatted) => {
    expect(plainInline(source)).toBe(plain);
    expect(rendered(source)).toBe(formatted);
  });

  it("treats a missing title as empty", () => {
    expect(plainInline(null)).toBe("");
  });

  it("leaves very long texts as they are", () => {
    const longest = "**a** ".repeat(1_666) + "bbbb";
    expect(plainInline(longest)).toBe("a ".repeat(1_666) + "bbbb");
    expect(plainInline(longest + "b")).toBe(longest + "b");
  });

  it("stays fast on hostile input", () => {
    const inputs = ["*".repeat(10_000), "~".repeat(10_000), " *a".repeat(3_000), "*a ".repeat(3_000), " ~~a* *b".repeat(1_500), " ***a** b".repeat(1_500),
      "***a ".repeat(50_000) + "a** " + "a*** ".repeat(50_000), "**a ".repeat(50_000) + "a~~ ".repeat(50_000), "**a ~~a ".repeat(50_000) + "a** ".repeat(50_000)];
    const started = performance.now();
    inputs.forEach(parseInline);
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});
