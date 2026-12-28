package org.acme.mapper;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.acme.dto.SurveyDtos.OptionDto;
import org.acme.dto.SurveyDtos.QuestionDto;
import org.acme.dto.SurveyDtos.SectionDto;
import org.acme.dto.SurveyDtos.SurveyDto;
import org.acme.dto.SurveyDtos.SurveySettingsDto;
import org.acme.dto.SurveyDtos.UpdateSurveyRequest;
import org.acme.entity.OptionKind;
import org.acme.entity.Question;
import org.acme.entity.QuestionOption;
import org.acme.entity.Section;
import org.acme.entity.Survey;
import org.acme.entity.SurveySettings;
import org.acme.entity.User;
import org.acme.service.QuestionPools;
import org.acme.service.QuizScoring;
import org.acme.service.SurveyPages;

import jakarta.enterprise.context.ApplicationScoped;

/**
 * Manual entity &lt;-&gt; DTO mapping for surveys. Kept manual (no MapStruct) to
 * match the project's existing style and to control the option/grid splitting.
 */
@ApplicationScoped
public class SurveyMapper {

    private static final java.util.Set<String> OG_STYLES =
        java.util.Set.of("classic", "bold", "minimal", "spotlight", "split");

    // ── Entity → DTO ──────────────────────────────────────────────

    public SurveyDto toDto(Survey s) {
        return toDto(s, true);
    }

    /**
     * @param includeAnswers when false, quiz correct answers are omitted — used
     *                       for the public/embed payload so respondents can't see them.
     */
    public SurveyDto toDto(Survey s, boolean includeAnswers) {
        return toDto(s, includeAnswers, true);
    }

    /** Dashboard rows never show the owner name, so they skip its per-survey lookup. */
    public SurveyDto toListDto(Survey s) {
        return toDto(s, true, false);
    }

    private SurveyDto toDto(Survey s, boolean includeAnswers, boolean resolveOwner) {
        return new SurveyDto(
            s.id,
            s.ownerId,
            resolveOwner && s.settings != null && Boolean.TRUE.equals(s.settings.ogShowOwner) ? ownerName(s.ownerId) : null,
            s.title,
            s.description,
            s.status,
            toSettingsDto(s, includeAnswers),
            toQuestionDtos(s, includeAnswers),
            toSectionDtos(s.sections),
            s.tags != null ? s.tags : java.util.List.of(),
            s.folderId,
            s.sortPosition,
            s.languages != null ? s.languages : java.util.List.of(),
            s.defaultLanguage,
            includeAnswers ? s.i18n : publicI18n(s.i18n),
            s.createdAt != null ? s.createdAt.toString() : null,
            s.updatedAt != null ? s.updatedAt.toString() : null,
            null,
            null,
            null
        );
    }

    private String ownerName(String ownerId) {
        User owner = User.findById(ownerId);
        return owner != null ? owner.name : null;
    }

    private static Map<String, Map<String, String>> publicI18n(Map<String, Map<String, String>> i18n) {
        if (i18n == null) return null;
        var out = new java.util.LinkedHashMap<String, Map<String, String>>();
        i18n.forEach((locale, fields) -> {
            var kept = fields == null ? null : new java.util.LinkedHashMap<>(fields);
            if (kept != null) kept.remove(SurveySettings.RECEIPT_MESSAGE_KEY);
            out.put(locale, kept);
        });
        return out;
    }

