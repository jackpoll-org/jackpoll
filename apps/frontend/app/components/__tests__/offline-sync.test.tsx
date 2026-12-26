import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  submit: vi.fn<(id: string, payload: { captcha?: string }, token?: string) => Promise<object>>(
    async () => ({ success: true }),
  ),
  remove: vi.fn(async () => undefined),
  solve: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@capacitor/network", () => ({ Network: { addListener: vi.fn(async () => ({ remove: vi.fn() })) } }));
vi.mock("@/app/i18n/context", () => ({ useTranslation: () => ({ t: (k: string) => k }) }));
vi.mock("@/app/lib/survey/api", () => ({ ApiError: class extends Error {}, submitResponseApi: mocks.submit }));
vi.mock("@/app/lib/survey/captcha", () => ({ solveCaptcha: mocks.solve }));
vi.mock("@/app/lib/survey/offline-queue", () => ({
  listQueued: async () => [
    { id: "a", surveyId: "s1", payload: { answers: [], captcha: "shared" } },
    { id: "b", surveyId: "s1", payload: { answers: [], captcha: "shared" } },
    { id: "c", surveyId: "s1", payload: { answers: [] } },
  ],
  removeQueued: mocks.remove,
}));

import { OfflineSync } from "../offline-sync";

afterEach(cleanup);

describe("OfflineSync", () => {
  it("solves a fresh captcha for every queued submission that needs one", async () => {
    mocks.solve.mockResolvedValueOnce("fresh-1").mockResolvedValueOnce("fresh-2");
    render(<OfflineSync />);
    await waitFor(() => expect(mocks.remove).toHaveBeenCalledTimes(3));

    expect(mocks.submit.mock.calls.map(([, payload]) => payload.captcha)).toEqual(["fresh-1", "fresh-2", undefined]);
  });
});
