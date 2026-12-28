package org.acme.service;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.acme.dto.SurveyDtos.CreateSurveyRequest;
import org.acme.dto.SurveyDtos.SurveyDto;
import org.acme.dto.SurveyDtos.UpdateSurveyRequest;
import org.acme.entity.CollaboratorRole;
import org.acme.entity.Question;
import org.acme.entity.Survey;
import org.acme.entity.SurveyStatus;
import org.acme.entity.SurveySettings;
import org.acme.exception.ForbiddenAccessException;
import org.acme.exception.ResourceNotFoundException;
import org.acme.mapper.SurveyMapper;
import org.acme.repository.CollaboratorRepository;
import org.acme.repository.SurveyRepository;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import jakarta.transaction.Transactional;

/**
 * Business logic for surveys with role-based access (issue #8): the owner has
 * full control, editors can read & update, viewers can read. A survey a user
 * cannot access is treated as not found so we never leak its existence.
 */
@ApplicationScoped
public class SurveyService {

    @Inject
    SurveyRepository repository;

    @Inject
    AuditService audit;

    @Inject
    CollaboratorRepository collaborators;

    @Inject
    org.acme.repository.ResponseRepository responses;

    @Inject
    SurveyMapper mapper;

    @Inject
    ResponseService responseService;

    @Inject
    org.acme.repository.FolderRepository folders;

    @Inject
    org.acme.repository.RespondentTokenRepository respondentTokens;

    @Inject
    org.acme.repository.ShareLinkRepository shareLinks;

    @Inject
    RunService runService;

    @Inject
    org.acme.repository.LiveSessionRepository liveSessions;

    public static final String STORAGE_SETTINGS_ERROR = "Turn off \"Don't store responses\" to use live mode,"
        + " live results, result lookup codes, response editing, one response per browser, a response limit,"
        + " respondent tokens, email notifications or receipts.";

    // ── Listing (owned + collaborated) ────────────────────────────

    public List<SurveyDto> list(String userId, int page, int limit) {
        var accessible = accessibleSurveys(userId);
        var from = Math.min(page * limit, accessible.size());
        var to = Math.min(from + limit, accessible.size());
        return accessible.subList(from, to).stream().map(mapper::toListDto).toList();
    }

    public long count(String userId) {
        return accessibleSurveys(userId).size();
    }

    private List<Survey> accessibleSurveys(String userId) {
        var byId = new LinkedHashMap<String, Survey>();
        for (var s : repository.list("ownerId", userId)) {
            byId.put(s.id, s);
        }
        var collabIds = collaborators.findAcceptedByUser(userId).stream().map(c -> c.surveyId).toList();
        if (!collabIds.isEmpty()) {
            for (var s : repository.list("id in ?1", collabIds)) {
                byId.putIfAbsent(s.id, s);
            }
        }
        var all = new ArrayList<>(byId.values());
        all.sort(Comparator.comparing((Survey s) -> s.updatedAt).reversed());
        return all;
    }

    // ── Reads ─────────────────────────────────────────────────────

    public SurveyDto get(String userId, String id) {
        return mapper.toDto(requireReadable(userId, id));
    }

    /** Public read of a survey — only when published (for embedding/filling). */
    @Transactional
    public SurveyDto getPublished(String id, String runId) {
        var survey = repository.findByIdOptional(id)
            .filter(s -> s.status == SurveyStatus.PUBLISHED)
            .orElseThrow(() -> new ResourceNotFoundException("Survey not found: " + id));
        return runService.publicView(survey, runId);
    }

    // ── Mutations ─────────────────────────────────────────────────

    @Transactional
    public SurveyDto create(String ownerId, CreateSurveyRequest req) {
        var survey = new Survey();
        survey.id = UUID.randomUUID().toString();
        survey.ownerId = ownerId;
        survey.title = req.title();
        survey.description = req.description();
        survey.status = SurveyStatus.DRAFT;
        survey.settings = SurveySettings.defaults();
        repository.persist(survey);
        return mapper.toDto(survey);
    }

