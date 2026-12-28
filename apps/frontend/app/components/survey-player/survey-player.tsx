"use client";

import { useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Check, CheckCircle2 } from "lucide-react";
import { RichText } from "@/app/components/common/rich-text";
import { InlineText } from "@/app/components/common/inline-text";
import { Button } from "@/app/components/ui/button";
import { Checkbox } from "@/app/components/ui/checkbox";
import { Input } from "@/app/components/ui/input";
import { Label } from "@/app/components/ui/label";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/app/components/ui/card";
import { Spinner } from "@/app/components/ui/spinner";
import { Badge } from "@/app/components/ui/badge";
import { getQuestionTypeDefinition } from "@/app/components/question-types/registry";
import { useHasResponded, useSubmitResponse } from "@/app/hooks/survey";
import { answeredEmail, validateAnswer, type AnswerValue } from "@/app/lib/survey/validation";
import { isQuestionVisible } from "@/app/lib/survey/logic";
import { buildPages } from "@/app/lib/survey/pagination";
import { computeProgress } from "@/app/lib/survey/progress";
import { resolvePiping } from "@/app/lib/survey/piping";
import { fitAnswers } from "@/app/lib/survey/question-type-switch";
import { shuffleSurvey } from "@/app/lib/survey/shuffle";
import { normalizeRedirectUrl } from "@/app/lib/survey/redirect";
import { trackEvent } from "@/app/lib/survey/track";
import { runErrorCode, type RunErrorCode } from "@/app/lib/survey/runs";
import { LiveResultsSummary } from "./live-results-summary";
import { CombinedWordcloudLive } from "./combined-wordcloud-live";
import { LiveParticipant } from "@/app/components/live/live-participant";
import { BrandingHeader, PoweredBy, brandingStyle } from "./branding-frame";
import { useInstanceLegal } from "@/app/components/legal/instance-legal-context";
import { SurveyLogo } from "@/app/components/live/survey-logo";
import { SaveLaterDialog } from "./save-later-dialog";
import { ContentBlockCard } from "./content-block-card";
import { AnswerCorrections } from "./answer-corrections";
import { CompletionButtons } from "./completion-buttons";
import { allowsSaveLater } from "@/app/lib/survey/response-storage";
import { AltchaWidget } from "./altcha-widget";
import {
  useSaveDraft,
  useDeleteDraft,
  useBeginToken,
  useEditResponse,
} from "@/app/hooks/survey";
import { accessTokenFor, altchaChallengeUrl, ApiError } from "@/app/lib/survey/api";
import { addWord } from "@/app/lib/survey/words";
import { validCaptcha } from "@/app/lib/survey/captcha";
import { getClientId } from "@/app/lib/survey/client-id";
import { formatResultCode } from "@/app/lib/survey/grading";
import {
  answersToInputs,
  clearLocalDraft,
  loadLocalDraft,
  saveLocalDraft,
} from "@/app/lib/survey/draft-storage";
import { useTranslation } from "@/app/i18n/context";
import { LOCALE_LABELS } from "@/app/i18n/translations";
import {
  isMultilingual,
  localizeSurvey,
  resolveContentLocale,
} from "@/app/lib/survey/content-i18n";
import { fullOptionIds } from "@/app/lib/survey/quota";
import { enqueueSubmission } from "@/app/lib/survey/offline-queue";
import { hNotify, hSelection, NotificationType } from "@/app/lib/native/haptics";
import {
  firstErrorId,
  prefersReducedMotion,
  questionIds,
  scrollToTop,
} from "@/app/lib/survey/a11y";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/app/components/ui/select";
import type {
  AnswerInput,
  Question,
  SubmitResponseRequest,
  Survey,
  SurveyResponseDto,
} from "@/app/types/survey";
import { cn } from "@/lib/utils";

/** Wrapped so the impure clock read isn't treated as a render-time call. */
function nowMs(): number {
  return Date.now();
}

/** Question types that fire a single haptic tick when the answer changes. */
const DISCRETE_CHOICE_TYPES = new Set<string>([
  "multiple-choice",
  "checkboxes",
  "dropdown",
  "multiple-choice-grid",
  "checkbox-grid",
]);

/** A fetch network failure (offline / unreachable) rather than a server error. */
function isNetworkError(err: unknown): boolean {
  if (typeof navigator !== "undefined" && !navigator.onLine) return true;
  return err instanceof TypeError;
}

