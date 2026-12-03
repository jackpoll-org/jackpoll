import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, act } from "@testing-library/react";
import type { Survey, SurveyResults } from "@/app/types/survey";

const state = vi.hoisted(() => ({
  survey: null as unknown,
  results: undefined as unknown,
  broadcast: vi.fn(),
}));

vi.mock("@/app/i18n/context", () => ({
  useTranslation: () => ({
    t: (k: string, p?: Record<string, string>) => (p ? `${k} ${JSON.stringify(p)}` : k),
  }),
}));
vi.mock("@/app/hooks/survey", () => ({
  useSurvey: () => ({ data: state.survey }),
  useSurveyResults: () => ({ data: state.results }),
}));
vi.mock("@/app/hooks/results-live", () => ({ useLiveResultsSocket: () => undefined }));
vi.mock("@/app/hooks/live", () => ({
  useCountdown: () => null,
  useCountdownFraction: () => 1,
  useLiveRoster: () => [],
  useSetLiveState: () => ({ mutate: state.broadcast }),
  useStartLiveSession: () => ({ mutateAsync: async () => ({ id: "session-1" }), isPending: false }),
}));
vi.mock("@/app/lib/live/sound", () => ({ playReveal: vi.fn(), playTick: vi.fn() }));
vi.mock("../lobby-view", () => ({
  LobbyView: ({ onStart }: { onStart: () => void }) => <button onClick={onStart}>start</button>,
}));
vi.mock("../countdown-overlay", () => ({ CountdownOverlay: () => null }));
vi.mock("../leaderboard", () => ({ Leaderboard: () => null }));
vi.mock("../podium", () => ({ Podium: () => null }));
vi.mock("../survey-logo", () => ({ SurveyLogo: () => null }));

import { PresenterView } from "../presenter-view";

function results(firstAnswered: number, secondAnswered: number): SurveyResults {
  return {
    surveyId: "s1",
    title: "Optics",
    totalResponses: 40,
    questions: [
      { questionId: "q1", answered: firstAnswered },
      { questionId: "q2", answered: secondAnswered },
    ],
  } as unknown as SurveyResults;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("PresenterView with livePages", () => {
  it("opens a whole page and counts its most answered question", async () => {
    state.survey = {
      id: "s1",
      title: "Optics",
      settings: { isQuiz: true, liveMode: true, livePages: true, liveQuestionSeconds: 0 },
      sections: [],
      questions: [
        { id: "q1", type: "short-answer", title: "Light in water travels", required: false, order: 0 },
        { id: "q2", type: "short-answer", title: "Why?", required: false, order: 1 },
      ],
    } as unknown as Survey;
    state.results = results(0, 0);
    const { rerender } = render(<PresenterView surveyId="s1" />);

    await act(async () => fireEvent.click(screen.getByText("start")));
    expect(state.broadcast).toHaveBeenLastCalledWith({ index: 0, phase: "countdown" });
    expect(screen.getByText('live.pageOf {"current":"1","total":"1"}')).toBeTruthy();
    expect(screen.getByText("Light in water travels")).toBeTruthy();
    expect(screen.getByText("Why?")).toBeTruthy();

    state.results = results(1, 2);
    rerender(<PresenterView surveyId="s1" />);
    expect(screen.getByText('live.answeredCount {"count":"2"}')).toBeTruthy();
  });
});