    @Transactional
    public SurveyDto update(String userId, String id, UpdateSurveyRequest req) {
        var survey = requireEditable(userId, id);
        applyEdit(survey, req, isOwner(userId, survey), false);
        return mapper.toDto(survey);
    }

    private static void ensureReceiptTranslationsFit(UpdateSurveyRequest req) {
        if (req.i18n() != null && req.i18n().values().stream().filter(java.util.Objects::nonNull)
            .map(fields -> fields.get(SurveySettings.RECEIPT_MESSAGE_KEY))
            .anyMatch(text -> text != null && text.length() > SurveySettings.MAX_RECEIPT_MESSAGE)) {
            throw new IllegalArgumentException("The confirmation email text can have at most "
                + SurveySettings.MAX_RECEIPT_MESSAGE + " characters.");
        }
    }

    /** Apply an edit; owner-only settings (owner name on link previews, data
     *  retention) keep their values when a collaborator or edit link sends it,
     *  and an edit link, which carries no right to read responses, can't change
     *  who sees results either. */
    @Transactional
    public void applyEdit(Survey survey, UpdateSurveyRequest req, boolean owner, boolean editLink) {
        // Drafts can be saved incomplete (untitled questions, empty options);
        // completeness is required only when publishing (#).
        if (req.status() == SurveyStatus.PUBLISHED) {
            ensurePublishable(req);
        }
        ensureReceiptTranslationsFit(req);
        var previous = survey.settings;
        var scoringBefore = scoringSignature(survey);
        var palettesBefore = colorPalettes(survey);
        var sharingBefore = editLink ? questionSharing(survey) : null;
        boolean quizBefore = previous != null && previous.isQuiz;
        var questionIdsBefore = survey.questions.stream().map(q -> q.id).collect(java.util.stream.Collectors.toSet());
        var poolsBefore = poolSignature(survey);
        var limitedBefore = limitedOptions(survey).map(o -> o.id).collect(java.util.stream.Collectors.toSet());
        mapper.applyUpdate(survey, req);
        if (!poolsBefore.equals(poolSignature(survey)) && responses.countBySurvey(survey.id) > 0) {
            throw new org.acme.exception.SurveyIncompleteException(
                "Random questions can't be changed once there are responses. Duplicate the survey to change them.");
        }
        if (survey.status == SurveyStatus.PUBLISHED && !QuestionPools.active(survey).isEmpty()) {
            ensurePoolsDrawable(survey);
            runService.snapshotContents(survey).forEach(SurveyService::ensurePoolsDrawable);
        }
        var added = survey.questions.stream().filter(q -> !questionIdsBefore.contains(q.id)).toList();
        var readded = responses.questionsWithAnswers(added.stream().map(q -> q.id).toList());
        added.stream().filter(q -> readded.contains(q.id)).forEach(q -> q.typeChangedAt = java.time.Instant.now());
        ensureValidPalettes(survey, palettesBefore);
        if (!owner && survey.settings != null) {
            survey.settings.ogShowOwner = previous == null ? null : previous.ogShowOwner;
            survey.settings.retentionDays = previous == null ? null : previous.retentionDays;
            survey.settings.retentionAnonymize = previous != null && previous.retentionAnonymize;
            survey.settings.doNotStoreResponses = previous != null && previous.doNotStoreResponses;
            if (SurveySettings.revealsAnswerKey(previous) != SurveySettings.revealsAnswerKey(survey.settings)) {
                survey.settings.showCorrectAnswers = previous == null ? null : previous.showCorrectAnswers;
            }
            if (previous != null && previous.storesResponses() != survey.settings.storesResponses()) {
                survey.settings.isQuiz = previous.isQuiz;
            }
        }
        if (editLink && survey.settings != null) {
            survey.settings.showLiveResults = previous != null && previous.showLiveResults;
            survey.settings.postSubmitSummary = previous != null && previous.postSubmitSummary;
            survey.settings.postSubmitCombinedWordcloud = previous != null && previous.postSubmitCombinedWordcloud;
            survey.settings.studentResults = previous != null && previous.studentResults;
            survey.settings.resultsReleased = previous != null && previous.resultsReleased;
            survey.settings.showGradingScale = previous != null && previous.showGradingScale;
        }
        if (editLink && survey.settings != null) {
            keepQuestionSharing(survey, sharingBefore, quizBefore);
        }
        if (survey.sections != null && survey.sections.size() > org.acme.dto.SurveyDtos.MAX_SECTIONS) {
            throw new IllegalArgumentException("A survey can have at most "
                + org.acme.dto.SurveyDtos.MAX_SECTIONS + " pages.");
        }
        ensureStorageNotNeeded(survey);
        ensureSafeButtonLinks(survey.settings);
        repository.persist(survey);
        countTakenSeats(survey, limitedBefore);
        if (!scoringBefore.equals(scoringSignature(survey))) {
            responseService.rescore(survey);
        }
    }

