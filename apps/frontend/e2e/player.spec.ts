import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { MOCK_SURVEY, mockPublicSurvey } from "./mocks";

const EMBED = `/embed/${MOCK_SURVEY.id}`;

test.describe("survey player", () => {
  // English UI for stable assertions (the app defaults to German). The cookie
  // is read server-side, so the first render is already English.
  test.beforeEach(async ({ context }) => {
    await context.addCookies([
      { name: "locale", value: "en", domain: "localhost", path: "/" },
    ]);
  });

  test("completes a multi-page survey and submits", async ({ page }) => {
    const ctx = await mockPublicSurvey(page);
    await page.goto(EMBED);

    await expect(
      page.getByRole("heading", { name: "Customer Feedback" }),
    ).toBeVisible();
    await expect(page.getByRole("progressbar", { name: "Page 1 of 2 · 0 of 2 answered" })).toBeVisible();

    // Required short-answer left blank → advancing is blocked with an alert.
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByRole("alert").first()).toBeVisible();
    await expect(page.getByRole("progressbar", { name: "Page 1 of 2 · 0 of 2 answered" })).toBeVisible();

    // Fill it in and advance to page two.
    await page.getByRole("textbox").first().fill("Ada Lovelace");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByRole("progressbar", { name: "Page 2 of 2 · 1 of 2 answered" })).toBeVisible();
    await expect(
      page.getByText("How did you hear about us?"),
    ).toBeVisible();

    // Pick an option and submit.
    await page.getByText("A friend").click();
    await page.getByRole("button", { name: "Submit", exact: true }).click();

    await expect(
      page.getByText("Thanks — your response was recorded!"),
    ).toBeVisible();
    expect(ctx.submitted.length).toBe(1);
  });

  test("keyboard-only user can navigate back and forth", async ({ page }) => {
    await mockPublicSurvey(page);
    await page.goto(EMBED);

    await page.getByRole("textbox").first().fill("Grace Hopper");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByRole("progressbar", { name: "Page 2 of 2 · 1 of 2 answered" })).toBeVisible();

    // The answer is retained when returning to the previous page.
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.getByRole("progressbar", { name: "Page 1 of 2 · 1 of 2 answered" })).toBeVisible();
    await expect(page.getByRole("textbox").first()).toHaveValue("Grace Hopper");
  });

  test("picks one of the fixed dates", async ({ page }) => {
    const ctx = await mockPublicSurvey(page, {
      ...MOCK_SURVEY,
      questions: [
        {
          id: "q-date",
          type: "date",
          title: "Which day suits you?",
          required: true,
          order: 0,
          sectionId: "s1",
          settings: { mode: "date", fixedDates: true, dates: ["2026-05-08", "2026-05-01", ""] },
        },
      ],
      sections: [{ id: "s1", title: "Scheduling", order: 0 }],
    });
    await page.goto(EMBED);

    const radios = page.getByRole("radio");
    await expect(radios).toHaveCount(2);
    await expect(page.getByText("May 1, 2026")).toBeVisible();
    await page.getByText("May 8, 2026").click();
    await page.getByRole("button", { name: "Submit", exact: true }).click();

    await expect(page.getByText("Thanks — your response was recorded!")).toBeVisible();
    expect(JSON.stringify(ctx.submitted[0])).toContain('"2026-05-08"');
  });

  test("counts a word cloud entry that is submitted without pressing Enter", async ({ page }) => {
    const ctx = await mockPublicSurvey(page, {
      ...MOCK_SURVEY,
      questions: [
        { id: "q-cloud", type: "wordcloud", title: "How do you feel?", required: false, order: 0, sectionId: "s1" },
      ],
      sections: [{ id: "s1", title: "Mood", order: 0 }],
    });
    await page.goto(EMBED);

    await page.getByPlaceholder("Type a word").fill("happy");
    await page.getByRole("button", { name: "Submit", exact: true }).click();

    await expect(page.getByText("Thanks — your response was recorded!")).toBeVisible();
    expect(ctx.submitted.map((r) => r.answers)).toEqual([[{ questionId: "q-cloud", value: ["happy"] }]]);
  });

  test("has no critical accessibility violations", async ({ page }) => {
    await mockPublicSurvey(page);
    await page.goto(EMBED);
    await expect(
      page.getByRole("heading", { name: "Customer Feedback" }),
    ).toBeVisible();

    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa"])
      .analyze();

    const serious = results.violations.filter(
      (v) => v.impact === "serious" || v.impact === "critical",
    );
    expect(serious, JSON.stringify(serious, null, 2)).toEqual([]);
  });

  test("a required name blocks Next until it is entered", async ({ page }) => {
    const ctx = await mockPublicSurvey(page, {
      ...MOCK_SURVEY,
      settings: { ...MOCK_SURVEY.settings, requireRespondentName: true },
    });
    await page.goto(EMBED);

    const name = page.getByRole("textbox", { name: "Your name" });
    await page.getByRole("textbox").nth(1).fill("Ada Lovelace");
    await page.getByRole("button", { name: "Next", exact: true }).click();

    await expect(name).toHaveAccessibleDescription("Please enter your name to continue.");
    await expect(page.getByRole("alert").filter({ hasText: "Please enter your name to continue." })).toBeVisible();
    await expect(name).toBeFocused();
    await expect(name).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByRole("progressbar", { name: /Page 1 of 2/ })).toBeVisible();
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(page.locator("html")).toHaveClass(colorScheme === "dark" ? /\bdark\b/ : /^(?!.*\bdark\b)/);
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa"])
        .include("[data-slot=card]:has(#respondent-name)")
        .analyze();
      const serious = results.violations.filter(
        (v) => v.impact === "serious" || v.impact === "critical",
      );
      expect(serious, JSON.stringify(serious, null, 2)).toEqual([]);
    }

    await name.fill("Ada");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByText("A friend").click();
    await page.getByRole("button", { name: "Submit", exact: true }).click();

    await expect(page.getByText("Thanks — your response was recorded!")).toBeVisible();
    expect(ctx.submitted[0].respondentName).toBe("Ada");
  });

  test("a participant who already answered sees a notice instead of the form", async ({ page }) => {
    await mockPublicSurvey(page, {
      ...MOCK_SURVEY,
      settings: { ...MOCK_SURVEY.settings, onePerBrowser: true },
    });
    await page.route("**/responded", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ success: true, data: { responded: true } }),
      }),
    );
    await page.goto(EMBED);

    await expect(page.getByText("You have already taken part. Thank you!")).toBeVisible();
    await expect(page.getByRole("textbox")).toHaveCount(0);
  });

  test("a once-only survey hides the restart button after submitting", async ({ page }) => {
    const ctx = await mockPublicSurvey(page, {
      ...MOCK_SURVEY,
      settings: { ...MOCK_SURVEY.settings, onePerBrowser: true },
    });
    await page.goto(EMBED);

    await page.getByRole("textbox").first().fill("Ada Lovelace");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByText("A friend").click();
    await page.getByRole("button", { name: "Submit", exact: true }).click();

    await expect(page.getByText("Thanks — your response was recorded!")).toBeVisible();
    await expect(page.getByRole("button", { name: "Submit another response" })).toHaveCount(0);
    expect(ctx.submitted[0].clientId).toBeTruthy();
  });
});