    private SurveySettingsDto toSettingsDto(Survey survey, boolean includeAnswers) {
        var s = survey.settings != null ? survey.settings : new SurveySettings();
        return new SurveySettingsDto(
            s.allowMultipleResponses,
            s.confirmationMessage,
            s.redirectUrl,
            s.showProgressBar,
            s.shuffleQuestions,
            s.isQuiz,
            s.timeLimit,
            s.passingScore,
            s.showCorrectAnswers,
            s.opensAt,
            s.closesAt,
            s.responseLimit,
            s.showLiveResults,
            s.postSubmitSummary,
            s.accentColor,
            s.backgroundColor,
            s.logoUrl,
            s.headerImageUrl,
            s.showPoweredBy,
            s.minSubmitSeconds,
            s.rateLimit,
            s.onePerBrowser,
            s.requireCaptcha,
            s.ownerNotify,
            s.respondentReceipts,
            s.allowEditResponses,
            s.conversational,
            s.outcomes == null ? null : s.outcomes.stream()
                .map(o -> new org.acme.dto.SurveyDtos.OutcomeDto(
                    o.id, o.title, o.description, o.imageUrl, o.minScore, o.maxScore))
                .toList(),
            s.retentionDays,
            s.retentionAnonymize,
            s.privacyNotice,
            s.requireConsent,
            s.requireRespondentName,
            s.requireRespondentToken,
            s.liveMode,
            s.liveQuestionSeconds,
            s.liveHideQuestionOnDevices,
            s.firstPageTitle,
            s.firstPageDescription,
            s.colorPalette,
            s.ogShowTitle,
            s.ogShowDescription,
            s.ogShowOwner,
            s.ogShowQuestion,
            s.ogStyle,
            s.gradingScale == null || !(includeAnswers || (s.showGradingScale && s.studentResults)) ? null : s.gradingScale.stream()
                .map(g -> new org.acme.dto.SurveyDtos.GradeStepDto(g.label, g.minScore))
                .toList(),
            s.studentResults,
            s.resultsReleased,
            s.disableSaveLater,
            s.doNotStoreResponses,
            s.completionButtons == null ? null : s.completionButtons.stream()
                .map(b -> new org.acme.dto.SurveyDtos.CompletionButtonDto(
                    b.id, b.label, b.action, b.url, b.newTab, b.enabled))
                .toList(),
            s.hideSubmitAnother,
            s.submitAnotherLabel,
            s.postSubmitCombinedWordcloud,
            s.shuffleOptions,
            s.showGradingScale,
            s.livePages,
            toQuestionPoolDtos(survey),
            includeAnswers ? s.receiptMessage : null
        );
    }

    private static boolean isQuiz(Survey s) {
        return s.settings != null && s.settings.isQuiz;
    }

    private List<QuestionDto> toQuestionDtos(Survey s, boolean includeAnswers) {
        var questions = SurveyPages.questionsInPageOrder(s);
        return java.util.stream.IntStream.range(0, questions.size())
            .mapToObj(i -> toQuestionDto(questions.get(i), i, includeAnswers, isQuiz(s)))
            .toList();
    }

    private QuestionDto toQuestionDto(Question q, int order, boolean includeAnswers, boolean quiz) {
        return new QuestionDto(
            q.id,
            q.type,
            q.title,
            q.description,
            q.required,
            order,
            includeAnswers || !quiz ? optionsOfKind(q, OptionKind.OPTION) : respondentOptions(q),
            optionsOfKind(q, OptionKind.ROW),
            optionsOfKind(q, OptionKind.COLUMN),
            includeAnswers ? q.settings : withoutAnswerKey(q.settings),
            includeAnswers ? q.points : QuizScoring.respondentPoints(q),
            includeAnswers ? q.correctAnswers : null,
            q.caseSensitiveAnswers,
            q.showInLiveResults,
            SurveyPages.sectionKey(q.sectionId)
        );
    }

    private List<SectionDto> toSectionDtos(List<Section> sections) {
        if (sections == null || sections.isEmpty()) return java.util.List.of();
        return sections.stream()
            .map(s -> new SectionDto(s.id, s.title, s.description, s.order, s.visibleIf))
            .toList();
    }

    private static Map<String, Object> withoutAnswerKey(Map<String, Object> settings) {
        if (settings == null || (!settings.containsKey("optionPoints") && !settings.containsKey("answerPoints"))) {
            return settings;
        }
        var copy = new java.util.HashMap<>(settings);
        copy.remove("optionPoints");
        copy.remove("answerPoints");
        return copy;
    }

    private static final java.security.SecureRandom SHUFFLE = new java.security.SecureRandom();

    private List<OptionDto> respondentOptions(Question q) {
        var options = optionsOfKind(q, OptionKind.OPTION);
        if (options == null || options.size() < 2 || !QuizScoring.scoresOrder(q)) return options;
        var shuffled = new ArrayList<>(options);
        java.util.Collections.shuffle(shuffled, SHUFFLE);
        return shuffled;
    }

    private List<OptionDto> optionsOfKind(Question q, OptionKind kind) {
        var list = q.options.stream()
            .filter(o -> o.kind == kind)
            .map(o -> new OptionDto(o.id, o.label, o.capacity, o.used))
            .toList();
        return list.isEmpty() ? null : list;
    }

    // ── Request → Entity ──────────────────────────────────────────

