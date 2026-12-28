package org.acme.service;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

import org.acme.dto.ResponseDtos.AnswerDto;
import org.acme.dto.ResponseDtos.CorrectionDto;
import org.acme.dto.ResponseDtos.FileRefDto;
import org.acme.dto.ResponseDtos.GradeDto;
import org.acme.dto.ResponseDtos.LiveScoreDto;
import org.acme.dto.ResponseDtos.QuestionGradeDto;
import org.acme.dto.ResponseDtos.QuestionResultDto;
import org.acme.dto.ResponseDtos.ResponseDto;
import org.acme.dto.ResponseDtos.ResponseEditView;
import org.acme.dto.ResponseDtos.RowResultDto;
import org.acme.dto.ResponseDtos.StudentResultDto;
import org.acme.dto.ResponseDtos.SubmitResponseRequest;
import org.acme.dto.ResponseDtos.SurveyResultsDto;
import org.acme.entity.NotificationChannel;
import org.acme.entity.NotificationEventType;
import org.acme.entity.OptionKind;
import org.acme.entity.Question;
import org.acme.entity.QuestionOption;
import org.acme.entity.SurveySettings;
import org.acme.entity.QuestionType;
import org.acme.entity.ResponseAnswer;
import org.acme.entity.Survey;
import org.acme.entity.SurveyResponse;
import org.acme.entity.SurveyStatus;
import org.acme.exception.ForbiddenAccessException;
import org.acme.exception.QuotaExceededException;
import org.acme.exception.ResourceNotFoundException;
import org.acme.mail.MailCopy;
import org.acme.repository.NotificationPreferenceRepository;
import org.acme.repository.OptionRepository;
import org.acme.repository.ResponseRepository;
import org.acme.repository.SurveyRepository;
import org.acme.resource.ClientIp;

import io.quarkus.narayana.jta.QuarkusTransaction;
import io.quarkus.runtime.StartupEvent;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.event.Observes;
import jakarta.inject.Inject;
import jakarta.transaction.Status;
import jakarta.transaction.Synchronization;
import jakarta.transaction.TransactionSynchronizationRegistry;
import jakarta.transaction.Transactional;
import org.jboss.logging.Logger;

/** Persists survey responses and aggregates them into dashboard results. */
@ApplicationScoped
public class ResponseService {

    private static final MailCopy COPY = MailCopy.of("messages");

    @Inject
    SurveyRepository surveyRepository;

    @Inject
    SurveyService surveyService;

    @Inject
    ShareLinkService shareLinkService;

    @Inject
    ResponseRepository responseRepository;

    @Inject
    OptionRepository optionRepository;

    @Inject
    SpamProtectionService spamProtection;

    @Inject
    LivePresentService livePresent;

    @Inject
    RateLimiterService rateLimiter;

    @Inject
    org.acme.mapper.SurveyMapper surveyMapper;

    @Inject
    EmailService emailService;

    @Inject
    WebhookService webhookService;

    @Inject
    PushService pushService;

    @Inject
    org.acme.resource.ResultsRelay resultsRelay;

    @Inject
    TransactionSynchronizationRegistry txRegistry;

    @Inject
    org.acme.repository.LiveSessionRepository liveSessionRepository;

    @Inject
    ProfanityFilter profanityFilter;

    @Inject
    com.fasterxml.jackson.databind.ObjectMapper objectMapper;

    @Inject
    org.acme.repository.UserRepository userRepository;

    @Inject
    NotificationPreferenceRepository notificationPrefs;

    @Inject
    NotificationRecordService notificationRecordService;

    @Inject
    PdfService pdfService;

    @Inject
    RespondentTokenService respondentTokens;

    @Inject
    org.acme.repository.RespondentTokenRepository respondentTokenRepository;

    @Inject
    RunService runService;

    /** Response-count thresholds that trigger a milestone notification (#89). */
    private static final int[] MILESTONE_THRESHOLDS =
        { 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000 };

    @org.eclipse.microprofile.config.inject.ConfigProperty(
        name = "survey.mail.async", defaultValue = "true")
    boolean mailAsync;

    @org.eclipse.microprofile.config.inject.ConfigProperty(
        name = "survey.receipt.per-survey-hourly", defaultValue = "300")
    int receiptsPerSurveyHourly;

    @org.eclipse.microprofile.config.inject.ConfigProperty(
        name = "survey.receipt.per-owner-daily", defaultValue = "1000")
    int receiptsPerOwnerDaily;

    /** Daemon pool so background email sends never keep the JVM alive. */
    private static final java.util.concurrent.ExecutorService MAIL_EXECUTOR =
        java.util.concurrent.Executors.newSingleThreadExecutor(r -> {
            var thread = new Thread(r, "email-dispatch");
            thread.setDaemon(true);
            return thread;
        });

    // ── Submit (public) ───────────────────────────────────────────

    @Transactional
    public ResponseDto submit(String surveyId, SubmitResponseRequest req) {
        return submit(surveyId, req, null);
    }

