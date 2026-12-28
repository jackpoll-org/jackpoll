import { test, expect } from "@playwright/test";
import { MOCK_SURVEY } from "./mocks";
import { routeBuilder } from "./builder-mocks";

test("previews the final screen from the settings without leaving the builder", async ({ page, context }) => {
  await context.route("https://example.org/**", (route) => route.fulfill({ body: "ok" }));
  await routeBuilder(page, {
    ...MOCK_SURVEY,
    settings: {
      ...MOCK_SURVEY.settings,
      backgroundColor: "#fde68a",
      redirectUrl: "https://example.org/next",
      completionButtons: [
        { id: "b1", label: "Worksheet", action: "url", url: "https://example.org/sheet", newTab: false, enabled: true },
        { id: "b2", label: "Finish", action: "close", enabled: true },
      ],
    },
  });
  await page.goto(`/surveys/${MOCK_SURVEY.id}/edit`);
  await page.getByRole("tab", { name: "Settings" }).click();
  await page.getByLabel("Confirmation message").fill("# Well done\n\nSee **you**");
  await page.getByRole("button", { name: "Preview", exact: true }).click();

  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Well done" })).toBeVisible();
  await expect.poll(async () => (await dialog.locator("[data-slot=card]").boundingBox())?.width).toBe(576);
  await expect(dialog.getByRole("link", { name: "Continue" })).toHaveAttribute("href", "https://example.org/next");

  await expect(dialog.locator("[style*=background-color]")).toHaveCSS("background-color", "rgb(253, 230, 138)");

  const popup = page.waitForEvent("popup");
  await dialog.getByRole("link", { name: "Worksheet" }).click();
  await expect(await popup).toHaveURL("https://example.org/sheet");

  await page.evaluate(() => {
    window.close = () => document.body.setAttribute("data-closed", "");
  });
  await dialog.getByRole("button", { name: "Finish" }).click();
  await expect(dialog.getByRole("status")).toHaveText("You can close this tab now.");
  await expect(page.locator("body")).not.toHaveAttribute("data-closed");

  await dialog.getByRole("button", { name: "Submit another response" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByLabel("Confirmation message")).toHaveValue("# Well done\n\nSee **you**");
});
