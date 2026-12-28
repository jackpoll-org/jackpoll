import type { Page } from "@playwright/test";

const USER = {
  id: "owner-1",
  email: "e2e@example.com",
  name: "E2E",
  emailVerified: true,
  createdAt: "2026-01-01T00:00:00Z",
};

export type Json = Record<string, unknown>;

function envelope(data: unknown) {
  return { status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data, error: null }) };
}

export async function routeBuilder(page: Page, survey: Json & { id: string }, saved: Json[] = []) {
  await page.context().addCookies([
    { name: "survey-auth-token", value: "e2e-token", domain: "localhost", path: "/" },
    { name: "locale", value: "en", domain: "localhost", path: "/" },
  ]);
  await page.addInitScript((user) => {
    localStorage.setItem("survey-auth-token", "e2e-token");
    localStorage.setItem("survey-auth-user", JSON.stringify(user));
  }, USER);
  await page.route("**/api/**", (route) => {
    const { pathname } = new URL(route.request().url());
    const method = route.request().method();
    if (pathname.endsWith("/auth/me")) return route.fulfill(envelope({ user: USER }));
    if (pathname.endsWith(`/surveys/${survey.id}`) && method === "PUT") {
      const body = JSON.parse(route.request().postData() ?? "{}");
      saved.push(body);
      return route.fulfill(envelope({ ...survey, ...body }));
    }
    if (pathname.endsWith(`/surveys/${survey.id}`)) return route.fulfill(envelope(survey));
    return route.fulfill(envelope([]));
  });
}
