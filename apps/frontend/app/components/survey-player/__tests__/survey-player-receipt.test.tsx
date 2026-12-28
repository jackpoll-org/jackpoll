import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, act } from "@testing-library/react";
import type { Survey } from "@/app/types/survey";
import { EMAIL_PATTERN } from "@/app/lib/survey/validation";

const submit = vi.hoisted(() => vi.fn(async (request: { respondentEmail?: string }) => ({ id: "r1", ...request })));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/app/i18n/context", () => ({ useTranslation: () => ({ t: (k: string) => k, locale: "en" }) }));
vi.mock("@/app/hooks/survey", () => ({
  useSubmitResponse: () => ({ mutateAsync: submit, isPending: false }),
  useEditResponse: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSaveDraft: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteDraft: () => ({ mutateAsync: vi.fn(async () => undefined) }),
  useBeginToken: () => ({ data: undefined }),
  useHasResponded: () => ({ data: undefined }),
}));

import { SurveyPlayer } from "../survey-player";

afterEach(() => {
  cleanup();
  submit.mockClear();
  window.localStorage.clear();
});

function emailQuestion(id: string, order: number, extra = {}) {
  return {
    id,
    type: "short-answer",
    title: id,
    required: false,
    order,
    settings: { validation: [{ type: "pattern", pattern: EMAIL_PATTERN }] },
    ...extra,
  };
}

function renderSurvey(respondentReceipts: boolean, extra = {}) {
  const survey = {
    id: "s1",
    title: "Event",
    status: "published",
    settings: { respondentReceipts },
    questions: [emailQuestion("q1", 0)],
    ...extra,
  } as unknown as Survey;
  render(<SurveyPlayer survey={survey} analytics />);
  fireEvent.change(screen.getAllByRole("textbox")[0], { target: { value: "ada@example.org" } });
}

async function submittedEmail() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "common.submit" }));
  });
  expect(submit).toHaveBeenCalledTimes(1);
  return submit.mock.calls[0][0].respondentEmail;
}

describe("SurveyPlayer receipt address", () => {
  it("takes the address over from the email question with one click", async () => {
    renderSurvey(true);
    fireEvent.click(screen.getByRole("button", { name: "receipt.use" }));
    expect(screen.getByLabelText("receipt.label")).toHaveValue("ada@example.org");
    expect(screen.queryByRole("button", { name: "receipt.use" })).toBeNull();
    expect(await submittedEmail()).toBe("ada@example.org");
  });

  it("sends no receipt unless the respondent asks for one", async () => {
    renderSurvey(true);
    expect(screen.getByLabelText("receipt.label")).toHaveValue("");
    expect(await submittedEmail()).toBeUndefined();
  });

  it("starts over with the next person's address", async () => {
    renderSurvey(true);
    fireEvent.change(screen.getByLabelText("receipt.label"), { target: { value: "typed@example.org" } });
    expect(await submittedEmail()).toBe("typed@example.org");
    fireEvent.click(screen.getByRole("button", { name: "player.submitAnother" }));
    expect(screen.getByLabelText("receipt.label")).toHaveValue("");
  });

  it("prefers the email question on the earlier page over one added before it", async () => {
    renderSurvey(true, {
      sections: [
        { id: "p1", title: "You", order: 0 },
        { id: "p2", title: "Guest", order: 1 },
      ],
      questions: [
        emailQuestion("guest", 0, { sectionId: "p2" }),
        emailQuestion("mine", 1, { sectionId: "p1" }),
      ],
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "common.next" }));
    });
    fireEvent.change(screen.getAllByRole("textbox")[0], { target: { value: "guest@example.org" } });
    fireEvent.click(screen.getByRole("button", { name: "receipt.use" }));
    expect(screen.getByLabelText("receipt.label")).toHaveValue("ada@example.org");
  });

  it("sends the language chosen for the survey", async () => {
    renderSurvey(true, { languages: ["de", "en"], defaultLanguage: "de" });
    await submittedEmail();
    expect(submit.mock.calls[0][0]).toMatchObject({ locale: "en" });
    cleanup();
    submit.mockClear();
    renderSurvey(true, { languages: ["de", "fr"], defaultLanguage: "de" });
    await submittedEmail();
    expect(submit.mock.calls[0][0]).toMatchObject({ locale: "de" });
  });

  it("does not send the address when receipts are off", async () => {
    renderSurvey(false);
    expect(await submittedEmail()).toBeUndefined();
  });
});