    private static java.util.stream.Stream<org.acme.entity.QuestionOption> limitedOptions(Survey survey) {
        return survey.questions.stream()
            .filter(q -> q.type == org.acme.entity.QuestionType.MULTIPLE_CHOICE || q.type == org.acme.entity.QuestionType.DROPDOWN)
            .flatMap(q -> q.options.stream())
            .filter(o -> o.capacity != null);
    }

    // Seats are only tracked while an option has a limit, so a new limit starts from the stored answers.
    private void countTakenSeats(Survey survey, java.util.Set<String> limitedBefore) {
        var limited = limitedOptions(survey).filter(o -> !limitedBefore.contains(o.id)).toList();
        if (limited.isEmpty()) return;
        var usage = responses.optionUsage(survey.id, limited.stream().map(o -> o.id).toList());
        limited.forEach(o -> o.used = usage.getOrDefault(o.id, 0L).intValue());
    }

    private static final List<String> EXPOSURE_SETTINGS = List.of("resultChart", "poll", "scoreOrder", "optionPoints");

    private static Map<String, Question> questionSharing(Survey survey) {
        var sharing = new HashMap<String, Question>();
        for (var q : survey.questions) sharing.put(q.id, LiveExposure.copyOf(q));
        return sharing;
    }

    private static void keepQuestionSharing(Survey survey, Map<String, Question> before, boolean quizBefore) {
        boolean quiz = quizBefore || survey.settings.isQuiz;
        for (var q : survey.questions) {
            var old = before.get(q.id);
            if (old != null && Boolean.FALSE.equals(old.showInLiveResults) && !Boolean.FALSE.equals(q.showInLiveResults)) {
                q.showInLiveResults = false;
            }
            Object allowed = old == null ? null : setting(old, "resultChart");
            if ("wordcloud".equals(setting(q, "resultChart")) && !"wordcloud".equals(allowed)) {
                putSetting(q, "resultChart", allowed);
            }
            if (old == null || !LiveExposure.widens(quiz, old, quiz, q)) continue;
            q.showInLiveResults = old.showInLiveResults;
            q.correctAnswers = old.correctAnswers;
            for (var key : EXPOSURE_SETTINGS) putSetting(q, key, setting(old, key));
            if (LiveExposure.widens(quiz, old, quiz, q)) q.showInLiveResults = false;
        }
        if (quizBefore && !survey.settings.isQuiz && survey.questions.stream()
                .anyMatch(q -> before.containsKey(q.id) && LiveExposure.widens(true, q, false, q))) {
            survey.settings.isQuiz = true;
        }
    }

    private static Object setting(Question q, String key) {
        return q.settings == null ? null : q.settings.get(key);
    }

    private static void putSetting(Question q, String key, Object value) {
        var settings = q.settings == null ? new HashMap<String, Object>() : new HashMap<String, Object>(q.settings);
        if (value == null) settings.remove(key);
        else settings.put(key, value);
        q.settings = settings;
    }