    @Transactional
    public ResponseDto submit(String surveyId, SubmitResponseRequest req, String clientIp) {
        // Survey must exist; submission is anonymous so no owner check.
        var survey = surveyRepository.findByIdOptional(surveyId)
            .orElseThrow(() -> new ResourceNotFoundException("Survey not found: " + surveyId));
        if (!Boolean.TRUE.equals(req.preview()) && survey.status != SurveyStatus.PUBLISHED) {
            throw new ForbiddenAccessException("This survey is not accepting responses.");
        }

        // Spam & bot protection (issue #31). A tripped honeypot is faked as
        // success so bots get no signal; other checks throw a generic error.
        boolean honeypotTripped = spamProtection.check(
            surveyId, survey.settings, clientIp,
            req.honeypot(), req.beginToken(), req.clientId(), req.captcha());
        if (honeypotTripped) {
            return new ResponseDto(
                UUID.randomUUID().toString(), Instant.now().toString(),
                req.durationMs(), null, null, null, java.util.List.of(), null, null, null, null, null, null,
                null, null, null, null, null, null, null);
        }

        boolean live = survey.settings != null && survey.settings.liveMode;
        var run = !Boolean.TRUE.equals(req.preview()) && runService.hasRuns(survey)
            ? runService.runForSubmit(survey, req.runId()) : null;
        var content = run != null ? runService.content(survey, run) : survey;
        boolean capped = survey.settings != null
            && survey.settings.responseLimit != null && survey.settings.responseLimit > 0;
        if (!Boolean.TRUE.equals(req.preview()) && !live
                && (capped || shareLinkService.hasResponseCap(surveyId))) {
            responseRepository.lockOrThrottle(surveyId + "|response-cap");
        }
        // Close time (#16) and response limit (#19).
        long countBeforeSubmit = responseRepository.countBySurvey(surveyId);
        if (run != null) {
            SurveyAvailability.ensureWithinWindow(survey);
            runService.ensureWithinLimit(survey, run);
        } else if (Boolean.TRUE.equals(req.preview()) && runService.hasRuns(survey)) {
            SurveyAvailability.ensureWithinWindow(survey);
        } else {
            SurveyAvailability.ensureOpen(survey, countBeforeSubmit);
        }

        // Share-link expiry / response cap (issue #16).
        shareLinkService.ensureSurveyAcceptingResponses(surveyId);

        // One-response-per-browser guard (issue #31).
        String hashedClientId = null;
        // Live players answer once per question instead (checked below).
        if (survey.settings != null && survey.settings.onePerBrowser && !survey.settings.liveMode) {
            hashedClientId = spamProtection.hashClientId(req.clientId());
            if (hashedClientId != null) responseRepository.lockOrThrottle(surveyId + "|" + hashedClientId);
            if (hashedClientId != null && (run != null
                    ? responseRepository.existsByClientIdInSession(surveyId, run.id, hashedClientId)
                    : responseRepository.existsByClientId(surveyId, hashedClientId))) {
                throw new org.acme.exception.SpamRejectedException(
                    "You have already responded to this survey.");
            }
        }
        // Live quiz players are told apart by their browser id, not their name.
        boolean livePlayer = !Boolean.TRUE.equals(req.preview())
            && survey.settings != null && survey.settings.liveMode;
        if (livePlayer) {
            hashedClientId = spamProtection.hashClientId(req.clientId());
            if (hashedClientId == null) throw badRequest("Please reload the page to keep playing.");
        }

        // Server-side answer validation (#55), e.g. slider range.
        req = fitAnswers(content, req);
        validateAnswers(content, req);
        var drawn = drawnQuestions(content, req);
        var notDrawn = notDrawn(content, drawn);

        var response = new SurveyResponse();
        response.drawnQuestionIds = drawn == null ? null : drawn.stream().sorted().toList();
        response.id = UUID.randomUUID().toString();
        response.surveyId = surveyId;
        response.submittedAt = Instant.now();
        response.durationMs = req.durationMs();
        response.clientId = hashedClientId;
        // A builder preview/test submission: stored but excluded from results,
        // consumes no quota and triggers no notifications (#).
        response.preview = Boolean.TRUE.equals(req.preview());
        // Live quiz: tag the answer with the game running now, so a restarted
        // quiz keeps its players and scores apart. Assigned here, not sent by
        // the client, so a participant can't file answers under another game.
        if (!response.preview && survey.settings != null && survey.settings.liveMode) {
            response.sessionId = liveSessionRepository.findCurrent(surveyId)
                .map(session -> session.id).orElse(null);
        }
        if (run != null) response.sessionId = run.id;

        // Respondent name (#): required when the survey enables it (real
        // submissions only — a preview test needn't fill it).
        var name = req.respondentName() != null ? req.respondentName().trim() : null;
        if (!response.preview && survey.settings != null
            && survey.settings.requireRespondentName
            && (name == null || name.isBlank())) {
            throw new org.acme.exception.SurveyIncompleteException(
                "Please enter your name before submitting.");
        }
        response.respondentName = name != null && !name.isBlank() ? name : null;

        // A live player answers the question on screen, not ones still to come.
        var shown = livePlayer ? livePresent.getState(surveyId) : null;
        if (shown != null && !"question".equals(shown.phase())) {
            throw badRequest("This question is no longer open.");
        }
        var slides = shown != null ? SurveyPages.liveSlides(survey) : List.<List<Question>>of();
        var shownQuestionIds = shown != null && shown.index() < slides.size()
            ? slides.get(shown.index()).stream().map(q -> q.id).collect(java.util.stream.Collectors.toSet())
            : null;
        if (livePlayer && response.sessionId != null && shownQuestionIds == null) {
            throw badRequest("This question is not open yet.");
        }
        var values = new java.util.HashMap<String, Object>();
        if (req.answers() != null) {
            for (var a : req.answers()) {
                if (shownQuestionIds != null && !shownQuestionIds.contains(a.questionId())) continue;
                if (notDrawn.contains(a.questionId())) continue;
                if (!acceptsAnswer(content, a.questionId()) || values.containsKey(a.questionId())) continue;
                var answer = new ResponseAnswer();
                answer.id = UUID.randomUUID().toString();
                answer.response = response;
                answer.questionId = a.questionId();
                answer.value = a.value();
                response.answers.add(answer);
                values.put(a.questionId(), a.value());
            }
        }

        if (shownQuestionIds != null && values.isEmpty()) {
            throw badRequest("This question is no longer open.");
        }
        if (livePlayer && response.sessionId != null) {
            responseRepository.lockPlayer(response.sessionId, hashedClientId);
            if (responseRepository.playerAnswered(surveyId, response.sessionId, hashedClientId, shownQuestionIds)) {
                throw new org.acme.exception.SpamRejectedException("You have already answered this question.");
            }
        }

        if (!response.preview && survey.settings != null && survey.settings.requireRespondentToken) {
            response.respondentToken = respondentTokens.redeem(
                survey, response.sessionId, req.respondentToken(), values.keySet(), clientIp);
        }

        // Quiz scoring happens server-side (issue #10).
        if (survey.settings != null && survey.settings.isQuiz) {
            response.score = QuizScoring.score(content, values);
            response.maxScore = QuizScoring.maxScore(content, response.drawnQuestionIds);
            // Live quiz: a correct answer scores more the faster it comes in (#),
            // timed from when the presenter showed the question.
            var seconds = survey.settings.liveQuestionSeconds;
            if (survey.settings.liveMode && seconds != null && seconds > 0
                && response.score != null && response.score > 0) {
                long limitMs = seconds * 1000L;
                boolean answeringShownQuestion = shown != null && shown.since() > 0
                    && "question".equals(shown.phase())
                    && shownQuestionIds != null
                    && values.keySet().stream().anyMatch(shownQuestionIds::contains);
                long elapsed = answeringShownQuestion ? System.currentTimeMillis() - shown.since() : limitMs;
                response.score = QuizScoring.speedAdjusted(response.score, elapsed, limitMs);
            }
            response.autoScore = response.score;
            applyManualGrades(content, response);
        }

        // Per-option quotas (issue #38) — atomic, race-safe; rejects if full.
        // Preview submissions must not consume quota.
        reserveQuotasOrThrow(survey, response, selectedCapped(cappedOptions(survey), response.answers));

        // Edit-after-submission token (issue #40), only when the survey allows it.
        if (survey.settings != null && survey.settings.allowEditResponses && !survey.settings.liveMode) {
            response.editToken = randomEditToken();
        }

        if (!response.preview && survey.settings != null && survey.settings.isQuiz
            && survey.settings.studentResults && !survey.settings.liveMode) {
            response.resultCode = newResultCode(surveyId);
        }

        spamProtection.consumeCaptcha(survey.settings, req.captcha());
        var dto = toDto(response, content, !live && resultsReleased(survey), true, true,
            showsCorrections(survey) ? corrections(content, values, req.shownQuestionIds()) : null);
        if (survey.settings != null && !survey.settings.storesResponses()) {
            return dto;
        }
        responseRepository.persist(response);

        // Preview/test submissions are owner-internal: no emails, webhooks, push,
        // or live-results broadcast — and they're filtered out of results below.
        if (response.preview) {
            return dto;
        }

        // Email notifications & receipts (issue #24) — best-effort, never blocks
        // or fails the submission. Owner email is resolved here (in-transaction)
        // and only the actual send runs off-thread.
        String runLabel = run != null ? run.label : null;
        dispatchEmails(survey, response, receiptAllowed(survey, req.respondentEmail(), clientIp)
            ? req.respondentEmail() : null, req.locale(), runLabel);

        // Outbound webhooks (issue #36) — HMAC-signed, off-thread, best-effort.
        webhookService.dispatchResponse(surveyId, toDto(response, content, true, false, true),
            run != null ? run.id : null, runLabel);

        // Per-response owner notifications. Skipped in live mode, where every
        // player answer is its own response (200 players x 10 questions would be
        // 2000 notifications per game) and the owner is watching live anyway.
        if (survey.settings == null || !survey.settings.liveMode) {
            // Native push to the owner's devices (mobile app) — opt-in, best-effort.
            String newResponseBody = COPY.t(userRepository.localeOf(survey.ownerId), "notify.response.body");
            pushService.notifyUser(
                survey.ownerId, NotificationEventType.NEW_RESPONSE,
                survey.title, newResponseBody);

            // In-app notification (#89) — opt-in, best-effort.
            notificationRecordService.record(
                survey.ownerId, NotificationEventType.NEW_RESPONSE,
                survey.title, newResponseBody,
                "/surveys/" + survey.id + "/results");
        }

        // Response-milestone notification (#89) — fires once per threshold crossing.
        maybeNotifyMilestone(survey, countBeforeSubmit + 1);

        // Live-results push (wordcloud / presentation mode) — best-effort, never
        // blocks or fails the submission. When live results are enabled we push
        // the just-submitted words as a delta so viewers update their cloud
        // without a refetch; otherwise a bare "updated" ping triggers an
        // (authenticated) refetch so nothing leaks on the open socket. Sent only
        // once committed: a viewer refetching on the ping must see this response.
        var resultsMessage = run != null ? "updated" : buildResultsBroadcast(content, req);
        afterCommit(() -> resultsRelay.broadcast(surveyId, resultsMessage));

        return dto;
    }

    /** Run {@code action} once the current transaction commits (now if there is none). */
    private void afterCommit(Runnable action) {
        if (txRegistry.getTransactionStatus() != Status.STATUS_ACTIVE) {
            action.run();
            return;
        }
        txRegistry.registerInterposedSynchronization(new Synchronization() {
            @Override
            public void beforeCompletion() {
                // Nothing to do before the commit.
            }

            @Override
            public void afterCompletion(int status) {
                if (status == Status.STATUS_COMMITTED) action.run();
            }
        });
    }

    /** Normalize a wordcloud word so deltas key the same as aggregation. */
    private static String normalizeWord(String s) {
        return s.trim().toLowerCase().replaceAll("\\s+", " ");
    }

    /**
     * Build the live-results socket message for a submission. When the survey
     * exposes live results, returns a JSON delta of the just-submitted wordcloud
     * words (profanity-filtered) so viewers merge it into their cloud without a
     * refetch. Otherwise returns the bare {@code "updated"} ping. Best-effort:
     * any failure falls back to the ping.
     */
    private String buildResultsBroadcast(Survey survey, SubmitResponseRequest req) {
        try {
            if (survey.settings == null || !survey.settings.sharesLiveResults()
                || req.answers() == null) {
                return "updated";
            }
            var byId = new HashMap<String, Question>();
            for (var q : survey.questions) byId.put(q.id, q);

            var deltas = new ArrayList<Map<String, Object>>();
            for (var a : req.answers()) {
                var q = byId.get(a.questionId());
                if (q == null || !LiveExposure.allowed(survey, q)) continue;
                if (q.type != QuestionType.WORDCLOUD) return "updated";
                boolean filter = q.settings == null
                    || !Boolean.FALSE.equals(q.settings.get("filterProfanity"));
                var words = new ArrayList<String>();
                if (a.value() instanceof List<?> list) {
                    for (var w : list) {
                        if (w instanceof String s) {
                            var norm = normalizeWord(s);
                            if (norm.isBlank()) continue;
                            if (filter && profanityFilter.isProfane(norm)) continue;
                            words.add(norm);
                        }
                    }
                }
                if (!words.isEmpty()) {
                    deltas.add(Map.of("questionId", q.id, "words", words));
                }
            }
            if (deltas.isEmpty()) return "updated";
            return objectMapper.writeValueAsString(Map.of("v", 1, "deltas", deltas));
        } catch (Exception e) {
            return "updated";
        }
    }

    /** Receipts go to an address the respondent types in, so they get a small
     *  budget per recipient, per sender, per survey and per owner, spent only when the survey sends receipts. */
    private boolean receiptAllowed(Survey survey, String email, String clientIp) {
        if (survey.settings == null || !survey.settings.respondentReceipts
            || email == null || email.isBlank()) return false;
        return rateLimiter.allow("receipt|to|" + email.trim().toLowerCase(), 3, 3600)
            && rateLimiter.allow("receipt|ip|" + ClientIp.bucket(clientIp), 60, 3600)
            && rateLimiter.allow("receipt|survey|" + survey.id, receiptsPerSurveyHourly, 3600)
            && rateLimiter.allow("receipt|owner|" + survey.ownerId, receiptsPerOwnerDaily, 86400);
    }

    private static String receiptMessage(Survey survey, String locale) {
        var translations = locale != null && survey.languages != null && survey.languages.contains(locale)
            && !locale.equals(survey.defaultLanguage) && survey.i18n != null ? survey.i18n.get(locale) : null;
        var translated = translations == null ? null : translations.get(SurveySettings.RECEIPT_MESSAGE_KEY);
        return translated == null || translated.isBlank() || survey.settings.receiptMessage == null
            ? survey.settings.receiptMessage : translated;
    }

