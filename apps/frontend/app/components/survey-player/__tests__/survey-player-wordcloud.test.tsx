import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, act } from "@testing-library/react";
import type { Survey } from "@/app/types/survey";

const mocks = vi.hoisted(() => ({
  submit: vi.fn<(payload: unknown) => Promise<object>>(async () => ({ id: "r1" })),
  toastError: vi.fn(),
  enqueue: vi.fn<(id: string, payload: unknown, token?: unknown) => Promise<null>>(async () => null),
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: mocks.toastError } }));
vi.mock("@/app/lib/survey/offline-queue", () => ({ enqueueSubmission: mocks.enqueue }));
vi.mock("@/app/lib/survey/track", () => ({ trackEvent: vi.fn() }));
vi.mock("@/app/i18n/context", () => ({
  useTranslation: () => ({ t: (k: string) => k, locale: "en" }),
}));
vi.mock("@/app/hooks/survey", () => ({
  useSubmitResponse: () => ({ mutateAsync: mocks.submit, isPending: false }),
  useEditResponse: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSaveDraft: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteDraft: () => ({ mutateAsync: vi.fn(async () => undefined) }),
  useBeginToken: () => ({ data: undefined }),
  useHasResponded: () => ({ data: undefined }),
}));

import { SurveyPlayer } from "../survey-player";

const cloud = { id: "w1", type: "wordcloud", title: "Mood", required: false, order: 0, sectionId: "p1" };
const text = { id: "t1", type: "short-answer", title: "Why", required: false, order: 1, sectionId: "p2" };

function survey(questions: object[] = [cloud], settings: object = {}, paged = false): Survey {
  return {
    id: "s1",
    title: "Class",
    status: "published",
    settings: { confirmationMessage: "Thanks!", ...settings },
    questions,
    sections: paged
      ? [
          { id: "p1", title: "One", order: 0 },
          { id: "p2", title: "Two", order: 1 },
        ]
      : undefined,
  } as unknown as Survey;
}

const input = () => screen.getByPlaceholderText("wordcloud.addWord");
const type = (value: string) => fireEvent.change(input(), { target: { value } });
const click = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
const sentAnswers = () =>
  mocks.submit.mock.calls.map(([payload]) => (payload as { answers: unknown }).answers);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  window.localStorage.clear();
});