    private static final int MAX_PALETTE_COLORS = 10;
    private static final java.util.regex.Pattern HEX_COLOR =
        java.util.regex.Pattern.compile("#(?:[0-9a-fA-F]{3}){1,2}");

    private static java.util.List<Object> colorPalettes(Survey survey) {
        var palettes = new java.util.ArrayList<Object>();
        if (survey.settings != null && survey.settings.colorPalette != null) {
            palettes.add(survey.settings.colorPalette);
        }
        if (survey.questions != null) {
            for (var q : survey.questions) {
                if (q.settings != null && q.settings.get("colorPalette") != null) {
                    palettes.add(q.settings.get("colorPalette"));
                }
            }
        }
        return palettes;
    }

    private static void ensureValidPalettes(Survey survey, java.util.List<Object> before) {
        for (var palette : colorPalettes(survey)) {
            if (!before.contains(palette) && !isValidPalette(palette)) {
                throw new IllegalArgumentException(
                    "A color palette can have at most 10 colors, each written as #rgb or #rrggbb.");
            }
        }
    }

    private static boolean isValidPalette(Object palette) {
        return palette instanceof java.util.List<?> colors
            && colors.size() <= MAX_PALETTE_COLORS
            && colors.stream().allMatch(c -> c instanceof String s && HEX_COLOR.matcher(s).matches());
    }

    private static void ensureSafeButtonLinks(SurveySettings settings) {
        if (settings == null || settings.completionButtons == null) return;
        for (var button : settings.completionButtons) {
            if (button.url != null && !isHttpUrl(button.url.trim())) {
                throw new IllegalArgumentException("Link must start with http:// or https://");
            }
        }
    }

    private static final java.util.regex.Pattern HTTP_URL = java.util.regex.Pattern.compile(
        "(?i)https?://(?:[\\p{L}\\p{N}-]+(?:\\.[\\p{L}\\p{N}-]+)*|\\[[0-9a-f:.]+\\])(?::[0-9]{1,5})?(?:[/?#]\\S*)?");

    private static boolean isHttpUrl(String url) {
        var lower = url.toLowerCase(java.util.Locale.ROOT);
        var candidate = lower.startsWith("http://") || lower.startsWith("https://") ? url : "https://" + url;
        return HTTP_URL.matcher(candidate).matches();
    }

    private void ensureStorageNotNeeded(Survey survey) {
        var s = survey.settings;
        if (s == null || s.storesResponses()) return;
        boolean ownerNotify = s.ownerNotify != null && !"off".equals(s.ownerNotify);
        if (s.liveMode || s.sharesLiveResults() || s.studentResults || s.allowEditResponses || s.onePerBrowser
            || (s.responseLimit != null && s.responseLimit > 0) || s.requireRespondentToken
            || ownerNotify || s.respondentReceipts
            || shareLinks.findBySurvey(survey.id).map(link -> link.maxResponses != null).orElse(false)) {
            throw new IllegalArgumentException(STORAGE_SETTINGS_ERROR);
        }
        boolean needsStorage = survey.questions.stream().anyMatch(q ->
            q.type == org.acme.entity.QuestionType.LONG_ANSWER
                || q.type == org.acme.entity.QuestionType.FILE_UPLOAD
                || q.type == org.acme.entity.QuestionType.SIGNATURE
                || QuizScoring.isManuallyGraded(q)
                || q.options.stream().anyMatch(o -> o.capacity != null && o.capacity > 0));
        if (needsStorage) {
            throw new IllegalArgumentException("Turn off \"Don't store responses\" to use paragraph, manually graded,"
                + " file upload or signature questions, or answer limits.");
        }
    }