    /** Applies a full-update request onto an existing (managed) survey entity. */
    public void applyUpdate(Survey s, UpdateSurveyRequest req) {
        s.title = req.title();
        s.description = req.description();
        s.status = req.status();
        var previous = s.settings;
        // An update that sends no settings keeps the stored ones rather than resetting them.
        s.settings = req.settings() == null && previous != null ? previous : fromSettingsDto(req.settings());
        keepPreviewSettings(previous, s.settings);
        // Multilingual content (issue #37) — stored verbatim; ids stay stable.
        s.languages = req.languages() != null ? req.languages() : new ArrayList<>();
        s.defaultLanguage = req.defaultLanguage();
        s.i18n = req.i18n();

        // Remove questions that are no longer in the request
        var incomingIds = new java.util.HashSet<String>();
        if (req.questions() != null) {
            for (var qd : req.questions()) {
                if (qd.id() != null) {
                    incomingIds.add(qd.id());
                }
            }
        }
        s.questions.removeIf(q -> !incomingIds.contains(q.id));

        // Map remaining existing questions by ID
        var existingQuestions = new java.util.HashMap<String, Question>();
        for (var q : s.questions) {
            existingQuestions.put(q.id, q);
        }

        // Rebuild the ordered list of questions
        var orderedQuestions = new ArrayList<Question>();
        if (req.questions() != null) {
            var order = 0;
            for (var qd : req.questions()) {
                Question q;
                if (qd.id() != null && existingQuestions.containsKey(qd.id())) {
                    q = existingQuestions.get(qd.id());
                    var storedType = q.type;
                    updateQuestionFromDto(q, qd, order++);
                    if (q.type != storedType && !(q.type.isChoice() && storedType.isChoice())) q.typeChangedAt = java.time.Instant.now();
                } else {
                    q = new Question();
                    q.id = qd.id() != null ? qd.id() : UUID.randomUUID().toString();
                    q.survey = s;
                    q.options = new ArrayList<>();
                    updateQuestionFromDto(q, qd, order++);
                }
                orderedQuestions.add(q);
            }
        }

        s.questions.clear();
        s.questions.addAll(orderedQuestions);
        var sections = req.sections() == null ? s.sections : fromSectionDtos(req.sections());
        s.sections = withReferencedSections(sections, s.questions);
    }

    private static List<org.acme.dto.SurveyDtos.QuestionPoolDto> toQuestionPoolDtos(Survey survey) {
        if (survey.settings == null || survey.settings.questionPools == null) return null;
        var active = QuestionPools.active(survey);
        return survey.settings.questionPools.stream()
            .map(p -> new org.acme.dto.SurveyDtos.QuestionPoolDto(p.sectionId, p.count, p.points,
                active.stream().filter(a -> a.config() == p).findFirst()
                    .map(a -> QuestionPools.candidatePoints(survey, a)).orElse(Map.of())))
            .toList();
    }

    private static List<org.acme.entity.QuestionPool> toQuestionPools(
        List<org.acme.dto.SurveyDtos.QuestionPoolDto> pools) {
        if (pools == null) return null;
        var bySection = new java.util.LinkedHashMap<String, org.acme.entity.QuestionPool>();
        for (var p : pools) {
            var pool = new org.acme.entity.QuestionPool();
            pool.sectionId = SurveyPages.sectionKey(p.sectionId());
            pool.count = p.count();
            pool.points = p.points();
            bySection.put(String.valueOf(pool.sectionId), pool);
        }
        return new ArrayList<>(bySection.values());
    }

    public Survey fromSnapshot(Survey master, SurveyDto snapshot) {
        var s = new Survey();
        s.id = master.id;
        s.ownerId = master.ownerId;
        s.status = master.status;
        s.settings = master.settings;
        s.tags = master.tags;
        s.folderId = master.folderId;
        s.createdAt = master.createdAt;
        s.updatedAt = master.updatedAt;
        s.title = snapshot.title();
        s.description = snapshot.description();
        s.languages = snapshot.languages() != null ? snapshot.languages() : new ArrayList<>();
        s.defaultLanguage = snapshot.defaultLanguage();
        s.i18n = snapshot.i18n();
        var liveOptions = new java.util.HashMap<String, QuestionOption>();
        master.questions.forEach(q -> q.options.forEach(o -> liveOptions.put(o.id, o)));
        var order = 0;
        for (var qd : snapshot.questions() != null ? snapshot.questions() : List.<QuestionDto>of()) {
            var q = fromQuestionDto(qd, s, order++);
            for (var o : q.options) {
                var live = liveOptions.get(o.id);
                o.capacity = live != null ? live.capacity : null;
                o.used = live != null ? live.used : 0;
            }
            s.questions.add(q);
        }
        s.sections = withReferencedSections(fromSectionDtos(snapshot.sections()), s.questions);
        return s;
    }