function formatClock(totalSeconds: number): string {
  const s = Math.max(0, totalSeconds);
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${mm}:${ss.toString().padStart(2, "0")}`;
}

/**
 * Interactive survey player. Holds local answer state, shows real-time
 * validation (issue #4) and persists the response on submit (issue #12).
 */
export function SurveyPlayer({
  survey: baseSurvey,
  analytics = false,
  initialAnswers,
  initialDraftToken,
  editToken,
  drawnQuestionIds,
  preview = false,
  runId,
  onRunError,
}: {
  survey: Survey;
  /** Enable the cookieless analytics beacon — set on public surfaces only (#34). */
  analytics?: boolean;
  /** Builder preview tab: submissions are flagged as test data (#). */
  preview?: boolean;
  /** Answers to pre-fill when resuming a saved draft (issue #26). */
  initialAnswers?: Record<string, AnswerValue>;
  /** Server draft token when resuming, so re-saves update the same draft. */
  initialDraftToken?: string;
  /** When set, the player edits an existing response in place (issue #40). */
  editToken?: string;
  drawnQuestionIds?: string[] | null;
  runId?: string;
  onRunError?: (code: RunErrorCode, nextOpensAt?: string) => void;
}) {
  const { t, locale } = useTranslation();
  const instancePrivacy = useInstanceLegal().links.privacy;
  // Multilingual content (issue #37): resolve a content language and render a
  // translated copy of the survey. Ids stay canonical so answers/results align.
  const [contentLang, setContentLang] = useState<string | undefined>(() =>
    resolveContentLocale(baseSurvey, locale),
  );
  const survey = useMemo(
    () => shuffleSurvey(localizeSurvey(baseSurvey, contentLang), undefined, drawnQuestionIds),
    [baseSurvey, contentLang, drawnQuestionIds],
  );
  const [answers, setAnswers] = useState<Record<string, AnswerValue>>(
    () => fitAnswers(baseSurvey.questions, initialAnswers ?? {}),
  );
  const [errors, setErrors] = useState<Record<string, string | null>>({});
  const [submitted, setSubmitted] = useState(false);
  const [result, setResult] = useState<SurveyResponseDto | null>(null);
  // Set when a submission was stored offline and will sync later (mobile #2).
  const [queuedOffline, setQueuedOffline] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [page, setPage] = useState(0);
  // Accessibility (issue #45): screen-reader announcements + focus targets.
  const [stepAnnounce, setStepAnnounce] = useState("");
  const [errorAnnounce, setErrorAnnounce] = useState("");
  const topRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef(false);
  const startedAt = useRef<number>(0);
  const startedTracked = useRef(false);
  const draftToken = useRef<string | undefined>(initialDraftToken);
  const localRestored = useRef(false);
  const submitResponse = useSubmitResponse(survey.id);
  const editResponse = useEditResponse(editToken ?? "");
  const isEditing = !!editToken;
  const saveDraft = useSaveDraft(survey.id);
  const deleteDraft = useDeleteDraft();
  const saveLater = allowsSaveLater(survey.settings);
  const draftKey = runId ? `${survey.id}:${runId}` : survey.id;

  // Spam & bot protection (issue #31) — only on public surfaces.
  const honeypot = useRef("");
  const [captcha, setCaptcha] = useState<string | null>(null);
  const beginToken = useBeginToken(survey.id, analytics).data;
  const requireCaptcha = analytics && survey.settings.requireCaptcha;
  const oncePerBrowser = analytics && !preview && !isEditing && survey.settings.onePerBrowser;
  const [onceClientId] = useState(() => (oncePerBrowser ? getClientId() || null : null));
  const alreadyResponded = useHasResponded(survey.id, onceClientId, runId).data;

  // Optional respondent receipt (issue #24).
  const offerReceipt = analytics && !!survey.settings.respondentReceipts;
  const [receiptEmail, setReceiptEmail] = useState("");

  // Respondent privacy notice & consent (issue #63).
  const privacyNotice = survey.settings.privacyNotice?.trim();
  const requireConsent = !isEditing && !!survey.settings.requireConsent;
  const [consent, setConsent] = useState(false);

  // Require + collect the respondent's name when the owner enabled it (#).
  const requireName = !isEditing && !!survey.settings.requireRespondentName;
  const [respondentName, setRespondentName] = useState("");
  const requireToken = !isEditing && !!survey.settings.requireRespondentToken;
  const [urlToken] = useState(() =>
    typeof window === "undefined"
      ? ""
      : (new URLSearchParams(window.location.search).get("token")?.trim() ?? ""),
  );
  const [respondentToken, setRespondentToken] = useState(urlToken);
  const [identityErrors, setIdentityErrors] = useState<{ name?: string; token?: string }>({});
  const [identityFocus, setIdentityFocus] = useState<{ id: string } | null>(null);

  useEffect(() => {
    const el = identityFocus && document.getElementById(identityFocus.id);
    el?.focus();
    el?.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, [identityFocus]);

  // Restore a local autosave once on mount, unless resuming a server draft.
  useEffect(() => {
    if (localRestored.current || initialAnswers) return;
    localRestored.current = true;
    if (!saveLater) {
      clearLocalDraft(draftKey);
      return;
    }
    const stored = loadLocalDraft(draftKey);
    if (stored && Object.keys(stored.answers).length > 0) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setAnswers(fitAnswers(survey.questions, stored.answers as Record<string, AnswerValue>));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Autosave answers locally whenever they change (instant, offline-friendly).
  useEffect(() => {
    if (!saveLater || submitted || Object.keys(answers).length === 0) return;
    saveLocalDraft(draftKey, answers);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSavedAt(nowMs());
  }, [answers, submitted, draftKey, saveLater]);

  // Paginate by section (#28); flat surveys collapse to a single page.
  const pages = useMemo(() => buildPages(survey, answers), [survey, answers]);
  const pageCount = pages.length;
  const currentPageIndex = Math.min(page, Math.max(0, pageCount - 1));
  const currentPage = pages[currentPageIndex];
  const isLastPage = currentPageIndex >= pageCount - 1;
  const suggestedEmail =
    offerReceipt && isLastPage
      ? answeredEmail(buildPages(baseSurvey, answers).flatMap((p) => p.questions), answers)
      : "";
  const [wordDrafts, setWordDrafts] = useState<Record<string, string>>({});
  const [sentWords, setSentWords] = useState<Record<string, string[]>>({});
  const [sendingWord, setSendingWord] = useState(false);
  const wordInFlight = useRef(false);
  const progress = useMemo(
    () =>
      computeProgress(survey, answers, currentPageIndex, {
        pages,
        sent: new Set(Object.keys(sentWords)),
      }),
    [survey, answers, currentPageIndex, pages, sentWords],
  );
  const conversational = !!survey.settings.conversational;
  const stepLabel = conversational
    ? progress.question === null
      ? null
      : t("player.progress.question", { current: progress.question, total: progress.total })
    : t("player.progress.page", { current: progress.page, total: progress.pageCount });
  const progressLabel = conversational && stepLabel
    ? `${stepLabel} · ${t("player.progress.answeredOnly", { answered: progress.answered })}`
    : [
        !conversational && pageCount > 1 ? stepLabel : null,
        t("player.progress.answered", { answered: progress.answered, total: progress.total }),
      ]
        .filter(Boolean)
        .join(" · ");

  const isTimed = survey.settings.isQuiz && !!survey.settings.timeLimit;
  const [remaining, setRemaining] = useState(survey.settings.timeLimit ?? 0);

  // Record when the respondent started (in an effect to keep render pure).
  useEffect(() => {
    startedAt.current = nowMs();
  }, []);

  // Fire the cookieless "view" beacon once on public surfaces (#34).
  useEffect(() => {
    if (analytics) trackEvent(survey.id, "view");
  }, [analytics, survey.id]);

  // Announce page changes and move focus to the top of the new page (#45).
  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      return;
    }
    if (pageCount > 1) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setStepAnnounce(stepLabel ?? "");
    }
    topRef.current?.focus();
    scrollToTop();
  }, [currentPageIndex, pageCount, stepLabel]);

  // Keep a ref to the latest auto-submit so the timer isn't stale. doSubmit is
  // a hoisted function declared below; referencing it here is safe and this
  // effect (no deps) refreshes the ref every render.
  const autoSubmitRef = useRef<() => void>(() => {});
  useEffect(() => {
    // eslint-disable-next-line react-hooks/immutability
    autoSubmitRef.current = () => void doSubmit(false);
  });

  function submitIfTimeIsUp() {
    const identified =
      (!requireName || respondentName.trim()) && (!requireToken || preview || respondentToken.trim());
    if (isTimed && remaining <= 0 && !submitted && !submitResponse.isPending && identified) {
      autoSubmitRef.current();
    }
  }

  // Quiz countdown + auto-submit on expiry (issue #10).
  useEffect(() => {
    if (!isTimed || submitted) return;
    if (remaining <= 0) {
      autoSubmitRef.current();
      return;
    }
    const timer = setTimeout(() => setRemaining((r) => r - 1), 1000);
    return () => clearTimeout(timer);
  }, [isTimed, submitted, remaining]);

  // Presenter-paced live mode (#): a real respondent answers only the question
  // the host is currently presenting, not the whole form at once.
  if (analytics && !isEditing && !preview && survey.settings.liveMode) {
    // Compact header when phones show only the answer buttons, so the
    // buttons always fit on screen without scrolling.
    const compact = !!survey.settings.liveHideQuestionOnDevices;
    return (
      <div className="grid gap-4" style={brandingStyle(survey)}>
        <div className="flex items-center gap-3">
          <SurveyLogo survey={survey} />
          <div className="min-w-0">
            <h2 className={compact ? "truncate text-lg font-bold" : "text-2xl font-bold"}>
              {survey.title || t("player.untitledSurvey")}
            </h2>
            {!compact && survey.description && (
              <p className="mt-1 text-muted-foreground">{survey.description}</p>
            )}
          </div>
        </div>
        <LiveParticipant survey={survey} />
        <PoweredBy survey={survey} />
      </div>
    );
  }

  if (submitted) {
    return (
      <ConfirmationScreen
        survey={survey}
        result={result}
        answers={answers}
        isEditing={isEditing}
        preview={preview}
        queued={queuedOffline}
        allowAnother={!isEditing && !oncePerBrowser && !requireToken}
        onReset={() => {
          setSubmitted(false);
          setResult(null);
          setQueuedOffline(false);
          setAnswers({});
          setSentWords({});
          setWordDrafts({});
          setErrors({});
          setReceiptEmail("");
          setPage(0);
          clearLocalDraft(draftKey);
        }}
      />
    );
  }

  if (alreadyResponded) {
    return (
      <div className="mx-auto grid max-w-xl gap-4" style={brandingStyle(survey)}>
        <Card className="text-center">
          <CardContent className="flex flex-col items-center gap-3 py-12">
            <CheckCircle2 className="size-12 text-primary" />
            <p className="text-lg font-medium">{t("player.alreadyResponded")}</p>
          </CardContent>
        </Card>
        <PoweredBy survey={survey} />
      </div>
    );
  }

  // Scheduled opening (issue #39): show a "not open yet" state before opensAt
  // on public surfaces. Owners can still preview in the builder (analytics=false).
  const opensAt = survey.settings.opensAt;
  if (analytics && opensAt && new Date(opensAt).getTime() > nowMs()) {
    return (
      <div className="mx-auto grid max-w-xl gap-4">
        <Card className="text-center">
          <CardContent className="py-12 text-sm text-muted-foreground">
            {t("player.notOpenYet", {
              date: new Date(opensAt).toLocaleString(),
            })}
          </CardContent>
        </Card>
        <PoweredBy survey={survey} />
      </div>
    );
  }

  const closesAt = survey.settings.closesAt;
  if (closesAt && new Date(closesAt).getTime() < nowMs()) {
    return (
      <div className="mx-auto grid max-w-xl gap-4">
        <Card className="text-center">
          <CardContent className="py-12 text-sm text-muted-foreground">
            {t("player.closed")}
          </CardContent>
        </Card>
        <PoweredBy survey={survey} />
      </div>
    );
  }

  if (survey.questions.length === 0 || pageCount === 0 || !currentPage) {
    return (
      <div className="grid gap-4">
        <p className="py-12 text-center text-sm text-muted-foreground">
          {t("player.noQuestions")}
        </p>
        <PoweredBy survey={survey} />
      </div>
    );
  }

  const submitting = isEditing ? editResponse.isPending : sendingWord || submitResponse.isPending;

  function setAnswer(question: Question, value: AnswerValue) {
    if (analytics && !startedTracked.current) {
      startedTracked.current = true;
      trackEvent(survey.id, "start");
    }
    setAnswers((prev) => ({ ...prev, [question.id]: value }));
    setErrors((prev) => ({ ...prev, [question.id]: validateAnswer(question, value, t) }));
    // Tick on discrete choice picks only — not on text typing or slider drags,
    // which fire continuously.
    if (DISCRETE_CHOICE_TYPES.has(question.type)) void hSelection();
  }

  async function queueOffline(payload: SubmitResponseRequest) {
    await enqueueSubmission(survey.id, payload, accessTokenFor(survey.id));
    setQueuedOffline(true);
  }

  function reportRunError(err: unknown): boolean {
    const runError = runErrorCode(err);
    if (!runError || !onRunError) return false;
    onRunError(runError, err instanceof ApiError ? err.nextOpensAt : undefined);
    return true;
  }

  // Wordcloud presentation mode (#): each word is sent live as its own response
  // rather than batched into the survey submit. We omit clientId so the
  // one-per-browser guard doesn't block later words, but DO send the begin token
  // — it's not single-use and satisfies a survey's minimum-submit-time check.
  // The captcha solution is accepted once, so `validCaptcha` solves a fresh one
  // for every further word and for the final submit.
  async function sendDraft(question: Question): Promise<boolean> {
    if (wordInFlight.current) return false;
    const sent = sentWords[question.id] ?? [];
    const words = addWord(sent, wordDrafts[question.id] ?? "");
    if (words !== sent) {
      if (!validateIdentity()) return false;
      if (requireCaptcha && !captcha) {
        toast.error(t("spam.captchaRequired"));
        return false;
      }
      if (analytics && !startedTracked.current) {
        startedTracked.current = true;
        trackEvent(survey.id, "start");
      }
      const payload: SubmitResponseRequest = {
        durationMs: nowMs() - startedAt.current,
        answers: [{ questionId: question.id, value: words.slice(-1) }],
        honeypot: analytics ? honeypot.current : undefined,
        beginToken: analytics ? (beginToken ?? undefined) : undefined,
        captcha: captcha ?? undefined,
        preview: preview || undefined,
        respondentName: requireName ? respondentName.trim() : undefined,
        runId,
      };
      wordInFlight.current = true;
      setSendingWord(true);
      try {
        if (navigator.onLine) {
          await submitResponse.mutateAsync(
            captcha ? { ...payload, captcha: await validCaptcha(survey.id, captcha) } : payload,
          );
        } else {
          await queueOffline(payload);
        }
      } catch (err) {
        if (isNetworkError(err)) {
          await queueOffline(payload);
        } else {
          if (!reportRunError(err)) toast.error(t("wordcloud.sendFailed"));
          return false;
        }
      } finally {
        wordInFlight.current = false;
        setSendingWord(false);
      }
      setSentWords((prev) => ({ ...prev, [question.id]: words }));
      setErrors((prev) => ({ ...prev, [question.id]: null }));
      if (analytics) trackEvent(survey.id, "submit");
    }
    setWordDrafts((prev) => ({ ...prev, [question.id]: "" }));
    return true;
  }

  async function sendDrafts(questions: Question[]): Promise<boolean> {
    for (const question of questions.filter(isInstant)) {
      if (!(await sendDraft(question))) return false;
    }
    return true;
  }

  /** Wordcloud answers are sent live per word, so they never join the batch. */
  function isInstant(question: Question): boolean {
    return analytics && !isEditing && !requireToken && question.type === "wordcloud";
  }

  /** Move focus + screen-reader announcement to the first errored question (#45). */
  function announceErrors(
    errs: Record<string, string | null>,
    questions: Question[],
  ) {
    const count = questions.filter((q) => errs[q.id]).length;
    if (count === 0) return;
    setErrorAnnounce(t("player.errorsAnnounce", { count }));
    const id = firstErrorId(questions, errs);
    if (id && typeof document !== "undefined") {
      const el = document.getElementById(questionIds(id).group);
      el?.focus();
      el?.scrollIntoView({
        block: "center",
        behavior: prefersReducedMotion() ? "auto" : "smooth",
      });
    }
  }

  async function doSubmit(validate: boolean) {
    const visible = survey.questions.filter(
      (q) => isQuestionVisible(q, answers) && !isInstant(q),
    );
    if (!validateIdentity()) return;
    if (validate) {
      const nextErrors: Record<string, string | null> = {};
      let hasError = false;
      for (const question of visible) {
        const error = validateAnswer(question, answers[question.id], t);
        nextErrors[question.id] = error;
        if (error) hasError = true;
      }
      setErrors(nextErrors);
      if (hasError) {
        void hNotify(NotificationType.Error);
        toast.error(t("player.fixErrors"));
        announceErrors(nextErrors, visible);
        return;
      }
    }

    // Block submit until the CAPTCHA is solved (server enforces this too).
    if (requireCaptcha && !captcha) {
      toast.error(t("spam.captchaRequired"));
      return;
    }

    // Require consent before submitting when the owner enabled it (#63).
    if (requireConsent && !consent) {
      toast.error(t("privacy.consentRequired"));
      return;
    }

    const draftsSent = await sendDrafts(
      survey.questions.filter((q) => isQuestionVisible(q, answers)),
    );
    if (!draftsSent && validate) return;

    const answerInputs: AnswerInput[] = visible.flatMap((q) => {
      const value = answers[q.id];
      return value !== undefined && value !== null && value !== ""
        ? [{ questionId: q.id, value }]
        : [];
    });

    // A normal submission carries spam hints / receipt opt-in (#31/#24); the
    // server re-checks all of them.
    const payload: SubmitResponseRequest = {
      durationMs: nowMs() - startedAt.current,
      answers: answerInputs,
      honeypot: analytics ? honeypot.current : undefined,
      beginToken: analytics ? (beginToken ?? undefined) : undefined,
      clientId: analytics && survey.settings.onePerBrowser ? getClientId() : undefined,
      captcha: captcha ?? undefined,
      respondentEmail:
        offerReceipt && receiptEmail.trim() ? receiptEmail.trim() : undefined,
      preview: preview || undefined,
      respondentName: requireName ? respondentName.trim() : undefined,
      respondentToken: requireToken ? respondentToken.trim() || undefined : undefined,
      // The receipt is written in the language the form was answered in — the
      // respondent has no account we could look one up from.
      locale: contentLang ?? locale,
      shownQuestionIds: visible.map((q) => q.id),
      runId,
    };

    const finishSubmitted = () => {
      setSubmitted(true);
      // A draft is no longer needed once the response is recorded (#26).
      clearLocalDraft(draftKey);
      if (draftToken.current) {
        void deleteDraft.mutateAsync(draftToken.current).catch(() => {});
      }
    };

    // Pure wordcloud survey: every word was already sent live as its own
    // response, so there's nothing left to batch — confirm without creating an
    // empty response.
    if (
      !isEditing &&
      answerInputs.length === 0 &&
      survey.questions.some((q) => isInstant(q))
    ) {
      setResult(null);
      void hNotify(NotificationType.Success);
      if (analytics) trackEvent(survey.id, "submit");
      finishSubmitted();
      return;
    }

    const offline = typeof navigator !== "undefined" && !navigator.onLine;

    // Editing an existing response needs a connection (#53) — tell the user.
    if (isEditing && offline) {
      toast.error(t("edit.offlineBlocked"));
      return;
    }

    // Offline (mobile phase 2): queue a fresh submission and confirm; it syncs
    // when the connection returns.
    if (!isEditing && offline) {
      await queueOffline(payload);
      setResult(null);
      finishSubmitted();
      return;
    }

    try {
      // Editing (issue #40) updates the response in place; otherwise create one.
      const res = isEditing
        ? await editResponse.mutateAsync({
            durationMs: payload.durationMs,
            answers: answerInputs,
          })
        : await submitResponse.mutateAsync(
            payload.captcha
              ? { ...payload, captcha: await validCaptcha(survey.id, payload.captcha) }
              : payload,
          );
      setResult(res);
      setQueuedOffline(false);
      // Quiz: warn on a failed attempt, celebrate a pass; otherwise plain success.
      void hNotify(
        res?.passed === false ? NotificationType.Warning : NotificationType.Success,
      );
      if (analytics && !isEditing) trackEvent(survey.id, "submit");
      finishSubmitted();
    } catch (err) {
      // A network failure on a fresh submission → queue it for later sync.
      if (!isEditing && isNetworkError(err)) {
        await queueOffline(payload);
        setResult(null);
        finishSubmitted();
        return;
      }
      void hNotify(NotificationType.Error);
      if (reportRunError(err)) return;
      toast.error(err instanceof Error ? err.message : t("player.submitFailed"));
    }
  }

  function validateIdentity(): boolean {
    const next = {
      name: requireName && !respondentName.trim() ? t("player.nameRequired") : undefined,
      token:
        requireToken && !preview && !respondentToken.trim()
          ? t("player.tokenRequired")
          : undefined,
    };
    setIdentityErrors(next);
    const message = next.name ?? next.token;
    if (!message) return true;
    void hNotify(NotificationType.Error);
    setPage(0);
    setIdentityFocus({ id: next.name ? "respondent-name" : "respondent-token" });
    return false;
  }

  /** Validate the visible questions on the current page before advancing. */
  function validateCurrentPage(): boolean {
    if (currentPageIndex === 0 && !validateIdentity()) return false;
    const questions = currentPage?.questions ?? [];
    const nextErrors: Record<string, string | null> = {};
    let hasError = false;
    for (const question of questions) {
      const answer = isInstant(question)
        ? addWord(sentWords[question.id] ?? [], wordDrafts[question.id] ?? "")
        : answers[question.id];
      const error = validateAnswer(question, answer, t);
      nextErrors[question.id] = error;
      if (error) hasError = true;
    }
    setErrors((prev) => ({ ...prev, ...nextErrors }));
    if (hasError) {
      toast.error(t("player.fixErrors"));
      announceErrors(nextErrors, questions);
    }
    return !hasError;
  }

  async function goNext() {
    if (!validateCurrentPage()) return;
    if (!requireConsent && !(await sendDrafts(currentPage?.questions ?? []))) return;
    setPage(currentPageIndex + 1);
  }

  function goBack() {
    setPage(Math.max(0, currentPageIndex - 1));
  }

  /** Persist a server-side draft and return its resume token (issue #26). */
  async function handleSaveLater(): Promise<string> {
    const draft = await saveDraft.mutateAsync({
      token: draftToken.current,
      answers: answersToInputs(answers),
      runId,
    });
    draftToken.current = draft.token;
    return draft.token;
  }

  return (
    <div className="grid gap-4" style={brandingStyle(survey)}>
      {/* Screen-reader announcements for step changes and validation (#45). */}
      <div aria-live="polite" className="sr-only">
        {stepAnnounce}
      </div>
      <div aria-live="assertive" role="status" className="sr-only">
        {errorAnnounce}
      </div>
      <BrandingHeader survey={survey} />
      {isMultilingual(baseSurvey) && (
        <div className="flex justify-end">
          <Select
            value={contentLang ?? ""}
            onValueChange={(v) => setContentLang(v)}
          >
            <SelectTrigger className="w-44" aria-label={t("content.language")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(baseSurvey.languages ?? []).map((l) => (
                <SelectItem key={l} value={l}>
                  {LOCALE_LABELS[l as keyof typeof LOCALE_LABELS] ?? l}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {isTimed && (
        <div
          className={cn(
            "sticky top-2 z-10 self-start rounded-md border bg-card px-3 py-1.5 text-sm font-medium tabular-nums",
            remaining < 60 && "border-destructive text-destructive",
          )}
        >
          {t("player.timeLeft", { time: formatClock(remaining) })}
        </div>
      )}
      <div ref={topRef} tabIndex={-1} className="outline-none">
        <h2 className="text-2xl font-bold">
          {survey.title || t("player.untitledSurvey")}
        </h2>
        {survey.description && (
          <p className="mt-1 text-muted-foreground">{survey.description}</p>
        )}
      </div>

      {/* Solved once, right at entry (like a Cloudflare-style gate), instead of
          at final submit, so instant submissions (wordcloud words) have one too. */}
      {requireCaptcha && !isEditing && currentPageIndex === 0 && (
        <AltchaWidget
          challengeUrl={altchaChallengeUrl(survey.id)}
          onVerified={setCaptcha}
        />
      )}

      {(requireName || requireToken) && currentPageIndex === 0 && (
        <Card className="gap-4 border-primary/40 bg-primary/5 px-6 dark:bg-primary/10">
          {requireName && (
            <IdentityField
              id="respondent-name"
              label={t("player.yourName")}
              error={identityErrors.name}
              value={respondentName}
              onChange={(e) => {
                setRespondentName(e.target.value);
                setIdentityErrors((prev) => ({ ...prev, name: undefined }));
              }}
              onBlur={submitIfTimeIsUp}
              placeholder={t("player.yourNamePlaceholder")}
              autoComplete="name"
              required
            />
          )}
          {requireToken && (
            <IdentityField
              id="respondent-token"
              label={t("player.token")}
              error={identityErrors.token}
              value={respondentToken}
              onChange={(e) => {
                setRespondentToken(e.target.value);
                setIdentityErrors((prev) => ({ ...prev, token: undefined }));
              }}
              onBlur={submitIfTimeIsUp}
              placeholder={t("player.tokenPlaceholder")}
              readOnly={!!urlToken}
              autoComplete="off"
              required={!preview}
            />
          )}
        </Card>
      )}

      {survey.settings.showProgressBar && progress.total > 0 && (
        <div className="grid gap-1">
          <div
            className="h-2 w-full overflow-hidden rounded-full bg-primary/20"
            role="progressbar"
            aria-valuenow={progress.answered}
            aria-valuemin={0}
            aria-valuemax={progress.total}
            aria-label={progressLabel}
          >
            <div
              className="h-full bg-primary motion-safe:transition-all"
              style={{ width: `${(progress.answered / progress.total) * 100}%` }}
            />
          </div>
          <p aria-hidden className="text-xs text-muted-foreground">
            {progressLabel}
          </p>
        </div>
      )}

      {(currentPage.title || currentPage.description) && (
        <div>
          {currentPage.title && (
            <h3 className="text-lg font-semibold"><InlineText text={currentPage.title} /></h3>
          )}
          {currentPage.description && (
            <p className="text-sm text-muted-foreground">
              <InlineText text={currentPage.description} />
            </p>
          )}
        </div>
      )}

      {currentPage.questions.map((question) => {
        if (question.type === "content") {
          return (
            <ContentBlockCard
              key={question.id}
              question={question}
              answers={answers}
              questions={survey.questions}
            />
          );
        }
        const { Preview } = getQuestionTypeDefinition(question.type);
        const error = errors[question.id];
        const currentValue = answers[question.id];
        const fullIds = fullOptionIds(
          question,
          typeof currentValue === "string" ? currentValue : undefined,
        );
        const ids = questionIds(question.id);
        return (
          <Card
            key={question.id}
            id={ids.group}
            tabIndex={-1}
            role="group"
            aria-labelledby={ids.title}
            aria-describedby={error ? ids.error : undefined}
            className={cn(
              "outline-none focus-visible:ring-2 focus-visible:ring-ring",
              error && "border-destructive",
            )}
          >
            <CardHeader>
              <CardTitle id={ids.title} className="text-base font-medium">
                <InlineText
                  text={question.title}
                  resolve={(text) => resolvePiping(text, answers, survey.questions)}
                  fallback={t("player.untitledQuestion")}
                />
                {question.required && (
                  <>
                    <span aria-hidden className="ml-1 text-destructive">
                      *
                    </span>
                    <span className="sr-only"> ({t("player.required")})</span>
                  </>
                )}
              </CardTitle>
              {question.description && (
                <p className="text-sm text-muted-foreground">
                  {resolvePiping(question.description, answers, survey.questions)}
                </p>
              )}
            </CardHeader>
            <CardContent className="grid gap-2">
              <Preview
                question={question}
                value={answers[question.id]}
                onChange={(value) => setAnswer(question, value)}
                instantWords={
                  isInstant(question)
                    ? {
                        draft: wordDrafts[question.id] ?? "",
                        sent: sentWords[question.id] ?? [],
                        sending: submitting,
                        onDraftChange: (draft) =>
                          setWordDrafts((prev) => ({ ...prev, [question.id]: draft })),
                        onSend: () => void sendDraft(question),
                      }
                    : undefined
                }
                disabledOptionIds={fullIds.length > 0 ? fullIds : undefined}
              />
              {error && (
                <p id={ids.error} role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
            </CardContent>
          </Card>
        );
      })}

      {/* Honeypot — hidden from humans, tempting to bots (#31). */}
      {analytics && !isEditing && (
        <div aria-hidden className="absolute left-[-9999px] h-0 w-0 overflow-hidden">
          <label>
            {t("player.honeypot")}
            <input
              type="text"
              tabIndex={-1}
              autoComplete="off"
              defaultValue=""
              onChange={(e) => {
                honeypot.current = e.target.value;
              }}
            />
          </label>
        </div>
      )}

      {isLastPage && !isEditing && (privacyNotice || requireConsent) && (
        <div className="grid gap-2 rounded-md border bg-muted/30 p-3 text-sm">
          {privacyNotice && (
            <p className="whitespace-pre-wrap text-muted-foreground">{privacyNotice}</p>
          )}
          {instancePrivacy && (
            <p className="text-xs text-muted-foreground">
              {t("privacy.respondentInfo")}{" "}
              <a
                href={instancePrivacy}
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-2 hover:text-foreground"
              >
                {t("legal.privacy")}
              </a>
              .
            </p>
          )}
          {requireConsent && (
            <label
              htmlFor="respondent-consent"
              className="flex items-start gap-2 font-medium"
            >
              <Checkbox
                id="respondent-consent"
                checked={consent}
                onCheckedChange={(c) => setConsent(c === true)}
                className="mt-0.5"
              />
              <span>{t("privacy.consentLabel")}</span>
            </label>
          )}
        </div>
      )}

      {offerReceipt && isLastPage && !isEditing && (
        <div className="grid max-w-sm gap-1">
          <label htmlFor="receipt-email" className="text-sm font-medium">
            {t("receipt.label")}
          </label>
          <input
            id="receipt-email"
            type="email"
            value={receiptEmail}
            onChange={(e) => setReceiptEmail(e.target.value)}
            placeholder={t("receipt.placeholder")}
            className="rounded-md border bg-background px-3 py-2 text-sm"
          />
          {suggestedEmail && suggestedEmail !== receiptEmail.trim() && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-auto justify-self-start py-1.5 whitespace-normal wrap-anywhere"
              onClick={() => setReceiptEmail(suggestedEmail)}
            >
              {t("receipt.use", { email: suggestedEmail })}
            </Button>
          )}
          <p className="text-xs text-muted-foreground">{t("receipt.note")}</p>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        {currentPageIndex > 0 && (
          <Button type="button" variant="outline" onClick={goBack} disabled={submitting}>
            {t("common.back")}
          </Button>
        )}
        {isLastPage ? (
          <Button
            onClick={() => doSubmit(true)}
            disabled={submitting}
          >
            {submitting && <Spinner className="size-4" />}
            {isEditing ? t("edit.save") : t("common.submit")}
          </Button>
        ) : (
          <Button type="button" onClick={goNext} disabled={submitting}>
            {t("common.next")}
          </Button>
        )}
        {analytics && !isEditing && saveLater && <SaveLaterDialog onSave={handleSaveLater} />}
        {analytics && !isEditing && savedAt !== null && (
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <Check className="size-3" />
            {t("draft.saved")}
          </span>
        )}
      </div>

      <PoweredBy survey={survey} />
    </div>
  );
}

function IdentityField({
  id,
  label,
  error,
  ...input
}: { id: string; label: string; error?: string } & ComponentProps<typeof Input>) {
  const errorId = `${id}-error`;
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id} className="font-semibold">
        {label}
        <span aria-hidden className="ml-1 text-destructive">*</span>
      </Label>
      <Input
        id={id}
        className="bg-background"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        {...input}
      />
      {error && (
        <p
          id={errorId}
          role="alert"
          className="rounded-md border border-destructive/40 bg-background px-3 py-2 text-sm text-destructive"
        >
          {error}
        </p>
      )}
    </div>
  );
}

/** Post-submission confirmation (#9) with quiz score when applicable (#10). */
export function ConfirmationScreen({
  survey,
  result,
  answers,
  isEditing,
  preview,
  queued,
  allowAnother,
  onReset,
}: {
  survey: Survey;
  result: SurveyResponseDto | null;
  answers: Record<string, AnswerValue>;
  isEditing: boolean;
  preview: boolean;
  queued: boolean;
  allowAnother: boolean;
  onReset: () => void;
}) {
  const { t } = useTranslation();
  const rawMessage = queued
    ? t("offline.queued")
    : isEditing
      ? t("edit.updated")
      : survey.settings.confirmationMessage?.trim() ||
        t("player.defaultConfirmation");
  const message = resolvePiping(rawMessage, answers, survey.questions);
  // Normalise to a safe absolute http(s) URL — a bare host like "example.com"
  // resolves to https://…, and any non-http(s) scheme is dropped (see
  // redirect.ts) so a malicious redirectUrl can't run script from the href.
  const redirectUrl =
    normalizeRedirectUrl(survey.settings.redirectUrl) ?? undefined;
  const showScore = survey.settings.isQuiz && result?.score != null;
  // Score-based outcome page (#83) — takes over the confirmation when matched.
  const outcome = survey.settings.isQuiz
    ? (result?.outcomeId != null
        ? (survey.settings.outcomes?.find((o) => o.id === result.outcomeId) ?? null)
        : null)
    : null;
  const showSummary =
    survey.settings.showLiveResults && survey.settings.postSubmitSummary;
  // A fresh (non-edit) submit returns an edit token when the survey allows
  // editing (issue #40); surface the link so the respondent can change it later.
  const editToken = !isEditing ? result?.editToken : null;

  function copyEditLink() {
    if (!editToken || typeof window === "undefined") return;
    const url = `${window.location.origin}/e/${editToken}`;
    void navigator.clipboard
      .writeText(url)
      .then(() => toast.success(t("edit.linkCopied")))
      .catch(() => toast.error(t("edit.linkCopyFailed")));
  }

  return (
    <div className="mx-auto grid max-w-xl gap-4" style={brandingStyle(survey)}>
      <BrandingHeader survey={survey} />
      <Card className="text-center">
        <CardContent className="flex flex-col items-center gap-4 py-12">
          {outcome ? (
            <div className="flex flex-col items-center gap-3">
              {outcome.imageUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={outcome.imageUrl}
                  alt=""
                  className="size-28 rounded-lg object-cover"
                />
              )}
              <p className="text-2xl font-bold">{outcome.title}</p>
              {outcome.description && (
                <p className="text-muted-foreground">{outcome.description}</p>
              )}
            </div>
          ) : (
            <>
              <CheckCircle2 className="size-12 text-primary" />
              <RichText
                markdown={message}
                className="w-full text-lg font-medium [&_:is(ul,ol,blockquote)]:mx-auto [&_:is(ul,ol,blockquote)]:w-fit [&_:is(ul,ol,blockquote)]:text-left [&_h3]:text-2xl [&_h4]:text-xl [&_h5]:text-lg"
              />
            </>
          )}

          {showScore && (
            <div className="flex flex-col items-center gap-2">
              <p className="text-3xl font-bold">
                {result!.score} / {result!.maxScore}
              </p>
              {result!.passed != null && (
                <Badge variant={result!.passed ? "default" : "destructive"}>
                  {result!.passed ? t("player.passed") : t("player.failed")}
                </Badge>
              )}
              {result!.gradingPending && (
                <p className="text-sm text-muted-foreground">{t("player.gradingPending")}</p>
              )}
            </div>
          )}

          {result?.resultCode && (
            <div className="flex flex-col items-center gap-2 rounded-lg border p-4">
              <p className="text-sm text-muted-foreground">{t("player.resultCodeHint")}</p>
              <p className="font-mono text-3xl font-bold tracking-widest">
                {formatResultCode(result.resultCode)}
              </p>
            </div>
          )}

          {editToken && (
            <div className="flex flex-col items-center gap-2">
              <p className="text-sm text-muted-foreground">{t("edit.hint")}</p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button variant="outline" asChild>
                  <Link href={`/e/${editToken}`}>{t("edit.link")}</Link>
                </Button>
                <Button variant="ghost" onClick={copyEditLink}>
                  {t("edit.copyLink")}
                </Button>
              </div>
            </div>
          )}

          <CompletionButtons
            buttons={survey.settings.completionButtons}
            allowRestart={allowAnother}
            onRestart={onReset}
            preview={preview}
          />

          <div className="flex flex-wrap justify-center gap-2">
            {redirectUrl && (
              <Button asChild>
                <a href={redirectUrl} target="_blank" rel="noopener noreferrer">
                  {t("player.continue")}
                </a>
              </Button>
            )}
            {allowAnother && !survey.settings.hideSubmitAnother && (
              <Button variant="outline" onClick={onReset}>
                {survey.settings.submitAnotherLabel?.trim() || t("player.submitAnother")}
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {result?.corrections && result.corrections.length > 0 && (
        <AnswerCorrections survey={survey} answers={answers} corrections={result.corrections} />
      )}
      {survey.settings.postSubmitCombinedWordcloud ? (
        <CombinedWordcloudLive survey={survey} answers={answers} preview={preview} />
      ) : (
        showSummary && <LiveResultsSummary survey={survey} />
      )}
      <PoweredBy survey={survey} />
    </div>
  );
}