    private static String scoringSignature(Survey survey) {
        if (survey.settings == null || !survey.settings.isQuiz) return "";
        var signature = new StringBuilder(String.valueOf(survey.settings.liveMode));
        for (var pool : QuestionPools.active(survey)) {
            signature.append('|').append(pool.config().sectionId).append('/').append(pool.config().count)
                .append('/').append(pool.target()).append('/')
                .append(pool.candidates().stream().map(q -> q.id).sorted().toList());
        }
        var byId = survey.questions.stream()
            .sorted(java.util.Comparator.comparing(q -> q.id, java.util.Comparator.nullsFirst(String::compareTo)))
            .toList();
        for (var q : byId) {
            var settings = q.settings != null ? q.settings : java.util.Map.<String, Object>of();
            signature.append('|').append(q.id).append(':').append(q.type).append(':').append(q.points)
                .append(':').append(q.correctAnswers).append(':').append(q.caseSensitiveAnswers)
                .append(':').append(settings.get("partialCredit")).append(':').append(settings.get("tolerance"))
                .append(':').append(settings.get("manualGrading")).append(':').append(settings.get("poll"))
                .append(':').append(sortedKeys(settings.get("optionPoints")))
                .append(':').append(sortedKeys(settings.get("answerPoints")))
                .append(':').append(QuizScoring.scoresOrder(q)
                    ? q.options.stream().map(o -> o.kind + "/" + o.id).toList()
                    : "");
        }
        return signature.toString();
    }

    private static Object sortedKeys(Object value) {
        return value instanceof java.util.Map<?, ?> map ? new java.util.TreeMap<>(map) : value;
    }

    /** Reject a publish that still has blank question titles or option labels. */
    private void ensurePublishable(UpdateSurveyRequest req) {
        var questions = req.questions();
        if (questions == null) return;
        for (int i = 0; i < questions.size(); i++) {
            var q = questions.get(i);
            int n = i + 1;
            // A content block's heading is optional (public #7).
            boolean needsTitle = q.type() == null || q.type().isAnswerable();
            if (needsTitle && (q.title() == null || q.title().isBlank())) {
                throw new org.acme.exception.SurveyIncompleteException(
                    "Question " + n + " needs a title before publishing.");
            }
            if (hasBlankLabel(q.options()) || hasBlankLabel(q.rows()) || hasBlankLabel(q.columns())) {
                throw new org.acme.exception.SurveyIncompleteException(
                    "Question " + n + " has an empty answer option — fill it in before publishing.");
            }
        }
    }

    private String poolSignature(Survey survey) {
        if (survey.settings == null || survey.settings.questionPools == null || survey.settings.questionPools.isEmpty()) {
            return "";
        }
        var signature = new StringBuilder(QuestionPools.signature(survey));
        runService.snapshotContents(survey).forEach(content -> signature.append('|').append(QuestionPools.signature(content)));
        return signature.toString();
    }

    private static void ensurePoolsDrawable(Survey survey) {
        if (!QuestionPools.checkable(survey)) {
            throw new org.acme.exception.SurveyIncompleteException(
                "The pages with random questions have too many points to check. Use smaller point values.");
        }
        for (var pool : QuestionPools.active(survey)) {
            if (pool.target() == null && !QuestionPools.equalPoints(survey, pool)) {
                throw new org.acme.exception.SurveyIncompleteException(
                    "The questions of a page with random questions have different points."
                        + " Set the points each participant gets on that page before publishing.");
            }
            if (!QuestionPools.hasDraw(survey, pool)) {
                throw new org.acme.exception.SurveyIncompleteException(
                    "No " + pool.count() + " questions of a page with random questions add up to "
                        + pool.target() + " points. Change the number of questions or the points before publishing.");
            }
        }
    }

    private static boolean hasBlankLabel(java.util.List<org.acme.dto.SurveyDtos.OptionDto> opts) {
        if (opts == null) return false;
        return opts.stream().anyMatch(o -> o.label() == null || o.label().isBlank());
    }

