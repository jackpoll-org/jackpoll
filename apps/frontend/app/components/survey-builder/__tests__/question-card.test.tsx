import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import type { Question, Survey } from "@/app/types/survey";

const mock = { survey: {} as Survey, setQuestionSection: vi.fn(), updateQuestion: vi.fn() };

vi.mock("../builder-context", () => ({
  useBuilder: () => ({
    ...mock,
    removeQuestion: vi.fn(),
    moveQuestion: vi.fn(),
    focusByQuestion: new Map(),
    attemptedSave: false,
    setFocus: vi.fn(),
  }),
}));
vi.mock("@/app/i18n/context", () => ({
  useTranslation: () => ({
    t: (k: string, vars?: Record<string, string>) => (k === "builder.page.numbered" ? `Page ${vars?.n}` : k),
  }),
}));
vi.mock("../collab-text-input", () => ({ CollabTextInput: () => null }));
vi.mock("@/app/components/ui/select", () => ({
  Select: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: ReactNode }) => <ul aria-label="pages">{children}</ul>,
  SelectItem: ({ value, children }: { value: string; children: ReactNode }) => (
    <li data-value={value}>{children}</li>
  ),
}));

import { QuestionCard } from "../question-card";

afterEach(cleanup);

function question(sectionId: string | null): Question {
  return { id: "q0", type: "short-answer", title: "q0", required: false, order: 0, sectionId };
}

function survey(questions: Question[], sections: { id: string; title?: string }[], settings = {}): Survey {
  return {
    id: "s1",
    ownerId: "o1",
    title: "T",
    status: "draft",
    settings: settings as Survey["settings"],
    questions,
    sections: sections.map((s, order) => ({ ...s, order })),
    createdAt: "",
    updatedAt: "",
  };
}

function pageOptions(q: Question) {
  render(<QuestionCard question={q} index={0} total={1} collapsed={false} onToggleCollapsed={vi.fn()} />);
  return [...screen.getByRole("list", { name: "pages" }).querySelectorAll("li")].map((li) => [
    li.dataset.value,
    li.textContent,
  ]);
}

describe("QuestionCard page dropdown", () => {
  it("offers Page 1 as __none__ and numbers sections from 2 while Page 1 exists", () => {
    const q = question(null);
    mock.survey = survey([q], [{ id: "a" }, { id: "b", title: "Demographics" }]);
    expect(pageOptions(q)).toEqual([
      ["__none__", "Page 1"],
      ["a", "Page 2"],
      ["b", "Demographics"],
    ]);
  });

  it("drops __none__ and numbers sections from 1 once Page 1 is gone", () => {
    const q = question("a");
    mock.survey = survey([q], [{ id: "a" }, { id: "b" }]);
    expect(pageOptions(q)).toEqual([
      ["a", "Page 1"],
      ["b", "Page 2"],
    ]);
  });

  it("keeps Page 1 when only its title holds it", () => {
    const q = question("a");
    mock.survey = survey([q], [{ id: "a" }], { firstPageTitle: "Intro" });
    expect(pageOptions(q)).toEqual([
      ["__none__", "Page 1"],
      ["a", "Page 2"],
    ]);
  });
});

