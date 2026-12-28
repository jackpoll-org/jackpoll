package org.acme.dto;

import java.util.List;
import java.util.Map;

import org.acme.entity.QuestionType;
import org.acme.entity.SurveyStatus;

import com.fasterxml.jackson.annotation.JsonInclude;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.Size;

/**
 * Survey-related DTOs — mirrors the frontend types in
 * {@code survey-frontend/app/types/survey.ts}. Field names are kept identical
 * to avoid mapping drift between backend and frontend.
 */
public final class SurveyDtos {

    public static final String HEX_COLOR = "^(#[0-9a-fA-F]{3,8})?$";

    private SurveyDtos() {}

    // ── Options / grid rows & columns ─────────────────────────────

    public record OptionDto(
        String id,
        // Not @NotBlank: a draft being built may have empty options. Completeness
        // is enforced only on publish (SurveyService.update). #
        @Size(max = 500) String label,
        // Per-option quota (issue #38): capacity is owner-set (null = unlimited);
        // used is server-maintained and ignored on write.
        Integer capacity,
        Integer used
    ) {}

    // ── Question ──────────────────────────────────────────────────

    public record QuestionDto(
        String id,
        @NotNull QuestionType type,
        // Not @NotBlank: a draft may have untitled questions while being built;
        // a non-blank title is required only on publish (SurveyService.update).
        @Size(max = 500) String title,
        String description,
        boolean required,
        int order,
        List<@Valid OptionDto> options,   // choice types
        List<@Valid OptionDto> rows,      // grid types
        List<@Valid OptionDto> columns,   // grid types
        Map<String, Object> settings,
        Integer points,
        List<String> correctAnswers,
        Boolean caseSensitiveAnswers,
        Boolean showInLiveResults,
        // Multi-page surveys (issue #28) — owning section, null for flat surveys.
        @Size(max = 64) String sectionId
    ) {}

    // ── Section (issue #28) ───────────────────────────────────────

    public record SectionDto(
        String id,
        @Size(max = 255) String title,
        String description,
        int order,
        /** Optional LogicRule controlling section visibility. */
        Map<String, Object> visibleIf
    ) {}

    // ── Survey settings ───────────────────────────────────────────

    public record OutcomeDto(
        String id,
        String title,
        String description,
        String imageUrl,
        Integer minScore,
        Integer maxScore
    ) {}

    public record SurveySettingsDto(
        boolean allowMultipleResponses,
        String confirmationMessage,
        String redirectUrl,
        boolean showProgressBar,
        boolean shuffleQuestions,
        boolean isQuiz,
        Integer timeLimit,
        Integer passingScore,
        String showCorrectAnswers,
        String opensAt,
        String closesAt,
        Integer responseLimit,
        boolean showLiveResults,
        boolean postSubmitSummary,
        @Pattern(regexp = HEX_COLOR) String accentColor,
        @Pattern(regexp = HEX_COLOR) String backgroundColor,
        String logoUrl,
        String headerImageUrl,
        boolean showPoweredBy,
        // Spam & bot protection (issue #31)
        Integer minSubmitSeconds,
        boolean rateLimit,
        boolean onePerBrowser,
        boolean requireCaptcha,
        // Email notifications (issue #24)
        String ownerNotify,
        boolean respondentReceipts,
        // Edit after submission (issue #40)
        boolean allowEditResponses,
        // Conversational layout (issue #82)
        boolean conversational,
        // Outcome pages (issue #83)
        java.util.List<OutcomeDto> outcomes,
        // Data retention (issue #64)
        @PositiveOrZero Integer retentionDays,
        boolean retentionAnonymize,
        // Respondent privacy notice & legal basis (issue #63)
        String privacyNotice,
        boolean requireConsent,
        // Require + collect the respondent's name (#)
        boolean requireRespondentName,
        boolean requireRespondentToken,
        // Presenter-paced live mode (#)
        boolean liveMode,
        Integer liveQuestionSeconds,
        boolean liveHideQuestionOnDevices,
        // First-page heading (issue #94 follow-up)
        String firstPageTitle,
        String firstPageDescription,
        // Custom chart color palette (#); null = theme default.
        java.util.List<String> colorPalette,
        // Link preview image (#5); null = default (shown / "classic").
        Boolean ogShowTitle,
        Boolean ogShowDescription,
        Boolean ogShowOwner,
        Boolean ogShowQuestion,
        String ogStyle,
        @Size(max = 30) java.util.List<@Valid GradeStepDto> gradingScale,
        boolean studentResults,
        boolean resultsReleased,
        boolean disableSaveLater,
        boolean doNotStoreResponses,
        @Size(max = 10) java.util.List<@NotNull @Valid CompletionButtonDto> completionButtons,
        boolean hideSubmitAnother,
        @Size(max = 80) String submitAnotherLabel,
        boolean postSubmitCombinedWordcloud,
        boolean shuffleOptions,
        boolean showGradingScale,
        boolean livePages,
        @Size(max = MAX_SECTIONS + 1) java.util.List<@NotNull @Valid QuestionPoolDto> questionPools,
        @Size(max = org.acme.entity.SurveySettings.MAX_RECEIPT_MESSAGE) String receiptMessage
    ) {
        public SurveySettingsDto withoutContent() {
            return new SurveySettingsDto(allowMultipleResponses, null, null, showProgressBar, shuffleQuestions,
                isQuiz, timeLimit, passingScore, showCorrectAnswers, opensAt, closesAt, responseLimit,
                showLiveResults, postSubmitSummary, accentColor, backgroundColor, logoUrl, headerImageUrl,
                showPoweredBy, minSubmitSeconds, rateLimit, onePerBrowser, requireCaptcha, ownerNotify,
                respondentReceipts, allowEditResponses, conversational, null, retentionDays, retentionAnonymize,
                privacyNotice, requireConsent, requireRespondentName, requireRespondentToken, liveMode,
                liveQuestionSeconds, liveHideQuestionOnDevices, null, null, colorPalette, ogShowTitle,
                ogShowDescription, ogShowOwner, ogShowQuestion, ogStyle, null, studentResults, resultsReleased,
                disableSaveLater, doNotStoreResponses, null, hideSubmitAnother, null, postSubmitCombinedWordcloud,
                shuffleOptions, showGradingScale, livePages, null, null);
        }
    }