    @Transactional
    public SurveyDto organize(String userId, String id, org.acme.dto.SurveyDtos.OrganizeRequest req) {
        var survey = requireEditable(userId, id);
        if (req.folderId() != null && folders.findByIdAndOwner(req.folderId(), survey.ownerId).isEmpty()) {
            throw new ResourceNotFoundException("Folder not found: " + req.folderId());
        }
        survey.tags = req.tags() != null ? req.tags() : new java.util.ArrayList<>();
        // Moving folders? Drop to the end of the destination bucket so the
        // manual order stays sensible (issue #94).
        if (!java.util.Objects.equals(survey.folderId, req.folderId())) {
            survey.sortPosition = nextPosition(survey.ownerId, req.folderId());
        }
        survey.folderId = req.folderId();
        repository.persist(survey);
        return mapper.toDto(survey);
    }

    /**
     * Persist a manual drag order for one owner+folder bucket (issue #94).
     * Only the owner's own surveys are repositioned; ids that aren't theirs or
     * aren't in the given folder are ignored so a stale client can't corrupt it.
     */
    @Transactional
    public void reorder(String ownerId, org.acme.dto.SurveyDtos.ReorderRequest req) {
        if (req.orderedIds() == null) return;
        double pos = 0;
        for (var id : req.orderedIds()) {
            var survey = repository.findByIdAndOwner(id, ownerId).orElse(null);
            if (survey == null || !java.util.Objects.equals(survey.folderId, req.folderId())) {
                continue;
            }
            survey.sortPosition = pos++;
            repository.persist(survey);
        }
    }

    /** One past the highest manual position in an owner's folder/root bucket. */
    private double nextPosition(String ownerId, String folderId) {
        var bucket = folderId == null
            ? repository.list("ownerId = ?1 and folderId is null", ownerId)
            : repository.list("ownerId = ?1 and folderId = ?2", ownerId, folderId);
        double max = -1;
        for (var s : bucket) {
            if (s.sortPosition != null && s.sortPosition > max) max = s.sortPosition;
        }
        return max + 1;
    }

    @Transactional
    public void delete(String ownerId, String id) {
        var survey = findOwnedOrThrow(ownerId, id);
        collaborators.delete("surveyId", id);
        respondentTokens.delete("surveyId", id);
        liveSessions.deleteAllBySurvey(id);
        repository.delete(survey);
        audit.record(ownerId, "survey.delete", id);
    }

    // ── Access control (reused by other services/resources) ───────

    public Survey requireReadable(String userId, String id) {
        var survey = repository.findByIdOptional(id)
            .orElseThrow(() -> new ResourceNotFoundException("Survey not found: " + id));
        if (isOwner(userId, survey) || roleOf(userId, survey) != null) {
            return survey;
        }
        throw new ResourceNotFoundException("Survey not found: " + id);
    }

    public Survey requireEditable(String userId, String id) {
        var survey = requireReadable(userId, id);
        if (canEdit(userId, survey)) {
            return survey;
        }
        throw new ForbiddenAccessException("You don't have edit access to this survey.");
    }

    public boolean canEdit(String userId, Survey survey) {
        return isOwner(userId, survey) || roleOf(userId, survey) == CollaboratorRole.EDITOR;
    }

    public Survey requireOwner(String userId, String id) {
        return findOwnedOrThrow(userId, id);
    }

    public boolean isOwner(String userId, Survey survey) {
        return survey.ownerId.equals(userId);
    }

    private CollaboratorRole roleOf(String userId, Survey survey) {
        // Only an accepted collaboration grants access; a pending invite does not.
        return collaborators.findBySurveyAndUser(survey.id, userId)
            .filter(c -> c.status == org.acme.entity.CollaboratorStatus.ACCEPTED)
            .map(c -> c.role)
            .orElse(null);
    }

    private Survey findOwnedOrThrow(String ownerId, String id) {
        return repository.findByIdAndOwner(id, ownerId)
            .orElseThrow(() -> new ResourceNotFoundException("Survey not found: " + id));
    }
}