describe("QuestionCard type menu", () => {
  const short: Question = { ...question(null), correctAnswers: ["Paris"], settings: { answerPoints: { Paris: 2 } } };

  function openMenu(q: Question, settings = {}) {
    mock.updateQuestion.mockClear();
    mock.survey = survey([q], [], settings);
    render(<QuestionCard question={q} index={0} total={1} collapsed={false} onToggleCollapsed={vi.fn()} />);
    fireEvent.keyDown(screen.getByRole("button", { name: /builder.question.changeType/ }), { key: "Enter" });
  }

  it("switches the type and everything that depends on it in one update", () => {
    openMenu(short, { isQuiz: true });
    fireEvent.click(screen.getByRole("menuitem", { name: "qtype.long-answer" }));
    expect(mock.updateQuestion).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "builder.question.changeTypeConfirm" }));
    expect(mock.updateQuestion.mock.calls).toEqual([
      ["q0", { type: "long-answer", correctAnswers: null, caseSensitiveAnswers: null, settings: {} }],
    ]);
  });

  it("switches without asking when nothing is lost", () => {
    openMenu({ ...short, correctAnswers: null, settings: {} });
    fireEvent.click(screen.getByRole("menuitem", { name: "qtype.long-answer" }));
    expect(mock.updateQuestion).toHaveBeenCalledOnce();
  });

  it("offers the other choice types for a choice question", () => {
    openMenu({ ...question(null), type: "checkboxes", options: [] });
    expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["qtype.multiple-choice", "qtype.dropdown"]);
  });

  it("blocks long answers in a quiz that stores no responses", () => {
    openMenu(short, { isQuiz: true, doNotStoreResponses: true });
    expect(screen.getByRole("menuitem", { name: "qtype.long-answer" })).toHaveAttribute("aria-disabled", "true");
  });

  it("shows a plain label when there is nothing to switch to", () => {
    const choice: Question = { ...question(null), type: "multiple-choice", options: [] };
    mock.survey = survey([choice], [], { isQuiz: true, liveMode: true });
    render(<QuestionCard question={choice} index={0} total={1} collapsed={false} onToggleCollapsed={vi.fn()} />);
    expect(screen.getByText("qtype.multiple-choice")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /builder.question.changeType/ })).toBeNull();
  });
});

describe("QuestionCard live results switch", () => {
  const cloud: Question = { id: "w1", type: "wordcloud", title: "Words", required: false, order: 0, sectionId: null };

  it("shows the switch for a word cloud when only the combined word cloud is on", () => {
    mock.survey = survey([cloud], [], { postSubmitCombinedWordcloud: true });
    render(<QuestionCard question={cloud} index={0} total={1} collapsed={false} onToggleCollapsed={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "builder.question.more" }));
    expect(screen.getByText("builder.showInLiveResults")).toBeTruthy();
  });

  it("hides the switch when neither live results nor the combined word cloud is on", () => {
    mock.survey = survey([cloud], [], {});
    render(<QuestionCard question={cloud} index={0} total={1} collapsed={false} onToggleCollapsed={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "builder.question.more" }));
    expect(screen.queryByText("builder.showInLiveResults")).toBeNull();
  });

  it("hides the switch for other questions while the combined word cloud is on", () => {
    const choice: Question = { id: "c1", type: "multiple-choice", title: "Pick", required: false, order: 0, sectionId: null, options: [] };
    mock.survey = survey([choice], [], { showLiveResults: true, postSubmitCombinedWordcloud: true });
    render(<QuestionCard question={choice} index={0} total={1} collapsed={false} onToggleCollapsed={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "builder.question.more" }));
    expect(screen.queryByText("builder.showInLiveResults")).toBeNull();
  });

  it("shows the switch for a choice question shown as a word cloud while the combined word cloud is on", () => {
    const choice: Question = {
      id: "c1", type: "multiple-choice", title: "Pick", required: false, order: 0, sectionId: null, options: [],
      settings: { resultChart: "wordcloud" },
    };
    mock.survey = survey([choice], [], { postSubmitCombinedWordcloud: true });
    render(<QuestionCard question={choice} index={0} total={1} collapsed={false} onToggleCollapsed={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "builder.question.more" }));
    expect(screen.getByText("builder.showInLiveResults")).toBeTruthy();
  });

  it("hides the switch for a scored quiz choice question shown as a word cloud", () => {
    const choice: Question = {
      id: "c1", type: "multiple-choice", title: "Pick", required: false, order: 0, sectionId: null,
      options: [{ id: "o1", label: "A" }], correctAnswers: ["o1"], settings: { resultChart: "wordcloud" },
    };
    mock.survey = survey([choice], [], { isQuiz: true, postSubmitCombinedWordcloud: true });
    render(<QuestionCard question={choice} index={0} total={1} collapsed={false} onToggleCollapsed={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "builder.question.more" }));
    expect(screen.queryByText("builder.showInLiveResults")).toBeNull();
  });
});
