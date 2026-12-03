import type { Survey } from "@/app/types/survey";
import { isAnswerable } from "@/app/lib/survey/content-block";
import { buildAllPages, questionsInPageOrder, type SurveyPage } from "@/app/lib/survey/pagination";

/**
 * The slides a live session steps through, in order. Each slide is one
 * question or content block, or with `livePages` a whole page of the player.
 * Presenter, participants and the backend (SurveyPages.liveSlides) must build
 * this list the same way so the broadcast index points at the same slide
 * everywhere.
 */
export function liveSlides(survey: Survey): SurveyPage[] {
  if (survey.settings.livePages) {
    return buildAllPages(survey).filter((page) => page.questions.length > 0);
  }
  return questionsInPageOrder(survey).map((question) => ({
    sectionId: question.sectionId ?? null,
    questions: [question],
  }));
}

/** An info slide (only content blocks): shown on the presenter, never answered or timed. */
export function isInfoSlide(slide: SurveyPage | undefined): boolean {
  return !!slide && !slide.questions.some((q) => isAnswerable(q.type));
}

/**
 * 1-based number of the answerable slide at `index`, counting only slides
 * with something to answer, plus the total count.
 */
export function questionNumber(
  slides: SurveyPage[],
  index: number,
): { current: number; total: number } {
  const answerable = slides.map((slide) => !isInfoSlide(slide));
  return {
    current: answerable.slice(0, index + 1).filter(Boolean).length,
    total: answerable.filter(Boolean).length,
  };
}