    /** Fire owner notification + respondent receipt without blocking submit. */
    private void dispatchEmails(Survey survey, SurveyResponse response,
                                String respondentEmail, String respondentLocale, String runLabel) {
        if (survey.settings == null) return;
        var settings = survey.settings;

        // Owner email also requires the account-level "new response → email"
        // preference to be on (issue #89), on top of the per-survey cadence.
        var owner = userRepository.findByIdOptional(survey.ownerId).orElse(null);
        String ownerEmail = "each".equals(settings.ownerNotify)
            && notificationPrefs.isEnabled(survey.ownerId,
                NotificationEventType.NEW_RESPONSE.key(), NotificationChannel.EMAIL.key())
            ? (owner == null ? null : owner.email)
            : null;
        boolean wantReceipt = settings.respondentReceipts
            && respondentEmail != null && !respondentEmail.isBlank();
        if (ownerEmail == null && !wantReceipt) return;

        String title = survey.title;
        String surveyId = survey.id;
        boolean isQuiz = settings.isQuiz;
        boolean showScore = !settings.liveMode && (resultsReleased(survey) || scoreVisible(survey));
        Integer score = showScore ? response.score : null;
        Integer maxScore = showScore ? response.maxScore : null;
        // The respondent has no account, so their language comes from the form
        // they just filled in; failing that, from the owner whose survey it is —
        // a German survey's receipt should not arrive in English.
        String receiptLocale = respondentLocale != null && !respondentLocale.isBlank()
            ? respondentLocale
            : (owner == null ? null : owner.locale);
        String receiptMessage = receiptMessage(survey, receiptLocale);

        Runnable task = () -> {
            if (ownerEmail != null) {
                emailService.sendOwnerNotification(ownerEmail, surveyId, title);
            }
            if (wantReceipt) {
                emailService.sendReceipt(
                    respondentEmail, title, isQuiz, score, maxScore, receiptLocale, runLabel, receiptMessage);
            }
        };

        if (mailAsync) {
            MAIL_EXECUTOR.execute(() -> {
                try {
                    task.run();
                } catch (Exception ignored) {
                    // best-effort; submission already succeeded
                }
            });
        } else {
            task.run();
        }
    }

    /**
     * Fire a response-milestone notification (#89) the first time {@code
     * newCount} reaches or passes a threshold beyond what's already been
     * notified for this survey — never on every response after.
     */
    private void maybeNotifyMilestone(Survey survey, long newCount) {
        int highestCrossed = survey.milestoneNotified;
        for (int threshold : MILESTONE_THRESHOLDS) {
            if (newCount >= threshold && threshold > highestCrossed) {
                highestCrossed = threshold;
            }
        }
        if (highestCrossed == survey.milestoneNotified) return;
        survey.milestoneNotified = highestCrossed;
        final int milestone = highestCrossed;

        String locale = userRepository.localeOf(survey.ownerId);
        String title = COPY.t(locale, "notify.milestone.title");
        String body = COPY.t(locale, "notify.milestone.body", survey.title, milestone);
        pushService.notifyUser(survey.ownerId, NotificationEventType.RESPONSE_MILESTONE, title, body);
        notificationRecordService.record(survey.ownerId, NotificationEventType.RESPONSE_MILESTONE,
            title, body, "/surveys/" + survey.id + "/results");
        if (notificationPrefs.isEnabled(survey.ownerId,
                NotificationEventType.RESPONSE_MILESTONE.key(), NotificationChannel.EMAIL.key())) {
            userRepository.findByIdOptional(survey.ownerId).ifPresent(owner -> {
                if (mailAsync) {
                    MAIL_EXECUTOR.execute(() -> {
                        try {
                            emailService.sendMilestoneNotification(owner.email, survey.title, milestone);
                        } catch (Exception ignored) {
                            // best-effort
                        }
                    });
                } else {
                    emailService.sendMilestoneNotification(owner.email, survey.title, milestone);
                }
            });
        }
    }

    // ── Edit after submission (issue #40) — public, token-scoped ──

    /** Re-open a response for editing via its private token. */
    public ResponseEditView getForEdit(String editToken) {
        var response = findEditableOrThrow(editToken);
        var survey = surveyRepository.findByIdOptional(response.surveyId)
            .orElseThrow(() -> new ResourceNotFoundException("Survey not found"));
        return new ResponseEditView(response.surveyId,
            runService.isScheduledRun(response.sessionId) ? response.sessionId : null,
            toDto(response, runService.contentBySession(survey).apply(response.sessionId), resultsReleased(survey), true));
    }

    /** Replace a response's answers in place (no new row → no double-counting). */
    @Transactional
    public ResponseDto updateForEdit(String editToken, SubmitResponseRequest req) {
        responseRepository.lock("editToken", editToken);
        var response = findEditableOrThrow(editToken);
        var survey = surveyRepository.findByIdOptional(response.surveyId)
            .orElseThrow(() -> new ResourceNotFoundException("Survey not found"));
        var content = runService.contentBySession(survey).apply(response.sessionId);

        // Server-side answer validation (#55), e.g. slider range.
        req = fitAnswers(content, req);
        validateAnswers(content, req);
        if (response.drawnQuestionIds == null) {
            var drawn = drawnQuestions(content, req);
            response.drawnQuestionIds = drawn == null ? null : drawn.stream().sorted().toList();
        }
        var notDrawn = notDrawn(content,
            response.drawnQuestionIds == null ? null : new HashSet<>(response.drawnQuestionIds));

        var capped = cappedOptions(survey);
        var heldBefore = selectedCapped(capped, response.answers);

        // Grades stay on answers the respondent left unchanged (public #6).
        var previous = new java.util.HashMap<String, ResponseAnswer>();
        for (var old : response.answers) previous.put(old.questionId, old);
        response.answers.clear();
        var values = new java.util.HashMap<String, Object>();
        if (req.answers() != null) {
            for (var a : req.answers()) {
                if (notDrawn.contains(a.questionId())) continue;
                if (!acceptsAnswer(content, a.questionId()) || values.containsKey(a.questionId())) continue;
                var answer = new ResponseAnswer();
                answer.id = UUID.randomUUID().toString();
                answer.response = response;
                answer.questionId = a.questionId();
                answer.value = a.value();
                var old = previous.get(a.questionId());
                if (old != null && ChoiceAnswers.same(old.value, a.value())) {
                    answer.awardedPoints = old.awardedPoints;
                    answer.gradedMax = old.gradedMax;
                    answer.gradedAt = old.gradedAt;
                    answer.feedback = old.feedback;
                }
                response.answers.add(answer);
                values.put(a.questionId(), a.value());
            }
        }

        if (survey.settings != null && survey.settings.isQuiz) {
            response.autoScore = QuizScoring.score(content, values);
            response.maxScore = QuizScoring.maxScore(content, response.drawnQuestionIds);
            applyManualGrades(content, response);
        }

        // Kept picks keep their seat even when the option is full by now (#38).
        var held = selectedCapped(capped, response.answers);
        releaseQuotas(response, without(heldBefore, held));
        reserveQuotasOrThrow(survey, response, without(held, heldBefore));

        response.editedAt = Instant.now();
        return toDto(response, content, resultsReleased(survey), true);
    }

    private SurveyResponse findEditableOrThrow(String editToken) {
        if (editToken == null || editToken.isBlank()) {
            throw new ResourceNotFoundException("Response not found.");
        }
        var response = responseRepository.findByEditToken(editToken)
            .orElseThrow(() -> new ResourceNotFoundException("Response not found."));
        var survey = surveyRepository.findByIdOptional(response.surveyId).orElse(null);
        if (survey == null || survey.settings == null || !survey.settings.allowEditResponses
            || survey.settings.liveMode
            || survey.status != SurveyStatus.PUBLISHED || resultsReleased(survey)) {
            // The owner disabled editing, closed the survey or released results.
            throw new ResourceNotFoundException("Editing is no longer available.");
        }
        var run = response.sessionId == null ? null : liveSessionRepository.findByIdOptional(response.sessionId)
            .filter(org.acme.entity.LiveSession::isScheduled).orElse(null);
        SurveyAvailability.ensureOpen(survey, 0);
        if (run != null && !run.isOpen(Instant.now())) {
            throw new ResourceNotFoundException("Editing is no longer available.");
        }
        return response;
    }

    // ── Owner reads ───────────────────────────────────────────────

    public List<ResponseDto> list(
        String ownerId, String surveyId, String from, String to, boolean includePreview) {
        return list(ownerId, surveyId, from, to, includePreview, null);
    }

    /** Owner's response list, optionally narrowed to one live quiz session. */
    public List<ResponseDto> list(
        String ownerId, String surveyId, String from, String to, boolean includePreview,
        String sessionId) {
        var survey = requireOwnedSurvey(ownerId, surveyId);
        var fromInstant = parseInstant(from);
        var toInstant = parseInstant(to);
        var contentOf = runService.contentBySession(survey);
        return responseRepository.findBySurvey(surveyId, includePreview, sessionId).stream()
            .filter(r -> fromInstant == null || !r.submittedAt.isBefore(fromInstant))
            .filter(r -> toInstant == null || !r.submittedAt.isAfter(toInstant))
            .map(r -> toDto(r, contentOf.apply(r.sessionId), true, false, true))
            .toList();
    }

    private static Instant parseInstant(String value) {
        if (value == null || value.isBlank()) return null;
        try {
            return Instant.parse(value);
        } catch (java.time.format.DateTimeParseException e) {
            return null;
        }
    }

    // ── Manual grading (public #6) ────────────────────────────────

    /**
     * Set teacher-awarded points on a response's manually graded answers —
     * owner and editors only. Each grade must target a manually graded
     * question the respondent answered, within 0..1000; points above
     * the question's maximum count as bonus.
     */
    @Transactional
    public ResponseDto grade(String userId, String surveyId, String responseId, List<GradeDto> grades) {
        var survey = surveyService.requireEditable(userId, surveyId);
        var response = requireGradableResponse(survey, responseId);
        boolean overridable = !survey.settings.liveMode;
        var content = runService.contentBySession(survey).apply(response.sessionId);

        var questions = new HashMap<String, Question>();
        for (var q : content.questions) questions.put(q.id, q);

        var now = Instant.now();
        for (var g : grades) {
            setGrade(requireGradableQuestion(questions.get(g.questionId()), overridable),
                response, g.points(), now);
        }
        applyManualGrades(content, response);
        return toDto(response, content, true, false, true);
    }

