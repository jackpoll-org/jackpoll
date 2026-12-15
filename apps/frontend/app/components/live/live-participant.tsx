"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { motion } from "framer-motion";
import { Check, Loader2, Presentation, X } from "lucide-react";
import { InlineText } from "@/app/components/common/inline-text";
import { Card, CardContent, CardHeader, CardTitle } from "@/app/components/ui/card";
import { Button } from "@/app/components/ui/button";
import { Input } from "@/app/components/ui/input";
import { Label } from "@/app/components/ui/label";
import { Spinner } from "@/app/components/ui/spinner";
import { CountUp, useAnimatedNumber } from "./count-up";
import { CountdownOverlay } from "./countdown-overlay";
import { Leaderboard } from "./leaderboard";
import { TimerRing } from "./timer-ring";
import { answerTile } from "@/app/lib/live/answer-tiles";
import { QUIZ_GAME_DEFAULT_SECONDS } from "@/app/lib/live/quiz-game";
import { plainInline } from "@/app/lib/survey/inline-format";
import { isPoll } from "@/app/lib/survey/grading";
import { playCorrect, playTick, playWrong } from "@/app/lib/live/sound";
import { getQuestionTypeDefinition } from "@/app/components/question-types/registry";
import { useCountdown, useCountdownFraction, useJoinLive, useLivePresence } from "@/app/hooks/live";
import type { LivePhase } from "@/app/lib/live/messages";
import { useBeginToken, useSubmitResponse } from "@/app/hooks/survey";
import { altchaChallengeUrl, getLiveScoreApi } from "@/app/lib/survey/api";
import { validCaptcha } from "@/app/lib/survey/captcha";
import { getClientId } from "@/app/lib/survey/client-id";
import { prefersReducedMotion } from "@/app/lib/survey/a11y";
import { isEmpty, validateAnswer, type AnswerValue } from "@/app/lib/survey/validation";
import { isAnswerable } from "@/app/lib/survey/content-block";
import type { SurveyPage } from "@/app/lib/survey/pagination";
import type { Question, Survey } from "@/app/types/survey";
import { useTranslation } from "@/app/i18n/context";
import { localizeServerError } from "@/app/i18n/server-errors";
import { AltchaWidget } from "@/app/components/survey-player/altcha-widget";
import { isInfoSlide, liveSlides, questionNumber } from "@/app/lib/live/slides";
import { PageSlideForm } from "./page-slide-form";

// Big tap-to-answer buttons for single-choice questions (quiz feel, #97).
const BIG_CHOICE_TYPES = new Set<Question["type"]>(["multiple-choice", "dropdown"]);

function askedQuestions(slide: SurveyPage | undefined): Question[] {
  return slide?.questions.filter((q) => isAnswerable(q.type)) ?? [];
}

/** A slide counts as a poll when none of its questions is scored. */
function isPollSlide(slide: SurveyPage | undefined): boolean {
  return !!slide && askedQuestions(slide).every(isPoll);
}

/** Several questions score together, so their points are not one right or wrong. */
function scoresTogether(slide: SurveyPage | undefined): boolean {
  return askedQuestions(slide).length > 1;
}

/** Time-to-answer for the speed bonus (module-level so it's clearly a callback). */
function elapsedSince(startedAt: number | null): number | undefined {
  return startedAt != null ? Date.now() - startedAt : undefined;
}

/**
 * Presenter-paced live participant (#99). Shows only the question the host is
 * presenting; the respondent answers, it's submitted live, and they wait for the
 * host to advance. In quiz mode (#97) single-choice questions render as big
 * tap-to-answer buttons and the respondent enters a name first (for the
 * leaderboard).
 */
