package org.acme.entity;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;

/**
 * Survey-level settings, persisted as a JSON column on {@link Survey}.
 * Mirrors the frontend {@code SurveySettings} interface. Quiz/confirmation
 * fields are present for forward-compatibility (issues #9, #10) but unused
 * in milestone 1.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
// The jsonb column is read by Hibernate's default ObjectMapper, which fails on
// unknown fields: without this, rolling back the backend would make every
// survey saved with a newer setting unreadable.
@JsonIgnoreProperties(ignoreUnknown = true)
public class SurveySettings {

    public boolean allowMultipleResponses;
    public String confirmationMessage;
    public String redirectUrl;
    public boolean showProgressBar;
    public boolean shuffleQuestions;
    public boolean shuffleOptions;
    public java.util.List<QuestionPool> questionPools;

    /** Optional ISO-8601 instant before which the survey is not yet open (issue #39). */
    public String opensAt;

    /** Optional ISO-8601 instant after which the survey stops accepting responses. */
    public String closesAt;

    /** Optional max responses; 0 / null means unlimited (issue #19). */
    public Integer responseLimit;

    // Live results (issue #21) — master switch + post-submit summary, default off.
    public boolean showLiveResults;
    public boolean postSubmitSummary;
    public boolean postSubmitCombinedWordcloud;

    // Branding (issue #30) — shown on public-facing pages.
    public String accentColor;
    public String backgroundColor;
    public String logoUrl;
    public String headerImageUrl;
    public boolean showPoweredBy;

    // Quiz mode (issue #10) — forward-compat, unused in milestone 1
    public boolean isQuiz;
    public Integer timeLimit;
    public Integer passingScore;
    public String showCorrectAnswers; // "after-submission" | "immediately" (both score only) | "with-answers" | "never"

    public static final String RECEIPT_MESSAGE_KEY = "receiptMessage";
    public static final int MAX_RECEIPT_MESSAGE = 5000;

    public static final String REVEAL_ANSWER_KEY = "with-answers";

    public static boolean revealsAnswerKey(SurveySettings settings) {
        return settings != null && REVEAL_ANSWER_KEY.equals(settings.showCorrectAnswers);
    }

    // Spam & bot protection (issue #31) — opt-in per survey, safe defaults off.
    /** Reject submissions faster than this many seconds (0 / null = off). */
    public Integer minSubmitSeconds;
    /** Enforce a per-IP rate limit on the submit endpoint. */
    public boolean rateLimit;
    /** Allow only one response per browser (client id). */
    public boolean onePerBrowser;
    /** Require a solved Altcha proof-of-work challenge. */
    public boolean requireCaptcha;

    // Email notifications (issue #24)
    /** Owner notification mode: "off" | "each" | "daily". */
    public String ownerNotify;
    /** Offer respondents an optional emailed receipt. */
    public boolean respondentReceipts;
    public String receiptMessage;

    // Edit after submission (issue #40)
    /** Allow respondents to edit their response via a private link. */
    public boolean allowEditResponses;

    // Conversational layout (issue #82) — one question per screen.
    public boolean conversational;

    // First-page heading (issue #94 follow-up). Page 1 is the implicit ungrouped
    // bucket with no Section, so its optional title/description live here.
    public String firstPageTitle;
    public String firstPageDescription;

    // Score-based outcome pages (issue #83) — quiz result screens.
    public java.util.List<Outcome> outcomes;

    // Data retention (issue #64, GDPR Art. 5(1)(e)). Responses older than
    // retentionDays are purged by a daily job; null/0 = keep indefinitely.
    public Integer retentionDays;
    /** When true, expired responses are anonymised (de-linked) instead of deleted. */
    public boolean retentionAnonymize;

    // Respondent privacy notice & legal basis (issue #63, GDPR Art. 13).
    /** Owner-provided privacy/contact text shown to respondents before submit. */
    public String privacyNotice;
    /** Require respondents to tick a consent box before they can submit. */
    public boolean requireConsent;
    /** Require respondents to enter their name first; stored with the response. */
    public boolean requireRespondentName;
    public boolean requireRespondentToken;
    /** Presenter-paced live mode: a host drives everyone through the questions
     *  one at a time; participants answer only the presented question (#). */
    public boolean liveMode;
    /** Live quiz per-question countdown in seconds; faster correct answers score
     *  more (#). 0 = no timer / no speed bonus. */
    public Integer liveQuestionSeconds;
    /** Live mode: participants' phones show only the answer buttons, not the
     *  question text — the presenter screen carries the question. */
    public boolean liveHideQuestionOnDevices;
    /** Live mode: the host opens a whole page at a time instead of one question. */
    public boolean livePages;

    /** Custom chart color palette (CSS colors, in cycle order); null = theme default. */
    public java.util.List<String> colorPalette;

    // Link preview image (#5); null = default: title, description and first
    // choice question shown, owner name hidden, "classic" design.
    public Boolean ogShowTitle;
    public Boolean ogShowDescription;
    public Boolean ogShowOwner;
    public Boolean ogShowQuestion;
    public String ogStyle;

    public java.util.List<GradeStep> gradingScale;
    public boolean showGradingScale;
    public boolean studentResults;
    public boolean resultsReleased;
    public boolean disableSaveLater;
    public boolean doNotStoreResponses;

    public java.util.List<CompletionButton> completionButtons;
    public boolean hideSubmitAnother;
    public String submitAnotherLabel;

    public boolean sharesLiveResults() {
        return showLiveResults || postSubmitCombinedWordcloud;
    }

    public boolean storesResponses() {
        return !(isQuiz && doNotStoreResponses);
    }

    public boolean allowsSaveLater() {
        return !disableSaveLater && storesResponses();
    }

    public static SurveySettings defaults() {
        var s = new SurveySettings();
        s.allowMultipleResponses = false;
        s.showProgressBar = true;
        s.shuffleQuestions = false;
        s.isQuiz = false;
        s.showGradingScale = true;
        return s;
    }
}