    @Transactional
    public void rescore(Survey survey) {
        if (survey.settings == null || !survey.settings.isQuiz || survey.settings.liveMode) return;
        var contentOf = runService.contentBySession(survey);
        for (var response : responseRepository.list("surveyId", survey.id)) {
            var content = contentOf.apply(response.sessionId);
            var values = new HashMap<String, Object>();
            for (var a : response.answers) values.put(a.questionId, a.value);
            response.autoScore = QuizScoring.score(content, values);
            applyManualGrades(content, response);
        }
    }

    @Transactional
    public List<ResponseDto> gradeQuestion(
        String userId, String surveyId, String questionId, List<QuestionGradeDto> grades) {
        var survey = surveyService.requireEditable(userId, surveyId);
        if (survey.settings == null || !survey.settings.isQuiz) {
            throw badRequest("Grading is only available for quizzes.");
        }
        boolean overridable = !survey.settings.liveMode;
        requireGradableQuestion(questionOf(runService.resultsContent(survey, null), questionId), overridable);

        var now = Instant.now();
        var graded = new ArrayList<ResponseDto>();
        var contentOf = runService.contentBySession(survey);
        for (var g : grades) {
            var response = requireGradableResponse(survey, g.responseId());
            var content = contentOf.apply(response.sessionId);
            setGrade(requireGradableQuestion(questionOf(content, questionId), overridable), response, g.points(), now);
            applyManualGrades(content, response);
            graded.add(toDto(response, content, true, false, true));
        }
        return graded;
    }

    @Transactional
    public List<ResponseDto> answerFeedback(
        String userId, String surveyId, String questionId, List<String> responseIds, String feedback) {
        var survey = surveyService.requireEditable(userId, surveyId);
        if (survey.settings != null && survey.settings.liveMode) {
            throw badRequest("Players don't see feedback in live quizzes.");
        }
        var known = questionOf(runService.resultsContent(survey, null), questionId);
        if (known == null || !known.type.isAnswerable()) {
            throw badRequest("There is no such question to comment on.");
        }
        String text = feedback != null && !feedback.isBlank() ? feedback.strip() : null;
        var updated = new ArrayList<ResponseDto>();
        var contentOf = runService.contentBySession(survey);
        for (var responseId : responseIds) {
            var response = requireGradableResponse(survey, responseId);
            var content = contentOf.apply(response.sessionId);
            var question = questionOf(content, questionId);
            if (question == null || !question.type.isAnswerable()) {
                throw badRequest("There is no such question to comment on.");
            }
            answerTo(question, response).feedback = text;
            updated.add(toDto(response, content, true, false, true));
        }
        return updated;
    }

    private static Question questionOf(Survey survey, String questionId) {
        return survey.questions.stream().filter(q -> q.id.equals(questionId)).findFirst().orElse(null);
    }

    private static ResponseAnswer answerTo(Question q, SurveyResponse response) {
        return response.answers.stream()
            .filter(a -> a.questionId.equals(q.id))
            .findFirst()
            .filter(a -> !isBlankAnswer(a.value))
            .orElseThrow(() -> badRequest("There is no answer to grade for this question."));
    }

    private static Question requireGradableQuestion(Question q, boolean overridable) {
        if (q == null || !(QuizScoring.isManuallyGraded(q) || overridable && QuizScoring.isScorable(q))) {
            throw badRequest("This question can't be graded manually.");
        }
        return q;
    }

    private static void setGrade(Question q, SurveyResponse response, Integer points, Instant now) {
        var answer = answerTo(q, response);
        if (points != null && (points < 0 || points > QuizScoring.POINTS_LIMIT)) {
            throw badRequest("Points must be between 0 and " + QuizScoring.POINTS_LIMIT + ".");
        }
        answer.awardedPoints = points;
        answer.gradedMax = points != null ? QuizScoring.pointsFor(q) : null;
        answer.gradedAt = points != null ? now : null;
    }

    @Transactional
    public ResponseDto review(String userId, String surveyId, String responseId, Integer bonusPoints, String feedback) {
        var survey = surveyService.requireEditable(userId, surveyId);
        var response = requireGradableResponse(survey, responseId);
        response.bonusPoints = bonusPoints != null && bonusPoints != 0 ? bonusPoints : null;
        response.feedback = feedback != null && !feedback.isBlank() ? feedback.strip() : null;
        var content = runService.contentBySession(survey).apply(response.sessionId);
        applyManualGrades(content, response);
        return toDto(response, content, true, false, true);
    }

    private SurveyResponse requireGradableResponse(Survey survey, String responseId) {
        if (survey.settings == null || !survey.settings.isQuiz) {
            throw badRequest("Grading is only available for quizzes.");
        }
        return responseRepository.findByIdOptional(responseId)
            .filter(r -> r.surveyId.equals(survey.id))
            .orElseThrow(() -> new ResourceNotFoundException("Response not found: " + responseId));
    }

    public boolean hasResponded(String surveyId, String clientId, String runId) {
        var survey = surveyRepository.findByIdOptional(surveyId).orElse(null);
        if (survey == null || survey.settings == null || !survey.settings.onePerBrowser) return false;
        var hashed = spamProtection.hashClientId(clientId);
        if (hashed == null) return false;
        if (!runService.hasRuns(survey)) return responseRepository.existsByClientId(surveyId, hashed);
        var run = runService.runForCheck(survey, runId);
        return run != null && responseRepository.existsByClientIdInSession(surveyId, run.id, hashed);
    }

    /** A live quiz player's points for {@code questionId} (default: the shown one) once it is
     *  closed: revealed, or passed by the presenter. Later questions stay hidden too, since
     *  answers sent before the presenter's first broadcast are not tied to the shown one. */
    public LiveScoreDto liveScore(String surveyId, String clientId, String questionId) {
        var survey = surveyRepository.findByIdOptional(surveyId)
            .filter(s -> s.settings != null && s.settings.liveMode && s.settings.isQuiz)
            .orElseThrow(() -> new ResourceNotFoundException("Survey not found: " + surveyId));
        var shown = livePresent.getState(surveyId);
        var hashed = spamProtection.hashClientId(clientId);
        var session = liveSessionRepository.findCurrent(surveyId).orElse(null);
        if (shown == null || hashed == null || session == null) return new LiveScoreDto(null);
        boolean shownClosed = "reveal".equals(shown.phase()) || "results".equals(shown.phase());
        var slides = SurveyPages.liveSlides(survey);
        int target = questionId == null ? (shownClosed ? shown.index() : -1)
            : java.util.stream.IntStream.range(0, slides.size())
                .filter(i -> slides.get(i).stream().anyMatch(q -> q.id.equals(questionId)))
                .findFirst().orElse(-1);
        if (target < 0 || target >= slides.size() || target > shown.index()
            || (target == shown.index() && !shownClosed)) {
            return new LiveScoreDto(null);
        }
        var scoredIds = questionId != null ? List.of(questionId) : slides.get(target).stream().map(q -> q.id).toList();
        return new LiveScoreDto(scoredIds.stream()
            .map(id -> responseRepository.playerScore(surveyId, session.id, hashed, id))
            .filter(java.util.Objects::nonNull)
            .findFirst().orElse(null));
    }

    public StudentResultDto studentResult(String surveyId, String code) {
        var survey = surveyRepository.findByIdOptional(surveyId)
            .filter(ResponseService::resultsReleased)
            .orElseThrow(() -> new ResourceNotFoundException("Results are not available."));
        var normalized = code.toUpperCase(java.util.Locale.ROOT).replaceAll("[^A-Z0-9]", "");
        var response = responseRepository.findByResultCode(surveyId, normalized)
            .orElseThrow(() -> new ResourceNotFoundException("No result found for this code."));
        var content = runService.contentBySession(survey).apply(response.sessionId);
        if (content == survey && runService.hasRuns(survey)) content = runService.withoutContent(survey);
        return new StudentResultDto(surveyMapper.toDto(content, false), toDto(response, content, true, false));
    }

    private static boolean resultsReleased(Survey survey) {
        return survey.settings != null && survey.settings.isQuiz
            && survey.settings.studentResults && survey.settings.resultsReleased;
    }

    private String newResultCode(String surveyId) {
        while (true) {
            var code = new StringBuilder(RESULT_CODE_LENGTH);
            for (int i = 0; i < RESULT_CODE_LENGTH; i++) {
                code.append(RESULT_CODE_ALPHABET.charAt(EDIT_RANDOM.nextInt(RESULT_CODE_ALPHABET.length())));
            }
            if (responseRepository.findByResultCode(surveyId, code.toString()).isEmpty()) {
                return code.toString();
            }
        }
    }

    /**
     * score = auto score + awarded points. While an answered, manually graded
     * question has no points yet the response is pending and pass/fail stays
     * open (null).
     */
    private static void applyManualGrades(Survey survey, SurveyResponse response) {
        var answers = new HashMap<String, ResponseAnswer>();
        for (var a : response.answers) answers.put(a.questionId, a);
        boolean live = survey.settings != null && survey.settings.liveMode;
        int awarded = response.bonusPoints != null ? response.bonusPoints : 0;
        if (live) {
            awarded += response.autoScore != null ? response.autoScore : 0;
        } else {
            response.maxScore = QuizScoring.maxScore(survey, response.drawnQuestionIds);
        }
        boolean pending = false;
        for (var q : survey.questions) {
            if (QuizScoring.isScorable(q)) {
                var answer = answers.get(q.id);
                if (!live && answer != null) {
                    awarded += answer.awardedPoints != null ? settledPoints(q, answer) : autoPoints(q, answer.value);
                }
                continue;
            }
            if (!QuizScoring.isManuallyGraded(q) || QuizScoring.pointsFor(q) == 0) continue;
            var answer = answers.get(q.id);
            if (answer == null || isBlankAnswer(answer.value)) continue; // unanswered = 0
            if (answer.awardedPoints == null) {
                pending = true;
            } else {
                awarded += settledPoints(q, answer);
            }
        }
        response.score = awarded;
        response.gradingPending = pending;
        var passingScore = survey.settings != null ? survey.settings.passingScore : null;
        response.passed = pending || passingScore == null ? null : response.score >= passingScore;
    }

