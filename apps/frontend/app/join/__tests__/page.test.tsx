import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ mutateAsync: vi.fn() }));

vi.mock("@/app/i18n/context", () => ({ useTranslation: () => ({ t: (k: string) => k, locale: "en" }) }));
vi.mock("@/app/components/legal/legal-links", () => ({ LegalLinks: () => null }));
vi.mock("@/app/components/common/language-switcher", () => ({ LanguageSwitcher: () => null }));
vi.mock("@/app/components/survey-player/respondent-theme-toggle", () => ({ RespondentThemeToggle: () => null }));
vi.mock("@/app/hooks/survey", () => ({
  useResolveAccessCode: () => ({ mutateAsync: mocks.mutateAsync, isPending: false }),
}));

import JoinPage from "../page";

describe("JoinPage", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    window.history.replaceState(null, "", "/");
  });

  it("shows why a code from the link was refused", async () => {
    window.history.replaceState(null, "", "/join?code=abc");
    mocks.mutateAsync.mockRejectedValue(new Error("This survey is no longer accepting responses."));
    render(<JoinPage />);
    expect(await screen.findByText("This survey is no longer accepting responses.")).toBeTruthy();
  });
});
