import type { Question, QuestionPool, Survey } from "@/app/types/survey";
import { isAnswerable } from "./content-block";
import { isAutoScored, isManuallyGraded, maxPointsFor } from "./grading";
import { getLogicRule } from "./logic";
import { buildAllPages, sectionKey, type SurveyPage } from "./pagination";

// Mirrored by QuestionPools.java.
const MAX_CELLS = 50_000_000;

export interface ActivePool {
  config: QuestionPool;
  candidates: Question[];
  target: number | null;
}

export function poolCandidates(survey: Survey, sectionId: string | null): Question[] {
  const key = sectionKey(sectionId);
  return survey.questions.filter(
    (q) => isAnswerable(q.type) && q.type !== "wordcloud" && !getLogicRule(q) && sectionKey(q.sectionId) === key,
  );
}

export function activePools(survey: Survey): ActivePool[] {
  const { questionPools, liveMode, isQuiz } = survey.settings;
  if (liveMode || !questionPools?.length) return [];
  return questionPools.flatMap((config) => {
    const candidates = poolCandidates(survey, config.sectionId);
    if (config.count < 1 || config.count >= candidates.length) return [];
    return [{ config, candidates, target: isQuiz ? (config.points ?? null) : null }];
  });
}

export function undrawn(survey: Survey, drawn?: readonly string[] | null): Set<string> {
  if (!drawn) return new Set();
  return new Set(
    activePools(survey).flatMap((pool) => pool.candidates.filter((q) => !drawn.includes(q.id)).map((q) => q.id)),
  );
}

export function drawnPages(survey: Survey, drawn?: readonly string[] | null): SurveyPage[] {
  const hidden = undrawn(survey, drawn);
  return buildAllPages(survey).map((page) => ({ ...page, questions: page.questions.filter((q) => !hidden.has(q.id)) }));
}

export function questionPoints(survey: Survey, question: Question): number {
  if (!survey.settings.isQuiz) return 0;
  return isAutoScored(question) || isManuallyGraded(question) ? maxPointsFor(question) : 0;
}

export function pickDraw(points: readonly number[], count: number, target: number | null): number[] | null {
  if (target === null) return points.slice(0, count).map((_, i) => i);
  const step = points.reduce((g, p) => gcd(g, p), target);
  const goal = step === 0 ? 0 : target / step;
  if ((points.length + 1) * (count + 1) * (goal + 1) > MAX_CELLS) return null;
  const weights = points.map((p) => (step === 0 ? 0 : p / step));
  const mask = (BigInt(1) << BigInt(goal + 1)) - BigInt(1);
  const n = weights.length;
  const reach: bigint[][] = Array.from({ length: n + 1 }, () => new Array<bigint>(count + 1).fill(BigInt(0)));
  reach[n][0] = BigInt(1);
  for (let i = n - 1; i >= 0; i--) {
    for (let k = 0; k <= count; k++) {
      const skip = reach[i + 1][k];
      const take = k > 0 && weights[i] <= goal ? (reach[i + 1][k - 1] << BigInt(weights[i])) & mask : BigInt(0);
      reach[i][k] = skip | take;
    }
  }
  const has = (bits: bigint, sum: number) => sum >= 0 && ((bits >> BigInt(sum)) & BigInt(1)) === BigInt(1);
  if (!has(reach[0][count], goal)) return null;
  const picked: number[] = [];
  let left = goal;
  for (let i = 0; i < n && picked.length < count; i++) {
    const k = count - picked.length;
    if (weights[i] <= left && has(reach[i + 1][k - 1], left - weights[i])) {
      picked.push(i);
      left -= weights[i];
    }
  }
  return picked;
}

/** How many draws reach the target, capped at 2; null when it is too large to count. */
export function countDraws(points: readonly number[], count: number, target: number): number | null {
  const step = points.reduce((g, p) => gcd(g, p), target);
  if (step === 0) return points.length >= count ? 2 : 0;
  const goal = target / step;
  if ((points.length + 1) * (count + 1) * (goal + 1) > MAX_CELLS) return null;
  const ways = Array.from({ length: count + 1 }, () => new Uint8Array(goal + 1));
  ways[0][0] = 1;
  for (const p of points) {
    const w = p / step;
    for (let k = count; k >= 1; k--) {
      for (let s = goal; s >= w; s--) {
        ways[k][s] = Math.min(2, ways[k][s] + ways[k - 1][s - w]);
      }
    }
  }
  return ways[count][goal];
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}