    private static final Instant BONUS_POINTS_SINCE = Instant.parse("2026-11-18T19:42:03Z");
    private static final Logger LOG = Logger.getLogger(ResponseService.class);

    private record SettledGrade(int points, int gradedMax) {}

    private static SettledGrade settle(int awarded, Integer gradedMax, Instant gradedAt, int max) {
        boolean bonusEra = gradedAt != null && !gradedAt.isBefore(BONUS_POINTS_SINCE);
        int given = gradedMax != null ? gradedMax : bonusEra && awarded > max ? max : awarded;
        return given > max
            ? new SettledGrade(Math.min(awarded, max) + Math.max(0, awarded - given), max)
            : new SettledGrade(awarded, given);
    }

    private static int settledPoints(Question q, ResponseAnswer answer) {
        var settled = settle(answer.awardedPoints, answer.gradedMax, answer.gradedAt, QuizScoring.pointsFor(q));
        answer.awardedPoints = settled.points();
        answer.gradedMax = settled.gradedMax();
        return settled.points();
    }

    private record PendingGrade(String answerId, int awarded, SettledGrade settled) {}

    public void settleGradesWithoutMaximum(@Observes StartupEvent event) {
        try {
            QuarkusTransaction.requiringNew().call(this::gradesWithoutMaximum).forEach(this::storeSettledGrade);
        } catch (RuntimeException e) {
            LOG.error("Could not settle grades without a recorded maximum", e);
        }
    }

    private List<PendingGrade> gradesWithoutMaximum() {
        List<ResponseAnswer> answers = ResponseAnswer.list("awardedPoints is not null and gradedMax is null");
        var questionsBySurvey = new HashMap<String, Map<String, Question>>();
        var pending = new ArrayList<PendingGrade>();
        for (var answer : answers) {
            var questions = questionsBySurvey.computeIfAbsent(answer.response.surveyId, id ->
                surveyRepository.findByIdOptional(id)
                    .filter(survey -> survey.settings != null && survey.settings.isQuiz)
                    .map(survey -> survey.questions.stream().collect(
                        Collectors.toMap(q -> q.id, q -> q, (a, b) -> a)))
                    .orElse(Map.of()));
            var question = questions.get(answer.questionId);
            var settled = question != null
                ? settle(answer.awardedPoints, null, answer.gradedAt, QuizScoring.pointsFor(question))
                : new SettledGrade(answer.awardedPoints, answer.awardedPoints);
            pending.add(new PendingGrade(answer.id, answer.awardedPoints, settled));
        }
        return pending;
    }

    private void storeSettledGrade(PendingGrade grade) {
        try {
            QuarkusTransaction.requiringNew().run(() -> {
                var em = responseRepository.getEntityManager();
                em.createNativeQuery("set local lock_timeout = '3s'").executeUpdate();
                em.createQuery("update ResponseAnswer a set a.awardedPoints = :points, a.gradedMax = :gradedMax"
                        + " where a.id = :id and a.gradedMax is null and a.awardedPoints = :awarded")
                    .setParameter("points", grade.settled().points())
                    .setParameter("gradedMax", grade.settled().gradedMax())
                    .setParameter("id", grade.answerId())
                    .setParameter("awarded", grade.awarded())
                    .executeUpdate();
            });
        } catch (RuntimeException e) {
            LOG.warnf(e, "Could not settle grade %s", grade.answerId());
        }
    }

    private static boolean isBlankAnswer(Object value) {
        if (value == null) return true;
        if (value instanceof String s) return s.isBlank();
        if (value instanceof java.util.Collection<?> c) return c.isEmpty();
        return false;
    }

    // ── Owner deletes (issue #25) ─────────────────────────────────

    @Transactional
    public void deleteResponse(String ownerId, String surveyId, String responseId) {
        surveyService.requireOwner(ownerId, surveyId);
        var response = responseRepository.lock("id", responseId)
            .filter(r -> r.surveyId.equals(surveyId))
            .orElseThrow(() -> new ResourceNotFoundException("Response not found: " + responseId));
        // Free any quota the deleted response held (#38).
        var survey = surveyRepository.findByIdOptional(surveyId).orElse(null);
        if (survey != null) {
            releaseQuotas(response, selectedCapped(cappedOptions(survey), response.answers));
        }
        responseRepository.delete(response);
    }

    @Transactional
    public long clearResponses(String ownerId, String surveyId) {
        surveyService.requireOwner(ownerId, surveyId);
        // Clear everything, including any preview/test rows.
        var responses = responseRepository.findBySurvey(surveyId, true);
        responses.forEach(responseRepository::delete);
        // All responses gone → reset every option counter for the survey (#38),
        // and drop the now-empty live quiz sessions.
        optionRepository.resetUsedForSurvey(surveyId);
        liveSessionRepository.deleteBySurvey(surveyId);
        respondentTokenRepository.releaseAll(surveyId);
        return responses.size();
    }

    /** Delete the survey's preview/test submissions now (owner "delete preview"). */
    @Transactional
    public long deletePreviewResponses(String ownerId, String surveyId) {
        surveyService.requireOwner(ownerId, surveyId);
        return responseRepository.deletePreviewBySurvey(surveyId);
    }

    /** Auto-purge preview submissions older than 5 minutes (#). */
    @org.eclipse.microprofile.config.inject.ConfigProperty(
        name = "survey.preview.ttl-minutes", defaultValue = "5")
    long previewTtlMinutes;

    @io.quarkus.scheduler.Scheduled(every = "60s")
    @Transactional
    void purgeOldPreviewResponses() {
        var cutoff = Instant.now().minus(previewTtlMinutes, ChronoUnit.MINUTES);
        responseRepository.deletePreviewOlderThan(cutoff);
    }

    // ── Data retention (issue #64) ────────────────────────────────

    private static final Set<QuestionType> IDENTIFYING_TYPES = java.util.EnumSet.of(
        QuestionType.SHORT_ANSWER, QuestionType.LONG_ANSWER, QuestionType.WORDCLOUD,
        QuestionType.DATE, QuestionType.FILE_UPLOAD, QuestionType.SIGNATURE);

    /**
     * Purge or anonymise responses to {@code survey} older than its retention
     * window. Delete mode releases any quota the response held (#38);
     * anonymise mode de-links the response from the respondent (clears the
     * hashed client id, edit token and name, and drops free-text, date, file
     * and signature answers) while keeping the rest for aggregates.
     * Runs in its own transaction per survey. Returns the number affected.
     */
    @Transactional
    public int applyRetention(Survey survey, int retentionDays, boolean anonymize) {
        Instant cutoff = Instant.now().minus(retentionDays, ChronoUnit.DAYS);
        var expired = responseRepository.findOlderThan(survey.id, cutoff);
        if (expired.isEmpty()) return 0;
        if (anonymize) {
            var identifying = new HashSet<String>();
            for (var q : surveyRepository.findById(survey.id).questions) {
                if (IDENTIFYING_TYPES.contains(q.type)) identifying.add(q.id);
            }
            for (var r : expired) {
                r.clientId = null;
                r.editToken = null;
                r.respondentName = null;
                r.respondentToken = null;
                r.feedback = null;
                r.resultCode = null;
                r.answers.removeIf(a -> identifying.contains(a.questionId));
                r.answers.forEach(a -> a.feedback = null);
            }
        } else {
            var capped = cappedOptions(survey);
            for (var r : expired) {
                releaseQuotas(r, selectedCapped(capped, r.answers));
                responseRepository.delete(r);
            }
        }
        return expired.size();
    }

    public SurveyResultsDto results(String ownerId, String surveyId, boolean includePreview) {
        return results(ownerId, surveyId, includePreview, null);
    }

    /** Dashboard results, optionally narrowed to one live quiz session. */
    public SurveyResultsDto results(
        String ownerId, String surveyId, boolean includePreview, String sessionId) {
        var survey = runService.resultsContent(requireOwnedSurvey(ownerId, surveyId), sessionId);
        var responses = responseRepository.findBySurvey(surveyId, includePreview, sessionId);

        var lastResponseAt = responses.stream()
            .map(r -> r.submittedAt)
            .max(Instant::compareTo)
            .map(Instant::toString)
            .orElse(null);

        var avgDurationMs = responses.stream()
            .map(r -> r.durationMs)
            .filter(java.util.Objects::nonNull)
            .mapToLong(Long::longValue)
            .average()
            .stream()
            .mapToObj(avg -> Long.valueOf(Math.round(avg)))
            .findFirst()
            .orElse(null);

        var questionResults = SurveyPages.questionsInPageOrder(survey).stream()
            .filter(q -> q.type.isAnswerable())
            .map(q -> aggregateQuestion(q, responses, value -> true))
            .toList();

        var quiz = (survey.settings != null && survey.settings.isQuiz)
            ? quizStats(survey, responses)
            : null;

        return new SurveyResultsDto(
            survey.id, survey.title, responses.size(), lastResponseAt, avgDurationMs,
            questionResults, quiz);
    }

    private org.acme.dto.ResponseDtos.QuizStatsDto quizStats(
        Survey survey, List<SurveyResponse> responses) {
        var scored = responses.stream().filter(r -> r.score != null).toList();
        var maxScore = QuizScoring.maxScore(survey);
        var average = scored.stream().mapToInt(r -> r.score).average().orElse(0.0);
        var passed = scored.stream().filter(r -> Boolean.TRUE.equals(r.passed)).count();
        var failed = scored.stream().filter(r -> Boolean.FALSE.equals(r.passed)).count();

        var counts = new java.util.TreeMap<Integer, Long>();
        for (var r : scored) {
            counts.merge(r.score, 1L, Long::sum);
        }
        var distribution = counts.entrySet().stream()
            .map(e -> new org.acme.dto.ResponseDtos.ScoreBucket(e.getKey(), e.getValue()))
            .toList();

        return new org.acme.dto.ResponseDtos.QuizStatsDto(
            maxScore, survey.settings.passingScore, average, passed, failed, distribution);
    }

