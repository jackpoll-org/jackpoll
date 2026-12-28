import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, act } from "@testing-library/react";
import type { Survey } from "@/app/types/survey";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/app/i18n/context", () => ({ useTranslation: () => ({ t: (k: string) => k, locale: "en" }) }));
vi.mock("@/app/hooks/survey", () => ({
  useSubmitResponse: () => ({ mutateAsync: vi.fn(async () => ({ id: "r1" })), isPending: false }),
  useEditResponse: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSaveDraft: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteDraft: () => ({ mutateAsync: vi.fn(async () => undefined) }),
  useBeginToken: () => ({ data: undefined }),
  useHasResponded: () => ({ data: undefined }),
}));

import { SurveyPlayer } from "../survey-player";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("SurveyPlayer confirmation message", () => {
  it("renders Markdown together with the respondent's answer", async () => {
    const survey = {
      id: "s1",
      title: "Class",
      status: "published",
      settings: { confirmationMessage: "# Thanks {{q1}}\n\n**See you** [here](https://example.org)\n\n- one\n- two" },
      questions: [{ id: "q1", type: "short-answer", title: "Name", required: false, order: 0 }],
    } as unknown as Survey;
    render(<SurveyPlayer survey={survey} />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Jörg" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "common.submit" }));
    });

    expect(screen.getByRole("heading", { name: "Thanks Jörg" })).toBeTruthy();
    expect(screen.getByText("See you").tagName).toBe("STRONG");
    expect(screen.getByRole("link", { name: "here" })).toHaveAttribute("href", "https://example.org");
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });
});