export function LiveParticipant({ survey }: { survey: Survey }) {
  const { t } = useTranslation();
  const isQuiz = !!survey.settings.isQuiz;
  // Same slide list as the presenter (questions + info slides) so the
  // broadcast index points at the same slide here.
  const questions = useMemo(() => liveSlides(survey), [survey]);
  // Phones show only the answer buttons; the question is on the big screen.
  const hideQuestion = !!survey.settings.liveHideQuestionOnDevices;
  const [index, setIndex] = useState<number | null>(null);
  const [phase, setPhase] = useState<LivePhase>("lobby");
  const [values, setValues] = useState<Record<string, AnswerValue>>({});
  const [answeredIndex, setAnsweredIndex] = useState<number | null>(null);
  const [unscored, setUnscored] = useState<{ index: number; questionId: string } | null>(null);
  const [scoreFailed, setScoreFailed] = useState(false);
  // Feedback after each answer: points earned this question, running total, and
  // consecutive-correct streak.
  const [lastScore, setLastScore] = useState<number | null>(null);
  const [total, setTotal] = useState(0);
  const [streak, setStreak] = useState(0);
  // When the current question was revealed (for the timer + time-to-answer).
  const [startedAt, setStartedAt] = useState<number | null>(null);
  // A name and/or token is collected once, before anything else (also for late
  // joiners): quiz mode needs the name for the leaderboard, and a survey may
  // require either (#15, #16).
  const asksName = isQuiz || !!survey.settings.requireRespondentName;
  const asksToken = !!survey.settings.requireRespondentToken;
  const [name, setName] = useState("");
  const [token, setToken] = useState(() =>
    typeof window === "undefined"
      ? ""
      : (new URLSearchParams(window.location.search).get("token")?.trim() ?? ""),
  );
  const [joined, setJoined] = useState(!asksName && !asksToken);
  const submit = useSubmitResponse(survey.id);
  const joinLive = useJoinLive(survey.id);
  // Begin token satisfies a survey's minimum-submit-time check (not single-use).
  const beginToken = useBeginToken(survey.id, true).data;
  // Solved once, right after joining (like a Cloudflare-style gate) rather
  // than per-answer — every per-question `send()` reuses this same token,
  // since the backend re-verifies it cryptographically instead of consuming
  // it (#). Without this, live/instant answers used to 400 with no captcha.
  const requireCaptcha = !!survey.settings.requireCaptcha;
  const [captcha, setCaptcha] = useState<string | null>(null);

  // Announce presence to the presenter's lobby, then keep re-announcing every
  // few seconds while waiting — so a player who joined before the presenter
  // opened the lobby still shows up once the presenter is listening.
  useEffect(() => {
    if (!joined || phase !== "lobby" || !name.trim()) return;
    const announce = () => joinLive.mutate(name.trim());
    announce();
    const id = setInterval(announce, 4000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [joined, phase]);

  // Per-question timer (live quiz only). 0 = no timer.
  // A never-configured timer (null/undefined) defaults to a working timer
  // rather than silently disappearing; an explicit 0 (host opted out) stays 0.
  const seconds = isQuiz ? survey.settings.liveQuestionSeconds ?? QUIZ_GAME_DEFAULT_SECONDS : 0;
  const remaining = useCountdown(startedAt, seconds);
  const timerFraction = useCountdownFraction(startedAt, seconds);
  const expired = remaining === 0;
  // Called unconditionally (rules of hooks) even though only the reveal
  // screen below renders it, so the running total counts up smoothly.
  const displayTotal = useAnimatedNumber(total);

  useLivePresence(survey.id, true, (state) => {
    setIndex((prev) => {
      if (prev !== state.index) {
        setValues({});
        setAnsweredIndex(null);
        setLastScore(null);
        // Timer starts once the real "question" phase arrives, not on index
        // change — the countdown (if any) plays first with no timer running.
        setStartedAt(null);
      }
      return state.index;
    });
    setPhase((prevPhase) => {
      if (state.phase === "question" && prevPhase !== "question") {
        setStartedAt(Date.now());
      }
      return state.phase;
    });
  });

  const slide = index != null ? questions[index] : undefined;
  const question = slide?.questions[0];
  const isPage = (slide?.questions.length ?? 0) > 1;
  const numbering = questionNumber(questions, index ?? 0);
  const heading = isPage
    ? <InlineText
        text={slide?.title}
        fallback={t("live.pageOf", { current: String(numbering.current), total: String(numbering.total) })}
      />
    : <InlineText text={question?.title} fallback={t("player.untitledQuestion")} />;
  // A page shows its question titles even when phones hide the question text,
  // so participants can tell its questions apart.
  const showHeading = (isPage || !hideQuestion) && !!heading;
  const setAnswer = (questionId: string, answer: AnswerValue) =>
    setValues((prev) => ({ ...prev, [questionId]: answer }));
  const info = isInfoSlide(slide);
  const answered = answeredIndex === index;

  // Countdown tick in the last 3 seconds, mirroring the host's cue.
  useEffect(() => {
    if (isQuiz && phase === "question" && !info && !answered && remaining != null && remaining > 0 && remaining <= 3) {
      playTick();
    }
  }, [remaining, isQuiz, phase, info, answered]);

  // Rendered on the earliest screens (name entry / lobby / waiting-to-start)
  // so it's solved before the first question ever arrives; disappears once
  // verified instead of lingering on every screen.
  const captchaGate = requireCaptcha && !captcha ? (
    <AltchaWidget
      challengeUrl={altchaChallengeUrl(survey.id)}
      onVerified={setCaptcha}
    />
  ) : null;

  // The server hands out points only once the question is closed, so the
  // correct option can't be read off a fast answerer's phone before then. A
  // presenter who skips the reveal still settles the score on the next slide.
  useEffect(() => {
    if (!isQuiz || !unscored) return;
    const current = unscored.index === index;
    if (current && phase !== "reveal" && phase !== "results") return;
    let cancelled = false;
    (async () => {
      for (let attempt = 0; attempt < 4; attempt++) {
        if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
        if (cancelled) return;
        const res = await getLiveScoreApi(survey.id, getClientId(), unscored.questionId);
        if (cancelled) return;
        if (res.success && res.data) {
          const gained = res.data.score ?? 0;
          const poll = isPollSlide(questions[unscored.index]);
          const together = scoresTogether(questions[unscored.index]);
          setUnscored(null);
          setTotal((prevTotal) => prevTotal + gained);
          if (!together) {
            setStreak((prevStreak) => (gained > 0 ? prevStreak + 1 : poll ? prevStreak : 0));
          }
          if (current) {
            setLastScore(gained);
            if (poll || together) return;
            if (gained > 0) playCorrect();
            else playWrong();
          }
          return;
        }
        if (attempt === 3) {
          setScoreFailed(true);
          toast.error(localizeServerError(res.error ?? "Failed to load your score"));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, index, unscored]);

  async function send(answers: Record<string, AnswerValue>) {
    if (!slide || !question || expired) return;
    const asked = slide.questions.filter((q) => isAnswerable(q.type));
    for (const q of asked) {
      const error = validateAnswer(q, answers[q.id], t);
      if (error) {
        toast.error(isPage ? `${plainInline(q.title) || t("player.untitledQuestion")}: ${error}` : error);
        return;
      }
    }
    const sent = isPage
      ? asked
          .filter((q) => !isEmpty(answers[q.id]))
          .map((q) => ({ questionId: q.id, value: answers[q.id] }))
      : [{ questionId: question.id, value: answers[question.id] }];
    if (sent.length === 0) {
      toast.error(t("live.answerFirst"));
      return;
    }
    if (requireCaptcha && !captcha) {
      toast.error(t("spam.captchaRequired"));
      return;
    }
    try {
      await submit.mutateAsync({
        answers: sent,
        respondentName: asksName && name.trim() ? name.trim() : undefined,
        respondentToken: asksToken ? token.trim() : undefined,
        durationMs: elapsedSince(startedAt),
        clientId: getClientId(),
        beginToken: beginToken ?? undefined,
        captcha: requireCaptcha && captcha ? await validCaptcha(survey.id, captcha) : undefined,
      });
      setAnsweredIndex(index);
      if (index != null) {
        setScoreFailed(false);
        setUnscored({ index, questionId: sent[0].questionId });
      }
    } catch (err) {
      if (asksToken && err instanceof Error && err.message === localizeServerError("This token is not valid.")) {
        setJoined(false);
      }
      toast.error(err instanceof Error ? err.message : t("live.sendFailed"));
    }
  }

  // Ask for the name and/or token before the first question.
  if (!joined) {
    const ready = (!asksName || !!name.trim()) && (!asksToken || !!token.trim());
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-base font-medium">{t("live.enterName")}</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3">
          {asksName && (
            <div className="grid gap-1.5">
              <Label htmlFor="live-name">{t("player.yourName")}</Label>
              <Input
                id="live-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("player.yourNamePlaceholder")}
                autoComplete="name"
                autoFocus
              />
            </div>
          )}
          {asksToken && (
            <div className="grid gap-1.5">
              <Label htmlFor="live-token">{t("player.token")}</Label>
              <Input
                id="live-token"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder={t("player.tokenPlaceholder")}
                autoComplete="off"
              />
            </div>
          )}
          {captchaGate}
          <Button
            disabled={!ready}
            onClick={() => {
              if (!ready) return;
              setJoined(true);
              if (name.trim()) joinLive.mutate(name.trim());
            }}
          >
            {t("live.join")}
          </Button>
        </CardContent>
      </Card>
    );
  }

  // Joined, waiting for the host to start the game (lobby).
  if (isQuiz && phase === "lobby") {
    return (
      <div className="flex min-h-[60svh] flex-col items-center justify-center gap-3 text-center">
        <Check className="size-10 text-green-600" />
        <p className="text-lg font-semibold">{t("live.youreIn", { name })}</p>
        <p className="text-sm text-muted-foreground">{t("live.waitingHost")}</p>
        {captchaGate}
      </div>
    );
  }

  // The presenter reached the final screen — show the overall outcome.
  if (phase === "results") {
    return (
      <div className="flex flex-col items-center gap-4">
        <h2 className="text-center text-xl font-bold">{t("live.finalResults")}</h2>
        {isQuiz ? (
          <div className="w-full">
            <Leaderboard surveyId={survey.id} />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t("live.ended")}</p>
        )}
      </div>
    );
  }

  if (index == null || !question || phase === "lobby") {
    return (
      <div className="flex min-h-[60svh] flex-col items-center justify-center gap-3 text-center">
        <Spinner className="size-6 text-muted-foreground" />
        <p className="text-sm text-muted-foreground">{t("live.waitingStart")}</p>
        {captchaGate}
      </div>
    );
  }

  // Info slide (content block): the presenter shows it; nothing to answer here.
  if (info) {
    return (
      <div className="flex min-h-[60svh] flex-col items-center justify-center gap-3 text-center">
        <Presentation className="size-10 text-muted-foreground" />
        <p className="text-lg font-semibold">{t("live.lookAtScreen")}</p>
        <p className="text-sm text-muted-foreground">{t("live.lookAtScreenHelp")}</p>
      </div>
    );
  }

  // Same synced 3-2-1-Go the presenter shows, decorative here — the real
  // per-question timer only starts once the "question" phase actually arrives.
  if (isQuiz && phase === "countdown") {
    return (
      <div className="relative flex min-h-[60svh] flex-col items-center justify-center">
        <CountdownOverlay active questionKey={index} />
      </div>
    );
  }

  // Presenter revealed the answer — only now do we show whether we were right.
  // Holding it until here means the correct option can't be read off a fast
  // answerer's phone before the reveal.
  if (isQuiz && phase === "reveal") {
    // Correctness comes from the server score, not from the question's correct
    // answers (which aren't sent to phones), so a correct answer scores > 0.
    const correct = (lastScore ?? 0) > 0;
    return (
      <Card>
        {showHeading && (
          <CardHeader>
            <CardTitle className="text-base font-medium">{heading}</CardTitle>
          </CardHeader>
        )}
        <CardContent>
          <div className="flex flex-col items-center gap-2 py-8 text-center">
            {!answered ? (
              <>
                <X className="size-12 text-muted-foreground" />
                <p className="text-lg font-bold">{t("live.noAnswer")}</p>
              </>
            ) : isPollSlide(slide) ? (
              <>
                <Check className="size-12 text-muted-foreground" />
                <p className="text-lg font-bold">{t("live.answerSent")}</p>
              </>
            ) : lastScore == null ? (
              !scoreFailed && <Spinner className="size-6 text-muted-foreground" />
            ) : scoresTogether(slide) ? (
              <>
                <Check className="size-12 text-muted-foreground" />
                <p className="text-lg font-bold">{t("live.pagePoints")}</p>
                <p className="flex items-baseline text-2xl font-black tabular-nums">
                  +<CountUp value={lastScore} />
                </p>
              </>
            ) : correct ? (
              <>
                <Check className="size-12 text-green-600" />
                <p className="text-lg font-bold">{t("live.correct")}</p>
                <p className="flex items-baseline text-2xl font-black tabular-nums text-green-600">
                  +<CountUp value={lastScore ?? 0} />
                </p>
                {streak > 1 && (
                  <motion.p
                    key={streak}
                    initial={
                      prefersReducedMotion() ? false : { opacity: 0, scale: 0.5, y: -6 }
                    }
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    transition={
                      prefersReducedMotion()
                        ? { duration: 0 }
                        : { type: "spring", stiffness: 300, damping: 20 }
                    }
                    className="text-sm font-medium text-amber-500"
                  >
                    {t("live.streak", { count: String(streak) })}
                  </motion.p>
                )}
              </>
            ) : (
              <>
                <X className="size-12 text-destructive" />
                <p className="text-lg font-bold">{t("live.wrong")}</p>
              </>
            )}
            <p className="text-sm text-muted-foreground tabular-nums">
              {t("live.totalPoints", { total: String(displayTotal) })}
            </p>
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-3 animate-spin" />
              {t("live.waitingNext")}
            </p>
          </div>
        </CardContent>
      </Card>
    );
  }

  // Answered, waiting for the presenter to reveal — no correctness shown yet.
  if (answered) {
    return (
      <Card>
        {showHeading && (
          <CardHeader>
            <CardTitle className="text-base font-medium">{heading}</CardTitle>
          </CardHeader>
        )}
        <CardContent>
          <div className="flex flex-col items-center gap-2 py-8 text-center">
            <Check className="size-10 text-green-600" />
            <p className="text-sm font-medium">{t("live.answerSent")}</p>
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-3 animate-spin" />
              {t("live.waitingNext")}
            </p>
          </div>
        </CardContent>
      </Card>
    );
  }

  // Quiz single-choice → big tap-to-answer buttons.
  const bigButtons = isQuiz && !isPage && BIG_CHOICE_TYPES.has(question.type);
  const options = question.options ?? [];

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-2">
          {isPage ? (
            <CardTitle className="text-lg font-semibold">{heading}</CardTitle>
          ) : hideQuestion ? (
            <CardTitle className="text-sm font-medium text-muted-foreground">
              {t("live.lookAtScreen")}
            </CardTitle>
          ) : (
            <CardTitle className="text-lg font-semibold">
              {heading}
            </CardTitle>
          )}
          <TimerRing remaining={remaining} fraction={timerFraction} />
        </div>
        {!isPage && !hideQuestion && question.description && (
          <p className="text-sm text-muted-foreground">{question.description}</p>
        )}
      </CardHeader>
      <CardContent className="grid gap-4">
        {expired ? (
          <p className="py-8 text-center text-sm font-medium text-muted-foreground">
            {t("live.timesUp")}
          </p>
        ) : bigButtons && options.length > 0 ? (
          // Buzzer: colour + shape only (no text) — players read the options off
          // the presenter screen. The label rides along as the aria-label.
          // Always 2 columns, mirroring the presenter's tile layout and keeping
          // four buttons on a phone screen without scrolling.
          <div className="grid grid-cols-2 gap-3">
            {options.map((opt, i) => {
              const tile = answerTile(i);
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-label={plainInline(opt.label)}
                  disabled={submit.isPending}
                  onClick={() => send({ [question.id]: opt.id })}
                  className={`flex min-h-28 items-center justify-center rounded-xl text-white transition-[color,background-color,transform] duration-150 active:scale-95 disabled:opacity-60 ${tile.color}`}
                >
                  <tile.Shape className="size-12" strokeWidth={2.5} aria-hidden />
                </button>
              );
            })}
          </div>
        ) : (
          <>
            {isPage ? (
              <PageSlideForm questions={slide.questions} values={values} onChange={setAnswer} />
            ) : (
              (() => {
                const { Preview } = getQuestionTypeDefinition(question.type);
                return (
                  <Preview
                    question={question}
                    value={values[question.id]}
                    onChange={(answer) => setAnswer(question.id, answer)}
                  />
                );
              })()
            )}
            <Button onClick={() => send(values)} disabled={submit.isPending}>
              {submit.isPending && <Spinner className="size-4" />}
              {t("live.submitAnswer")}
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}