    // ── Live results (public, issue #21) ──────────────────────────

    @Transactional
    public SurveyResultsDto liveResults(String surveyId, String runId) {
        var master = surveyRepository.findByIdOptional(surveyId)
            .filter(s -> s.status == SurveyStatus.PUBLISHED)
            .orElseThrow(() -> new ResourceNotFoundException("Survey not found: " + surveyId));
        if (master.settings == null || !master.settings.sharesLiveResults()) {
            throw new ForbiddenAccessException("Live results are not enabled.");
        }
        var run = runService.hasRuns(master) ? runService.runForSubmit(master, runId) : null;
        var survey = run != null ? runService.content(master, run) : master;
        var responses = run != null
            ? responseRepository.findBySurvey(surveyId, false, run.id)
            : responseRepository.findBySurvey(surveyId);
        var current = new HashMap<String, Question>();
        master.questions.forEach(q -> current.put(q.id, q));
        var questions = SurveyPages.questionsInPageOrder(survey).stream()
            .filter(q -> LiveExposure.allowed(survey, q))
            .map(q -> aggregateQuestion(q, LiveExposure.answeredSince(current.get(q.id), q, responses),
                value -> countsPublicly(q, value)))
            .toList();
        if (survey.settings.postSubmitCombinedWordcloud) {
            var wordCounts = questions.stream()
                .map(q -> new QuestionResultDto(
                    q.questionId(), q.type(), q.title(), 0, q.optionCounts(), null, null, null, null, null))
                .toList();
            return new SurveyResultsDto(survey.id, survey.title, 0, null, null, wordCounts, null);
        }
        return new SurveyResultsDto(
            survey.id, survey.title, responses.size(), null, null, questions, null);
    }

    // ── Aggregation ───────────────────────────────────────────────

    private QuestionResultDto aggregateQuestion(Question q, List<SurveyResponse> responses,
                                                java.util.function.Predicate<Object> counted) {
        var values = collectValues(q.id, responses).stream().filter(counted).toList();

        Map<String, Long> optionCounts = null;
        List<RowResultDto> rows = null;
        List<String> textAnswers = null;
        List<FileRefDto> files = null;
        Double average = null;
        Double median = null;

        switch (q.type) {
            // Only known option ids are counted: anything else is free text, e.g.
            // from before the question's type was changed, and must not leak out.
            case MULTIPLE_CHOICE, DROPDOWN, CHECKBOXES -> {
                optionCounts = zeroedOptionCounts(q);
                for (var v : values) {
                    for (var id : ChoiceAnswers.optionIds(v)) optionCounts.computeIfPresent(id, (key, count) -> count + 1);
                }
            }
            case RANKING -> {
                // Borda count: an option ranked first (index 0) of N scores N
                // points, last scores 1 — higher total = more preferred (#78).
                optionCounts = zeroedOptionCounts(q);
                int n = optionsOfKind(q, OptionKind.OPTION).size();
                for (var v : values) {
                    if (v instanceof List<?> order) {
                        for (int i = 0; i < order.size(); i++) {
                            if (order.get(i) instanceof String id) {
                                long points = n - i;
                                optionCounts.computeIfPresent(id, (key, count) -> count + points);
                            }
                        }
                    }
                }
            }
            case RATING_GRID -> {
                // One numeric rating per row → a value histogram per row (#81).
                rows = new ArrayList<>();
                for (var row : optionsOfKind(q, OptionKind.ROW)) {
                    var counts = new LinkedHashMap<String, Long>();
                    for (var v : values) {
                        if (v instanceof Map<?, ?> map && map.get(row.id) instanceof Number num) {
                            counts.merge(numberLabel(num.doubleValue()), 1L, Long::sum);
                        }
                    }
                    rows.add(new RowResultDto(row.id, counts));
                }
            }
            case MULTIPLE_CHOICE_GRID, CHECKBOX_GRID -> {
                rows = new ArrayList<>();
                for (var row : optionsOfKind(q, OptionKind.ROW)) {
                    var columnCounts = new LinkedHashMap<String, Long>();
                    for (var col : optionsOfKind(q, OptionKind.COLUMN)) {
                        columnCounts.put(col.id, 0L);
                    }
                    for (var v : values) {
                        if (v instanceof Map<?, ?> map) {
                            var cell = map.get(row.id);
                            if (cell instanceof String s) {
                                columnCounts.computeIfPresent(s, (key, count) -> count + 1);
                            } else if (cell instanceof List<?> cells) {
                                for (var c : cells) {
                                    if (c instanceof String s) columnCounts.computeIfPresent(s, (key, count) -> count + 1);
                                }
                            }
                        }
                    }
                    rows.add(new RowResultDto(row.id, columnCounts));
                }
            }
            case SHORT_ANSWER, LONG_ANSWER, DATE -> {
                textAnswers = new ArrayList<>();
                for (var v : values) {
                    if (v instanceof String s && !s.isBlank()) textAnswers.add(s);
                }
            }
            case WORDCLOUD -> {
                // Each respondent submits a list of words → a word → count
                // frequency map (normalized: trimmed, lowercased, whitespace
                // collapsed) so the cloud sizes by popularity. Profane words are
                // dropped from the cloud unless the question disables filtering.
                boolean filterProfanity = q.settings == null
                    || !Boolean.FALSE.equals(q.settings.get("filterProfanity"));
                optionCounts = new LinkedHashMap<>();
                for (var v : values) {
                    if (v instanceof List<?> words) {
                        for (var w : words) {
                            if (w instanceof String s) {
                                var norm = s.trim().toLowerCase().replaceAll("\\s+", " ");
                                if (norm.isBlank()) continue;
                                if (filterProfanity && profanityFilter.isProfane(norm)) continue;
                                optionCounts.merge(norm, 1L, Long::sum);
                            }
                        }
                    }
                }
            }
            case FILE_UPLOAD, SIGNATURE -> {
                files = new ArrayList<>();
                for (var v : values) {
                    if (v instanceof List<?> list) {
                        for (var item : list) {
                            if (item instanceof Map<?, ?> m) {
                                files.add(new FileRefDto(asString(m.get("key")), asString(m.get("url")), asString(m.get("filename"))));
                            }
                        }
                    }
                }
            }
            case SLIDER, RATING -> {
                // Numeric answers → a histogram (value → count), sorted ascending,
                // plus mean and median (#55/#77).
                var numbers = new ArrayList<Double>();
                var histogram = new java.util.TreeMap<Double, Long>();
                for (var v : values) {
                    if (v instanceof Number n) {
                        numbers.add(n.doubleValue());
                        histogram.merge(n.doubleValue(), 1L, Long::sum);
                    }
                }
                optionCounts = new LinkedHashMap<>();
                for (var e : histogram.entrySet()) {
                    optionCounts.put(numberLabel(e.getKey()), e.getValue());
                }
                if (!numbers.isEmpty()) {
                    average = numbers.stream().mapToDouble(Double::doubleValue).average().orElse(0);
                    java.util.Collections.sort(numbers);
                    int mid = numbers.size() / 2;
                    median = numbers.size() % 2 == 1
                        ? numbers.get(mid)
                        : (numbers.get(mid - 1) + numbers.get(mid)) / 2.0;
                }
            }
        }

        return new QuestionResultDto(
            q.id, q.type, q.title, values.size(), optionCounts, rows, textAnswers, files,
            average, median);
    }

    private List<Object> collectValues(String questionId, List<SurveyResponse> responses) {
        var values = new ArrayList<Object>();
        for (var r : responses) {
            for (var a : r.answers) {
                if (a.questionId.equals(questionId) && !isEmpty(a.value)) {
                    values.add(a.value);
                }
            }
        }
        return values;
    }

    private Map<String, Long> zeroedOptionCounts(Question q) {
        var counts = new LinkedHashMap<String, Long>();
        for (var o : optionsOfKind(q, OptionKind.OPTION)) {
            counts.put(o.id, 0L);
        }
        return counts;
    }

    private List<QuestionOption> optionsOfKind(Question q, OptionKind kind) {
        return q.options.stream().filter(o -> o.kind == kind).toList();
    }

    private static boolean isEmpty(Object value) {
        if (value == null) return true;
        if (value instanceof String s) return s.isBlank();
        if (value instanceof List<?> l) return l.isEmpty();
        if (value instanceof Map<?, ?> m) return m.isEmpty();
        return false;
    }

    private static String asString(Object value) {
        return value == null ? null : value.toString();
    }

    /** Render a slider value, dropping a trailing ".0" for whole numbers. */
    private static String numberLabel(double value) {
        return value == Math.rint(value)
            ? Long.toString((long) value)
            : Double.toString(value);
    }

    // ── Helpers ───────────────────────────────────────────────────

    private Survey requireOwnedSurvey(String userId, String surveyId) {
        // Owner, editors and viewers may read responses/results.
        return surveyService.requireReadable(userId, surveyId);
    }

    private static int autoPoints(Question q, Object value) {
        return QuizScoring.autoPoints(q, value);
    }

    /** An owner who never shows correct answers doesn't hand out the score either:
     *  it would let respondents work out the answer key. Result codes hold it back
     *  until the release. Live players get theirs only after the reveal, from
     *  {@link #liveScore}. */
    private static boolean scoreVisible(Survey survey) {
        var settings = survey.settings;
        if (settings == null) return true;
        if (settings.liveMode || (settings.isQuiz && settings.studentResults && !settings.resultsReleased)) return false;
        return !"never".equals(settings.showCorrectAnswers);
    }

    private static String outcomeFor(Survey survey, SurveyResponse r) {
        var settings = survey.settings;
        if (settings == null || !settings.isQuiz || settings.liveMode || settings.outcomes == null || r.score == null
            || (settings.studentResults && !settings.resultsReleased)) {
            return null;
        }
        return settings.outcomes.stream()
            .filter(o -> (o.minScore == null || r.score >= o.minScore) && (o.maxScore == null || r.score <= o.maxScore))
            .map(o -> o.id)
            .findFirst().orElse(null);
    }