    public record CompletionButtonDto(
        @NotBlank @Size(max = 64) String id,
        @Size(max = 80) String label,
        @NotNull @Pattern(regexp = "url|close|restart") String action,
        @Size(max = 2048) String url,
        boolean newTab,
        boolean enabled
    ) {}

    public record QuestionPoolDto(
        @Size(max = 64) String sectionId,
        @Min(1) @Max(1000) int count,
        @Min(0) @Max(1000000) Integer points,
        @Size(max = MAX_QUESTIONS) Map<String, Integer> questionPoints
    ) {}

    public record GradeStepDto(@Size(max = 50) String label, Integer minScore) {}

    // ── Requests ──────────────────────────────────────────────────

    public record CreateSurveyRequest(
        @NotBlank @Size(max = 255) String title,
        String description
    ) {}

    public static final int MAX_QUESTIONS = 2000;
    public static final int MAX_SECTIONS = 500;

    public record UpdateSurveyRequest(
        @NotBlank @Size(max = 255) String title,
        String description,
        @NotNull SurveyStatus status,
        @Valid SurveySettingsDto settings,
        @Size(max = MAX_QUESTIONS) List<@Valid QuestionDto> questions,
        @Size(max = MAX_SECTIONS) List<SectionDto> sections,
        // Multilingual content (issue #37) — optional, null/empty = single language.
        List<String> languages,
        String defaultLanguage,
        Map<String, Map<String, String>> i18n
    ) {}

    // ── Response ──────────────────────────────────────────────────

    public record SurveyDto(
        String id,
        String ownerId,
        String ownerName,
        String title,
        String description,
        SurveyStatus status,
        SurveySettingsDto settings,
        List<QuestionDto> questions,
        List<SectionDto> sections,
        List<String> tags,
        String folderId,
        // Manual drag-to-reorder position (issue #94); null = unordered.
        Double sortPosition,
        // Multilingual content (issue #37).
        List<String> languages,
        String defaultLanguage,
        Map<String, Map<String, String>> i18n,
        String createdAt,
        String updatedAt,
        @JsonInclude(JsonInclude.Include.NON_NULL) List<RunDtos.PublicRunDto> runs,
        @JsonInclude(JsonInclude.Include.NON_NULL) RunDtos.PublicRunDto run,
        @JsonInclude(JsonInclude.Include.NON_NULL) Boolean hasRuns
    ) {
        private static final java.util.Set<String> SURVEY_LEVEL_I18N = java.util.Set.of("title", "description");

        public SurveyDto withRuns(List<RunDtos.PublicRunDto> runs, RunDtos.PublicRunDto run, boolean hasRuns) {
            return new SurveyDto(id, ownerId, ownerName, title, description, status, settings, questions,
                sections, tags, folderId, sortPosition, languages, defaultLanguage, i18n, createdAt, updatedAt,
                runs, run, hasRuns);
        }

        public SurveyDto withQuestions(List<QuestionDto> questions) {
            return new SurveyDto(id, ownerId, ownerName, title, description, status, settings, questions,
                sections, tags, folderId, sortPosition, languages, defaultLanguage, i18n, createdAt, updatedAt,
                runs, run, hasRuns);
        }

        public SurveyDto withoutContent() {
            return new SurveyDto(id, ownerId, ownerName, title, description, status,
                settings != null ? settings.withoutContent() : null, List.of(), List.of(), tags, folderId, sortPosition, languages, defaultLanguage, surveyLevelI18n(), createdAt,
                updatedAt, runs, run, hasRuns);
        }

        private Map<String, Map<String, String>> surveyLevelI18n() {
            if (i18n == null) return null;
            var out = new java.util.LinkedHashMap<String, Map<String, String>>();
            i18n.forEach((locale, fields) -> {
                var kept = new java.util.LinkedHashMap<String, String>();
                if (fields != null) fields.forEach((key, text) -> {
                    if (SURVEY_LEVEL_I18N.contains(key)) kept.put(key, text);
                });
                out.put(locale, kept);
            });
            return out;
        }
    }

    /** Lightweight organize update from the dashboard (issue #33). */
    public record OrganizeRequest(
        List<String> tags,
        String folderId
    ) {}

    /** Persist a manual drag order for one folder/root bucket (issue #94). */
    public record ReorderRequest(
        String folderId,
        List<String> orderedIds
    ) {}
}
