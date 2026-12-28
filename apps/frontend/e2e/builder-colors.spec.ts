import { test, expect } from "@playwright/test";
import { MOCK_SURVEY } from "./mocks";
import { routeBuilder, type Json } from "./builder-mocks";

const SURVEY = {
  ...MOCK_SURVEY,
  status: "draft",
  questions: [{ id: "q1", type: "wordcloud", title: "One word?", required: false, order: 0, settings: { maxWords: 3 } }],
  sections: [],
};

test("chooses word cloud colors in the builder before any results exist", async ({ page }) => {
  const saved: Json[] = [];
  await routeBuilder(page, SURVEY, saved);
  await page.goto(`/surveys/${SURVEY.id}/edit`);

  await page.getByRole("button", { name: "Choose colors" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("1", { exact: true }).fill("#123456");
  await expect(dialog.getByTestId("palette-sample").locator("span").first()).toHaveCSS("color", "rgb(18, 52, 86)");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();

  await expect(page.getByTestId("palette-sample").locator("span").first()).toHaveCSS("color", "rgb(18, 52, 86)");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => saved.length).toBeGreaterThan(0);
  const questions = saved.at(-1)?.questions as { settings: { colorPalette: string[] } }[];
  expect(questions[0].settings.colorPalette[0]).toBe("#123456");
  expect(questions[0].settings.colorPalette).toHaveLength(10);
  for (const color of questions[0].settings.colorPalette) expect(color).toMatch(/^#[0-9a-f]{6}$/i);
});