    private static String gradeFor(Survey survey, SurveyResponse r) {
        var scale = survey.settings != null ? survey.settings.gradingScale : null;
        if (scale == null || r.score == null || Boolean.TRUE.equals(r.gradingPending)) return null;
        org.acme.entity.GradeStep best = null;
        for (var step : scale) {
            if (step.label == null || step.label.isBlank() || step.minScore == null) continue;
            if (step.minScore <= r.score && (best == null || step.minScore > best.minScore)) best = step;
        }
        return best != null ? best.label : null;
    }

    private ResponseDto toDto(SurveyResponse r, Survey survey, boolean reveal, boolean includeEditToken) {
        return toDto(r, survey, reveal, includeEditToken, includeEditToken);
    }

    /** {@code includeEditToken} is for the respondent alone: it lets its holder rewrite the answers. */
    private ResponseDto toDto(SurveyResponse r, Survey survey, boolean reveal, boolean includeEditToken,
                              boolean includeRespondentToken) {
        return toDto(r, survey, reveal, includeEditToken, includeRespondentToken, null);
    }

    private static boolean showsCorrections(Survey survey) {
        var settings = survey.settings;
        return settings != null && settings.isQuiz && !settings.liveMode && !settings.allowEditResponses
            && (!settings.studentResults || settings.resultsReleased)
            && SurveySettings.revealsAnswerKey(settings);
    }

    private static List<CorrectionDto> corrections(Survey survey, Map<String, Object> values, List<String> shown) {
        var seen = new HashSet<String>(values.keySet());
        if (shown != null) seen.addAll(shown);
        return SurveyPages.questionsInPageOrder(survey).stream()
            .filter(q -> QuizScoring.isScorable(q) && seen.contains(q.id))
            .map(q -> {
                var value = values.get(q.id);
                int points = QuizScoring.autoPoints(q, value);
                int max = QuizScoring.pointsFor(q);
                boolean correct = max > 0 ? points >= max : QuizScoring.isCorrect(q, value);
                return new CorrectionDto(q.id, value, correct, points, max, QuizScoring.answerKey(q));
            })
            .toList();
    }

    private ResponseDto toDto(SurveyResponse r, Survey survey, boolean reveal, boolean includeEditToken,
                              boolean includeRespondentToken, List<CorrectionDto> corrections) {
        var questions = new HashMap<String, Question>();
        if (reveal && survey.settings != null && survey.settings.isQuiz) {
            for (var q : survey.questions) {
                if (QuizScoring.isScorable(q)) questions.put(q.id, q);
            }
        }
        var answers = r.answers.stream()
            .map(a -> {
                var q = questions.get(a.questionId);
                return new AnswerDto(a.questionId, a.value, reveal ? a.awardedPoints : null,
                    q != null ? autoPoints(q, a.value) : null, reveal ? a.feedback : null);
            })
            .toList();
        boolean showScore = reveal || scoreVisible(survey);
        return new ResponseDto(
            r.id,
            r.submittedAt != null ? r.submittedAt.toString() : null,
            r.durationMs,
            showScore ? r.score : null,
            showScore ? r.maxScore : null,
            showScore ? r.passed : null,
            answers,
            includeEditToken ? r.editToken : null,
            r.editedAt != null ? r.editedAt.toString() : null,
            r.respondentName,
            includeRespondentToken ? r.respondentToken : null,
            r.sessionId,
            Boolean.TRUE.equals(r.gradingPending) ? Boolean.TRUE : null,
            reveal ? r.bonusPoints : null,
            reveal ? r.feedback : null,
            reveal ? gradeFor(survey, r) : null,
            r.resultCode,
            corrections,
            outcomeFor(survey, r),
            r.drawnQuestionIds);
    }

    // ── Server-side answer validation (issue #55) ─────────────────

    private static Set<String> drawnQuestions(Survey content, SubmitResponseRequest req) {
        if (QuestionPools.active(content).isEmpty()) return null;
        var shown = req.shownQuestionIds() != null ? req.shownQuestionIds()
            : req.answers() == null ? List.<String>of()
            : req.answers().stream().map(a -> a.questionId()).toList();
        var drawn = QuestionPools.drawn(content, shown, req.shownQuestionIds() != null);
        if (drawn == null) {
            throw badRequest("The questions of this survey have changed. Please reload the page.");
        }
        return drawn;
    }

    private static Set<String> notDrawn(Survey content, Set<String> drawn) {
        if (drawn == null) return Set.of();
        var ids = new HashSet<>(QuestionPools.poolQuestionIds(content));
        ids.removeAll(drawn);
        return ids;
    }

    /**
     * Whether an incoming answer belongs to a question that collects one:
     * values sent for a display-only content block (public #7) are dropped.
     */
    private static boolean acceptsAnswer(Survey survey, String questionId) {
        return survey.questions.stream()
            .filter(q -> q.id.equals(questionId))
            .findFirst()
            .map(q -> q.type.isAnswerable())
            .orElse(false);
    }

    private static boolean isOptionOf(Question q, Object value) {
        return value instanceof String id && q.options.stream()
            .anyMatch(o -> o.kind == org.acme.entity.OptionKind.OPTION && id.equals(o.id));
    }

    private static SubmitResponseRequest fitAnswers(Survey survey, SubmitResponseRequest req) {
        if (req.answers() == null) return req;
        var byId = new HashMap<String, Question>();
        for (var q : survey.questions) byId.put(q.id, q);
        return req.withAnswers(req.answers().stream()
            .map(a -> a != null && byId.containsKey(a.questionId())
                ? a.withValue(ChoiceAnswers.fit(byId.get(a.questionId()), a.value())) : a)
            .toList());
    }

    static final int MAX_SUBMISSION_BYTES = 1_048_576;

    /** Rejects answers that are oversized one by one or together once serialized. */
    static void requireAnswersWithin(List<AnswerDto> answers, int maxBytes,
                                     com.fasterxml.jackson.databind.ObjectMapper mapper) {
        if (answers == null) return;
        for (var a : answers) {
            if (!withinAnswerLimits(a.value())) throw badRequest("An answer is too large.");
        }
        try {
            if (mapper.writeValueAsBytes(answers).length > maxBytes) throw badRequest("Your answers are too large.");
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            throw badRequest("Invalid answers.");
        }
    }

    private static boolean withinAnswerLimits(Object value) {
        if (value instanceof String text) return text.length() <= MAX_LONG_ANSWER_LENGTH;
        if (value instanceof java.util.Collection<?> items) {
            return items.size() <= 1000 && items.stream().allMatch(ResponseService::withinAnswerLimits);
        }
        if (value instanceof java.util.Map<?, ?> entries) {
            return entries.size() <= 1000 && entries.keySet().stream().allMatch(ResponseService::withinAnswerLimits)
                && entries.values().stream().allMatch(ResponseService::withinAnswerLimits);
        }
        return true;
    }

    /** Longest accepted paragraph answer, in characters (public #8). */
    static final int MAX_LONG_ANSWER_LENGTH = 10_000;

    /**
     * Reject slider/rating answers that aren't a number within the configured
     * range, and paragraph answers that aren't text or are too long.
     */
    private void validateAnswers(Survey survey, SubmitResponseRequest req) {
        if (req.answers() == null) return;
        requireAnswersWithin(req.answers(), MAX_SUBMISSION_BYTES, objectMapper);
        var byId = new java.util.HashMap<String, Question>();
        for (var q : survey.questions) byId.put(q.id, q);
        for (var a : req.answers()) {
            if (!withinAnswerLimits(a.value())) {
                throw badRequest("An answer is too large.");
            }
            var q = byId.get(a.questionId());
            if (q == null || a.value() == null) continue;
            var error = answerError(q, a.value());
            if (error != null) throw badRequest(error);
        }
    }

    private static boolean countsPublicly(Question q, Object value) {
        if (!q.type.isChoice()) return answerError(q, value) == null;
        if (q.type == QuestionType.CHECKBOXES && isTextList(value)) return true;
        var picks = ChoiceAnswers.optionIds(value);
        return !picks.isEmpty() && picks.stream().allMatch(pick -> isOptionOf(q, pick));
    }

    private static String answerError(Question q, Object value) {
        return switch (q.type) {
            case SLIDER -> {
                if (!(value instanceof Number num)) yield "Invalid value for a slider question.";
                double v = num.doubleValue();
                yield v < settingDouble(q, "min", 0) || v > settingDouble(q, "max", 100)
                    ? "A slider answer is out of range." : null;
            }
            case LONG_ANSWER -> {
                if (!(value instanceof String text)) yield "Invalid value for a paragraph question.";
                yield text.length() > MAX_LONG_ANSWER_LENGTH ? "A paragraph answer is too long." : null;
            }
            case MULTIPLE_CHOICE, DROPDOWN -> isOptionOf(q, value) ? null : "Invalid choice.";
            case CHECKBOXES -> value instanceof java.util.Collection<?> picks
                && picks.stream().allMatch(pick -> isOptionOf(q, pick)) ? null : "Invalid choice.";
            case SHORT_ANSWER, DATE -> value instanceof String ? null : "Invalid answer.";
            case RANKING, WORDCLOUD -> isTextList(value) ? null : "Invalid answer.";
            case MULTIPLE_CHOICE_GRID -> isGrid(value, String.class::isInstance) ? null : "Invalid answer.";
            case CHECKBOX_GRID -> isGrid(value, ResponseService::isTextList) ? null : "Invalid answer.";
            case RATING_GRID -> isGrid(value, Number.class::isInstance) ? null : "Invalid answer.";
            case RATING -> {
                if (!(value instanceof Number num)) yield "Invalid value for a rating question.";
                double v = num.doubleValue();
                double[] range = ratingRange(q);
                yield v < range[0] || v > range[1] ? "A rating answer is out of range." : null;
            }
            default -> null;
        };
    }