    private static List<Section> withReferencedSections(List<Section> sections, List<Question> questions) {
        var out = new ArrayList<Section>(sections != null ? sections : List.of());
        var known = new java.util.HashSet<String>();
        var nextOrder = 0;
        for (var section : out) {
            known.add(section.id);
            nextOrder = Math.max(nextOrder, section.order + 1);
        }
        for (var q : questions) {
            if (SurveyPages.sectionKey(q.sectionId) != null && known.add(q.sectionId)) {
                var section = new Section();
                section.id = q.sectionId;
                section.order = nextOrder++;
                out.add(section);
            }
        }
        return out;
    }

    private SurveySettings fromSettingsDto(SurveySettingsDto d) {
        if (d == null) {
            return SurveySettings.defaults();
        }
        var s = new SurveySettings();
        s.allowMultipleResponses = d.allowMultipleResponses();
        s.confirmationMessage = d.confirmationMessage();
        s.redirectUrl = d.redirectUrl();
        s.showProgressBar = d.showProgressBar();
        s.shuffleQuestions = d.shuffleQuestions();
        s.shuffleOptions = d.shuffleOptions();
        s.isQuiz = d.isQuiz();
        s.timeLimit = d.timeLimit();
        s.passingScore = d.passingScore();
        s.showCorrectAnswers = d.showCorrectAnswers();
        s.opensAt = d.opensAt();
        s.closesAt = d.closesAt();
        s.responseLimit = d.responseLimit();
        s.showLiveResults = d.showLiveResults();
        s.postSubmitSummary = d.postSubmitSummary();
        s.postSubmitCombinedWordcloud = d.postSubmitCombinedWordcloud();
        s.accentColor = d.accentColor();
        s.backgroundColor = d.backgroundColor();
        s.logoUrl = d.logoUrl();
        s.headerImageUrl = d.headerImageUrl();
        s.showPoweredBy = d.showPoweredBy();
        s.minSubmitSeconds = d.minSubmitSeconds();
        s.rateLimit = d.rateLimit();
        s.onePerBrowser = d.onePerBrowser();
        s.requireCaptcha = d.requireCaptcha();
        s.ownerNotify = d.ownerNotify();
        s.respondentReceipts = d.respondentReceipts();
        s.receiptMessage = d.receiptMessage() == null || d.receiptMessage().isBlank() ? null : d.receiptMessage();
        s.allowEditResponses = d.allowEditResponses();
        s.conversational = d.conversational();
        s.outcomes = d.outcomes() == null ? null : d.outcomes().stream()
            .map(o -> {
                var x = new org.acme.entity.Outcome();
                x.id = o.id() == null || o.id().isBlank() ? UUID.randomUUID().toString() : o.id();
                x.title = o.title();
                x.description = o.description();
                x.imageUrl = o.imageUrl();
                x.minScore = o.minScore();
                x.maxScore = o.maxScore();
                return x;
            })
            .toList();
        s.retentionDays = d.retentionDays();
        s.retentionAnonymize = d.retentionAnonymize();
        s.privacyNotice = d.privacyNotice();
        s.requireConsent = d.requireConsent();
        s.requireRespondentName = d.requireRespondentName();
        s.requireRespondentToken = d.requireRespondentToken();
        s.liveMode = d.liveMode();
        s.liveQuestionSeconds = d.liveQuestionSeconds();
        s.liveHideQuestionOnDevices = d.liveHideQuestionOnDevices();
        s.firstPageTitle = d.firstPageTitle();
        s.firstPageDescription = d.firstPageDescription();
        s.colorPalette = d.colorPalette();
        s.ogShowTitle = d.ogShowTitle();
        s.ogShowDescription = d.ogShowDescription();
        s.ogShowOwner = d.ogShowOwner();
        s.ogShowQuestion = d.ogShowQuestion();
        s.ogStyle = d.ogStyle() != null && OG_STYLES.contains(d.ogStyle()) ? d.ogStyle() : null;
        s.gradingScale = d.gradingScale() == null ? null : d.gradingScale().stream()
            .map(g -> {
                var x = new org.acme.entity.GradeStep();
                x.label = g.label();
                x.minScore = g.minScore();
                return x;
            })
            .toList();
        s.showGradingScale = d.showGradingScale();
        s.livePages = d.livePages();
        s.questionPools = toQuestionPools(d.questionPools());
        s.studentResults = d.studentResults();
        s.resultsReleased = d.resultsReleased();
        s.disableSaveLater = d.disableSaveLater();
        s.doNotStoreResponses = d.doNotStoreResponses();
        s.completionButtons = d.completionButtons() == null ? null : d.completionButtons().stream()
            .map(b -> {
                var x = new org.acme.entity.CompletionButton();
                x.id = b.id();
                x.label = b.label();
                x.action = b.action();
                x.url = "url".equals(b.action()) && b.url() != null && !b.url().isBlank() ? b.url() : null;
                x.newTab = b.newTab();
                x.enabled = b.enabled();
                return x;
            })
            .toList();
        s.hideSubmitAnother = d.hideSubmitAnother();
        s.submitAnotherLabel = d.submitAnotherLabel() == null || d.submitAnotherLabel().isBlank()
            ? null : d.submitAnotherLabel();
        return s;
    }

