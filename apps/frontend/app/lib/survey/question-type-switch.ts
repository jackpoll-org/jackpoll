import type { Question, QuestionType } from "@/app/types/survey";
import { correctFromPoints, isPoll, optionPoints } from "./grading";
import { getValidationRules, rulesForType, type AnswerValue } from "./validation";

const SWITCH_GROUPS: readonly QuestionType[][] = [
  ["short-answer", "long-answer"],
  ["multiple-choice", "checkboxes", "dropdown"],
];

const DROPPED_SETTINGS: Partial<Record<QuestionType, readonly string[]>> = {
  "long-answer": ["answerPoints", "manualGrading"],
  "multiple-choice": ["partialCredit"],
  dropdown: ["partialCredit"],
};

export function switchableTypes(type: QuestionType): QuestionType[] {
  return (SWITCH_GROUPS.find((group) => group.includes(type)) ?? []).filter((other) => other !== type);
}

function switchedSettings(question: Question, type: QuestionType, isQuiz: boolean): Record<string, unknown> {
  const dropped = DROPPED_SETTINGS[type] ?? [];
  const settings = Object.fromEntries(Object.entries(question.settings ?? {}).filter(([key]) => !dropped.includes(key)));
  const validation = getValidationRules(question).filter((rule) => rulesForType(type).includes(rule.type));
  return {
    ...settings,
    ...(settings.validation ? { validation } : {}),
    ...(type === "short-answer" && isQuiz && !isPoll(question) ? { manualGrading: true } : {}),
  };
}

function switchedAnswerKey(question: Question, type: QuestionType): string[] {
  const points = optionPoints(question);
  if (points) return correctFromPoints({ ...question, type }, points);
  const correct = question.correctAnswers ?? [];
  if (type === "checkboxes") return correct;
  return (question.options ?? []).map((o) => o.id).filter((id) => correct.includes(id)).slice(0, 1);
}

export function switchType(question: Question, type: QuestionType, isQuiz: boolean): Partial<Question> {
  const patch = { type, settings: switchedSettings(question, type, isQuiz) };
  if (type === "short-answer") return patch;
  if (type === "long-answer") return { ...patch, correctAnswers: null, caseSensitiveAnswers: null };
  if (type !== "checkboxes" && question.type !== "checkboxes") return { type };
  return {
    ...patch,
    correctAnswers: switchedAnswerKey(question, type),
    ...(type === "checkboxes" ? { options: question.options?.map((o) => ({ ...o, capacity: null })) } : {}),
  };
}

export function switchLosesSetup(question: Question, type: QuestionType, isQuiz: boolean): boolean {
  const next = { ...question, ...switchType(question, type, isQuiz) };
  const key = (q: Question) => (q.correctAnswers ?? []).filter((c) => c.trim() !== "").length;
  const limits = (q: Question) => (q.options ?? []).filter((o) => o.capacity != null).length;
  return (
    key(next) < key(question) ||
    limits(next) < limits(question) ||
    getValidationRules(next).length < getValidationRules(question).length
  );
}

export function fitAnswers(
  questions: readonly Question[],
  answers: Record<string, AnswerValue>,
): Record<string, AnswerValue> {
  const types = new Map(questions.map((q) => [q.id, q.type]));
  return Object.fromEntries(
    Object.entries(answers).flatMap(([id, value]): [string, AnswerValue][] => {
      const type = types.get(id);
      if (type === "checkboxes" && typeof value === "string") return [[id, [value]]];
      if ((type === "multiple-choice" || type === "dropdown") && Array.isArray(value)) {
        return value.length === 1 ? [[id, value[0] as string]] : [];
      }
      return [[id, value]];
    }),
  );
}