    private static boolean isTextList(Object value) {
        return value instanceof java.util.Collection<?> items && items.stream().allMatch(String.class::isInstance);
    }

    private static boolean isGrid(Object value, java.util.function.Predicate<Object> cell) {
        return value instanceof Map<?, ?> rows && rows.values().stream().allMatch(v -> v == null || cell.test(v));
    }

    /** Allowed [min,max] for a rating answer, derived from its variant (#77). */
    private static double[] ratingRange(Question q) {
        var variant = q.settings != null && q.settings.get("variant") != null
            ? q.settings.get("variant").toString()
            : "stars";
        return switch (variant) {
            case "nps" -> new double[] { 0, 10 };
            case "emoji", "likert" -> new double[] { 1, 5 };
            default -> new double[] { 1, settingDouble(q, "max", 5) }; // stars
        };
    }

    private static double settingDouble(Question q, String key, double def) {
        if (q.settings != null && q.settings.get(key) instanceof Number n) return n.doubleValue();
        return def;
    }

    private static jakarta.ws.rs.BadRequestException badRequest(String message) {
        return new jakarta.ws.rs.BadRequestException(
            jakarta.ws.rs.core.Response.status(400)
                .entity(org.acme.dto.ApiResponse.error(message)).build());
    }

    // ── Per-option quotas (issue #38) ─────────────────────────────

    /** Single-select options that carry a capacity, by id. */
    private static Map<String, QuestionOption> cappedOptions(Survey survey) {
        var capped = new HashMap<String, QuestionOption>();
        for (var q : survey.questions) {
            if (q.type != QuestionType.MULTIPLE_CHOICE && q.type != QuestionType.DROPDOWN) {
                continue;
            }
            for (var o : q.options) {
                if (o.kind == OptionKind.OPTION && o.capacity != null) capped.put(o.id, o);
            }
        }
        return capped;
    }

    private boolean countsQuotaPerRun(SurveyResponse response) {
        return runService.isScheduledRun(response.sessionId);
    }

    private void releaseQuotas(SurveyResponse response, Set<String> optionIds) {
        if (response.preview || optionIds.isEmpty() || countsQuotaPerRun(response)) return;
        optionIds.forEach(optionRepository::release);
    }

    /** The capped options picked in answers to their own question. */
    private static Set<String> selectedCapped(Map<String, QuestionOption> capped, List<ResponseAnswer> answers) {
        var selected = new java.util.TreeSet<String>();
        if (capped.isEmpty()) return selected;
        for (var a : answers) {
            for (var optId : ChoiceAnswers.optionIds(a.value)) {
                var option = capped.get(optId);
                if (option != null && option.question.id.equals(a.questionId)) selected.add(optId);
            }
        }
        return selected;
    }

    private static Set<String> without(Set<String> ids, Set<String> removed) {
        return ids.stream().filter(id -> !removed.contains(id))
            .collect(java.util.stream.Collectors.toCollection(java.util.TreeSet::new));
    }

    /** Reserve a slot for each given option; throws if any option is full. */
    private void reserveQuotasOrThrow(Survey survey, SurveyResponse response, Set<String> optionIds) {
        if (response.preview || optionIds.isEmpty()) return;
        if (countsQuotaPerRun(response)) {
            responseRepository.lockOrThrottle(survey.id + "|" + response.sessionId + "|quota");
            var usage = responseRepository.optionUsageInSession(
                survey.id, response.sessionId, response.id, optionIds);
            var capped = cappedOptions(survey);
            for (var optId : optionIds) {
                if (usage.getOrDefault(optId, 0L) >= capped.get(optId).capacity) throw quotaExceeded();
            }
            return;
        }
        for (var optId : optionIds) {
            if (!optionRepository.tryReserve(optId)) throw quotaExceeded();
        }
    }

    private static QuotaExceededException quotaExceeded() {
        return new QuotaExceededException("One of your selections is no longer available. Please choose another.");
    }

    private static final java.security.SecureRandom EDIT_RANDOM = new java.security.SecureRandom();
    private static final String RESULT_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    private static final int RESULT_CODE_LENGTH = 6;

    private static String randomEditToken() {
        byte[] bytes = new byte[32];
        EDIT_RANDOM.nextBytes(bytes);
        return java.util.HexFormat.of().formatHex(bytes);
    }

    // ── PDF export (issue #84) ────────────────────────────────────

    /** Render a single response as a branded PDF — owner/editor/viewer only. */
    public byte[] responsePdf(String ownerId, String surveyId, String responseId) {
        var survey = requireOwnedSurvey(ownerId, surveyId);
        var response = responseRepository.findByIdOptional(responseId)
            .orElseThrow(() -> new ResourceNotFoundException("Response not found: " + responseId));
        if (!surveyId.equals(response.surveyId)) {
            throw new ResourceNotFoundException("Response not found: " + responseId);
        }
        return pdfService.render(buildResponseHtml(runService.contentBySession(survey).apply(response.sessionId), response));
    }

    String buildResponseHtml(Survey survey, SurveyResponse response) {
        var accent = survey.settings != null && survey.settings.accentColor != null
            && !survey.settings.accentColor.isBlank()
            ? survey.settings.accentColor : "#6d5ce7";
        var byId = new HashMap<String, Object>();
        for (var a : response.answers) byId.put(a.questionId, a.value);

        var sb = new StringBuilder();
        sb.append("<html><head><meta charset=\"utf-8\"/><style>")
          .append("body{font-family:sans-serif;color:#222;font-size:12px;margin:32px;}")
          .append("h1{color:").append(esc(accent)).append(";font-size:20px;margin:0 0 4px;}")
          .append(".meta{color:#666;font-size:11px;margin:0 0 16px;}")
          .append(".score{font-weight:bold;font-size:14px;margin:0 0 16px;}")
          .append(".q{margin:0 0 12px;padding:0 0 12px;border-bottom:1px solid #eee;}")
          .append(".qt{font-weight:bold;margin:0 0 3px;}")
          .append(".qa{white-space:pre-wrap;}")
          .append("h2{font-size:15px;margin:20px 0 4px;}")
          .append(".pd{color:#666;white-space:pre-wrap;margin:0 0 12px;}")
          .append("</style></head><body>");
        sb.append("<h1>").append(esc(survey.title)).append("</h1>");
        sb.append("<p class=\"meta\">Submitted ")
          .append(response.submittedAt != null ? esc(response.submittedAt.toString()) : "")
          .append("</p>");
        if (survey.settings != null && survey.settings.isQuiz && response.score != null) {
            sb.append("<p class=\"score\">Score: ").append(response.score).append(" / ")
              .append(response.maxScore != null ? response.maxScore : 0);
            if (response.passed != null) {
                sb.append(" — ").append(response.passed ? "Passed" : "Failed");
            }
            sb.append("</p>");
        }
        for (var page : SurveyPages.pages(survey)) {
            if (PlainText.hasText(page.title())) sb.append("<h2>").append(esc(InlineFormat.strip(page.title()))).append("</h2>");
            if (PlainText.hasText(page.description())) {
                sb.append("<p class=\"pd\">").append(esc(InlineFormat.strip(page.description()))).append("</p>");
            }
            for (var q : page.questions()) {
                var title = PlainText.withoutPiping(InlineFormat.strip(q.title));
                var body = q.type.isAnswerable() ? renderAnswer(q, byId.get(q.id))
                    : PlainText.fromMarkdown(PlainText.withoutPiping(q.description));
                if (!q.type.isAnswerable() && !PlainText.hasText(title) && !PlainText.hasText(body)) continue;
                sb.append("<div class=\"q\">");
                if (PlainText.hasText(title)) sb.append("<div class=\"qt\">").append(esc(title)).append("</div>");
                if (PlainText.hasText(body)) sb.append("<div class=\"qa\">").append(esc(body)).append("</div>");
                sb.append("</div>");
            }
        }
        sb.append("</body></html>");
        return sb.toString();
    }

    /** Human-readable rendering of an answer value, resolving option labels. */
    private String renderAnswer(Question q, Object value) {
        if (value == null) return "—";
        var labels = new HashMap<String, String>();
        for (var o : q.options) labels.put(o.id, InlineFormat.strip(o.label));
        switch (q.type) {
            case MULTIPLE_CHOICE, DROPDOWN, CHECKBOXES, RANKING -> {
                if (!(value instanceof String || value instanceof List<?>)) return value.toString();
                return ChoiceAnswers.optionIds(value).stream()
                    .map(id -> labels.getOrDefault(id, id))
                    .collect(Collectors.joining(", "));
            }
            case MULTIPLE_CHOICE_GRID, CHECKBOX_GRID, RATING_GRID -> {
                if (value instanceof Map<?, ?> map) {
                    var parts = new ArrayList<String>();
                    for (var e : map.entrySet()) {
                        var row = labels.getOrDefault(String.valueOf(e.getKey()), String.valueOf(e.getKey()));
                        var cell = e.getValue();
                        String cellStr;
                        if (cell instanceof List<?> cells) {
                            var cs = new ArrayList<String>();
                            for (var c : cells) cs.add(labels.getOrDefault(String.valueOf(c), String.valueOf(c)));
                            cellStr = String.join(", ", cs);
                        } else {
                            cellStr = labels.getOrDefault(String.valueOf(cell), String.valueOf(cell));
                        }
                        parts.add(row + ": " + cellStr);
                    }
                    return String.join("\n", parts);
                }
                return value.toString();
            }
            case FILE_UPLOAD, SIGNATURE -> {
                if (value instanceof List<?> list) {
                    var parts = new ArrayList<String>();
                    for (var item : list) {
                        if (item instanceof Map<?, ?> m) parts.add(String.valueOf(m.get("filename")));
                    }
                    return String.join(", ", parts);
                }
                return value.toString();
            }
            default -> {
                return value.toString();
            }
        }
    }

    private static String esc(String s) {
        if (s == null) return "";
        return s.replace("&", "&amp;").replace("<", "&lt;")
            .replace(">", "&gt;").replace("\"", "&quot;");
    }
}