    // A client built before an option existed sends it as null; keep the stored choice.
    private static void keepPreviewSettings(SurveySettings previous, SurveySettings next) {
        if (previous == null) return;
        if (next.ogShowTitle == null) next.ogShowTitle = previous.ogShowTitle;
        if (next.ogShowDescription == null) next.ogShowDescription = previous.ogShowDescription;
        if (next.ogShowOwner == null) next.ogShowOwner = previous.ogShowOwner;
        if (next.ogShowQuestion == null) next.ogShowQuestion = previous.ogShowQuestion;
        if (next.ogStyle == null) next.ogStyle = previous.ogStyle;
    }

    private List<Section> fromSectionDtos(List<SectionDto> dtos) {
        var out = new ArrayList<Section>();
        if (dtos == null) return out;
        var order = 0;
        for (var d : dtos) {
            var s = new Section();
            s.id = SurveyPages.sectionKey(d.id()) != null ? d.id() : UUID.randomUUID().toString();
            s.title = d.title();
            s.description = d.description();
            s.order = order++;
            s.visibleIf = d.visibleIf();
            out.add(s);
        }
        return out;
    }

    private void updateQuestionFromDto(Question q, QuestionDto d, int order) {
        q.type = d.type();
        q.title = d.title();
        q.description = d.description();
        q.required = d.required();
        q.order = order;
        q.settings = d.settings();
        q.points = d.points();
        q.correctAnswers = d.correctAnswers();
        q.caseSensitiveAnswers = d.caseSensitiveAnswers();
        q.showInLiveResults = d.showInLiveResults();
        q.sectionId = SurveyPages.sectionKey(d.sectionId());

        mergeOptions(q, d.options(), OptionKind.OPTION);
        mergeOptions(q, d.rows(), OptionKind.ROW);
        mergeOptions(q, d.columns(), OptionKind.COLUMN);
    }

    public Question previewQuestion(QuestionDto d) {
        return fromQuestionDto(d, null, 0);
    }

    private Question fromQuestionDto(QuestionDto d, Survey survey, int order) {
        var q = new Question();
        q.id = d.id() != null ? d.id() : UUID.randomUUID().toString();
        q.survey = survey;
        q.options = new ArrayList<>();
        updateQuestionFromDto(q, d, order);
        return q;
    }

    private void mergeOptions(Question q, List<OptionDto> dtos, OptionKind kind) {
        if (dtos == null) {
            q.options.removeIf(o -> o.kind == kind);
            return;
        }

        var incomingIds = new java.util.HashSet<String>();
        for (var od : dtos) {
            if (od.id() != null) {
                incomingIds.add(od.id());
            }
        }

        q.options.removeIf(o -> o.kind == kind && !incomingIds.contains(o.id));

        var existingOptions = new java.util.HashMap<String, QuestionOption>();
        for (var o : q.options) {
            if (o.kind == kind) {
                existingOptions.put(o.id, o);
            }
        }

        var orderedOptions = new ArrayList<QuestionOption>();
        var order = 0;
        for (var od : dtos) {
            QuestionOption o;
            if (od.id() != null && existingOptions.containsKey(od.id())) {
                o = existingOptions.get(od.id());
                o.label = od.label();
                o.order = order++;
                // Owner-set capacity is updatable; `used` is server-maintained.
                o.capacity = od.capacity();
            } else {
                o = new QuestionOption();
                o.id = od.id() != null ? od.id() : UUID.randomUUID().toString();
                o.question = q;
                o.kind = kind;
                o.label = od.label();
                o.order = order++;
                o.capacity = od.capacity();
            }
            orderedOptions.add(o);
        }

        q.options.removeIf(o -> o.kind == kind);
        q.options.addAll(orderedOptions);
    }

}