describe("SurveyPlayer word cloud", () => {
  it("sends a typed word when Submit is pressed without Enter", async () => {
    render(<SurveyPlayer survey={survey()} analytics />);
    type("  happy   day ");
    await click("common.submit");

    expect(sentAnswers()).toEqual([[{ questionId: "w1", value: ["happy day"] }]]);
    expect(screen.getByText("Thanks!")).toBeTruthy();
  });

  it("sends each word once, through Add, Enter or Submit", async () => {
    render(<SurveyPlayer survey={survey()} analytics />);
    type("one");
    await click("common.add");
    type("two");
    await act(async () => {
      fireEvent.keyDown(input(), { key: "Enter" });
    });
    type("ONE");
    await click("common.submit");

    expect(sentAnswers()).toEqual([
      [{ questionId: "w1", value: ["one"] }],
      [{ questionId: "w1", value: ["two"] }],
    ]);
    expect(screen.getByText("Thanks!")).toBeTruthy();
  });

  it("stays on the form with the word when sending fails", async () => {
    mocks.submit.mockRejectedValueOnce(new Error("offline"));
    render(<SurveyPlayer survey={survey()} analytics />);
    type("happy");
    await click("common.submit");

    expect(mocks.toastError).toHaveBeenCalledWith("wordcloud.sendFailed");
    expect(screen.queryByText("Thanks!")).toBeNull();
    expect(input()).toHaveValue("happy");
  });

  it("sends a typed word on Next, satisfies required and remembers it on return", async () => {
    render(<SurveyPlayer survey={survey([{ ...cloud, required: true }, text], {}, true)} analytics />);
    await click("common.next");
    expect(screen.getByRole("alert")).toHaveTextContent("validation.required");

    type("happy");
    await click("common.next");
    expect(screen.getByText("Why")).toBeTruthy();
    expect(sentAnswers()).toEqual([[{ questionId: "w1", value: ["happy"] }]]);

    await click("common.back");
    expect(screen.getByText("happy")).toBeTruthy();
    await click("common.next");
    expect(screen.getByText("Why")).toBeTruthy();
    expect(mocks.submit).toHaveBeenCalledTimes(1);
  });

  it("sends the respondent's name with the word when a name is required", async () => {
    render(<SurveyPlayer survey={survey([cloud], { requireRespondentName: true })} analytics />);
    type("happy");
    await click("common.add");
    expect(mocks.submit).not.toHaveBeenCalled();
    expect(input()).toHaveValue("happy");

    fireEvent.change(screen.getByLabelText(/player.yourName/), { target: { value: "Ada" } });
    await click("common.submit");
    expect(mocks.submit).toHaveBeenCalledWith(expect.objectContaining({ respondentName: "Ada" }));
  });

  it("includes the typed word in a batched submission without a blur", async () => {
    render(<SurveyPlayer survey={survey([cloud], { requireRespondentToken: true })} analytics />);
    fireEvent.change(screen.getByLabelText(/player.token/), { target: { value: "T-1" } });
    type("one");
    await click("common.add");
    type("one");
    type("one more");
    await click("common.submit");

    expect(sentAnswers()).toEqual([[{ questionId: "w1", value: ["one", "one more"] }]]);
  });

  it("keeps a batched word that only duplicated a chip removed afterwards", async () => {
    render(<SurveyPlayer survey={survey()} preview />);
    type("one");
    await click("common.add");
    type("one");
    await click("wordcloud.removeWord");
    await click("common.submit");

    expect(sentAnswers()).toEqual([[{ questionId: "w1", value: ["one"] }]]);
  });

  it("queues the word and the other answers when offline", async () => {
    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    render(<SurveyPlayer survey={survey([cloud, text])} analytics />);
    fireEvent.change(screen.getAllByRole("textbox")[1], { target: { value: "because" } });
    type("happy");
    await click("common.submit");
    onLine.mockRestore();

    expect(mocks.submit).not.toHaveBeenCalled();
    expect(mocks.enqueue.mock.calls.map(([, payload]) => (payload as { answers: unknown }).answers)).toEqual([
      [{ questionId: "w1", value: ["happy"] }],
      [{ questionId: "t1", value: "because" }],
    ]);
    expect(screen.getByText("offline.queued")).toBeTruthy();
  });

  it("queues the word when the connection drops while sending", async () => {
    mocks.submit.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(<SurveyPlayer survey={survey()} analytics />);
    type("happy");
    await click("common.submit");

    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
    expect(screen.getByText("offline.queued")).toBeTruthy();
  });

  it("shows the normal confirmation when only an earlier word was queued", async () => {
    mocks.submit.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(<SurveyPlayer survey={survey([cloud, text])} analytics />);
    type("happy");
    await click("common.add");
    fireEvent.change(screen.getAllByRole("textbox")[1], { target: { value: "because" } });
    await click("common.submit");

    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Thanks!")).toBeTruthy();
  });

  it("holds the word back on Next until consent is given", async () => {
    render(<SurveyPlayer survey={survey([cloud, text], { requireConsent: true }, true)} analytics />);
    type("happy");
    await click("common.next");
    expect(mocks.submit).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("checkbox"));
    await click("common.submit");
    expect(sentAnswers()).toEqual([[{ questionId: "w1", value: ["happy"] }]]);
  });

  it("sends a word once while it is still in flight", async () => {
    let finish = () => {};
    mocks.submit.mockImplementationOnce(() => new Promise((resolve) => (finish = () => resolve({}))));
    render(<SurveyPlayer survey={survey()} analytics />);
    type("happy");
    await act(async () => {
      fireEvent.keyDown(input(), { key: "Enter" });
      fireEvent.keyDown(input(), { key: "Enter" });
    });
    expect(mocks.submit).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    expect(screen.getByText("happy")).toBeTruthy();
  });
});
