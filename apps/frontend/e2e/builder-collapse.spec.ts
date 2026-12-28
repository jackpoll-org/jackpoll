import { test, expect } from "@playwright/test";
import { MOCK_SURVEY } from "./mocks";
import { routeBuilder } from "./builder-mocks";

const question = (id: string, title: string) => ({ id, type: "short-answer", title, required: false, order: 0 });
const SURVEY = {
  ...MOCK_SURVEY,
  status: "published",
  questions: [question("q1", "First"), question("q2", ""), question("q3", "Third")],
  sections: [],
};

test("collapses questions to their titles, reorders them and reopens the one that blocks saving", async ({ page }) => {
  await routeBuilder(page, SURVEY);
  await page.goto(`/surveys/${SURVEY.id}/edit`);
  const cards = page.locator("[data-question-id]");
  const order = () => cards.evaluateAll((els) => els.map((el) => el.getAttribute("data-question-id")));
  const titles = page.getByPlaceholder("Question title");

  await expect(titles).toHaveCount(3);
  await page.getByRole("button", { name: "Collapse all questions" }).click();
  await expect(titles.filter({ visible: true })).toHaveCount(0);
  await expect(cards.nth(0)).toContainText("First");
  await expect(cards.nth(1)).toContainText("Untitled question");

  expect((await cards.nth(0).boundingBox())!.height).toBeLessThan(80);

  const handle = cards.nth(2).getByRole("button", { name: "Drag to reorder" });
  const from = (await handle.boundingBox())!;
  const to = (await cards.nth(0).boundingBox())!;
  await page.mouse.move(from.x + 5, from.y + 5);
  await page.mouse.down();
  await page.mouse.move(from.x + 5, to.y + 5, { steps: 10 });
  await page.mouse.up();
  await expect.poll(order).toEqual(["q3", "q1", "q2"]);

  // dnd-kit swallows clicks for 50 ms after a drop.
  await expect(async () => {
    await cards.nth(0).getByRole("button", { name: "Expand question" }).click({ timeout: 500 });
    await expect(titles.filter({ visible: true })).toHaveCount(1, { timeout: 500 });
  }).toPass();

  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(cards.nth(2).getByPlaceholder("Question title")).toBeVisible();
  await expect(cards.nth(1).getByPlaceholder("Question title")).toBeHidden();

  await page.getByRole("button", { name: "Collapse all questions" }).click();
  await page.getByRole("button", { name: "Expand all questions" }).click();
  await expect(titles.filter({ visible: true })).toHaveCount(3);
});

test("keeps questions collapsed across pages and tabs and moves them with the buttons", async ({ page }) => {
  const survey = {
    ...SURVEY,
    questions: [
      { ...question("q1", "First"), sectionId: "p1" },
      { ...question("q2", "Second"), sectionId: "p1" },
      { ...question("q3", "Third"), sectionId: "p2" },
    ],
    sections: [
      { id: "p1", title: "One", order: 0 },
      { id: "p2", title: "Two", order: 1 },
    ],
  };
  await routeBuilder(page, survey);
  await page.goto(`/surveys/${SURVEY.id}/edit`);
  const cards = page.locator("[data-question-id]");

  await cards.nth(0).getByRole("button", { name: "Collapse question" }).click();
  await expect(cards.nth(0).getByPlaceholder("Question title")).toBeHidden();
  await expect(cards.nth(1).getByPlaceholder("Question title")).toBeVisible();
  await cards.nth(0).getByRole("button", { name: "Move question down" }).click();
  await expect(cards.nth(1)).toContainText("First");

  await page.getByRole("tab", { name: "Preview" }).click();
  await page.getByRole("tab", { name: "Edit" }).click();
  await expect(cards.nth(1).getByRole("button", { name: "Expand question" })).toBeVisible();

  await page.getByRole("button", { name: "Two", exact: true }).click();
  await expect(cards).toHaveCount(1);
  await page.getByRole("button", { name: "One", exact: true }).click();
  await expect(cards.nth(1).getByRole("button", { name: "Expand question" })).toBeVisible();
});

test("fits the card header on a narrow phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await routeBuilder(page, {
    ...SURVEY,
    questions: [
      question("q1", "First"),
      {
        ...question("q2", "Which topics should we repeat?"),
        type: "multiple-choice-grid",
        settings: { logic: { match: "all", conditions: [{ questionId: "q1", operator: "equals", value: "x" }] } },
      },
    ],
  });
  await page.goto(`/surveys/${SURVEY.id}/edit`);
  const card = page.locator("[data-question-id]").nth(1);
  const up = card.getByRole("button", { name: "Move question up" });

  await expect(card.getByText("Conditional", { exact: true })).toBeVisible();
  const type = (await card.getByText("Single choice grid").boundingBox())!;
  const upBox = (await up.boundingBox())!;
  expect(type.x + type.width <= upBox.x || type.y + type.height <= upBox.y).toBe(true);

  await card.getByRole("button", { name: "Collapse question" }).click();
  const title = (await card.getByText("Which topics should we repeat?").boundingBox())!;
  expect(title.width).toBeGreaterThan(70);
  expect(title.x + title.width).toBeLessThanOrEqual((await up.boundingBox())!.x);
});
