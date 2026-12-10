package org.acme.service;

import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Collectors;

import org.acme.entity.Question;
import org.acme.entity.QuestionPool;
import org.acme.entity.QuestionType;
import org.acme.entity.Survey;

// Mirrored by apps/frontend/app/lib/survey/pools.ts.
public final class QuestionPools {

    public record Pool(QuestionPool config, List<Question> candidates, Integer target) {
        int count() {
            return config.count;
        }
    }

    private QuestionPools() {}

    public static List<Pool> active(Survey survey) {
        var settings = survey.settings;
        if (settings == null || settings.liveMode || settings.questionPools == null) return List.of();
        var pools = new ArrayList<Pool>();
        for (var config : settings.questionPools) {
            var candidates = survey.questions.stream()
                .filter(QuestionPools::poolable)
                .filter(q -> Objects.equals(SurveyPages.sectionKey(q.sectionId), config.sectionId))
                .toList();
            if (config.count < 1 || config.count >= candidates.size()) continue;
            pools.add(new Pool(config, candidates, settings.isQuiz ? config.points : null));
        }
        return pools;
    }

    private static boolean poolable(Question q) {
        if (!q.type.isAnswerable() || q.type == QuestionType.WORDCLOUD) return false;
        return !(q.settings != null && q.settings.get("logic") instanceof Map<?, ?> logic
            && logic.get("conditions") instanceof List<?>);
    }

    public static int points(Survey survey, Question q) {
        if (survey.settings == null || !survey.settings.isQuiz) return 0;
        return QuizScoring.isScorable(q) || QuizScoring.isManuallyGraded(q) ? QuizScoring.pointsFor(q) : 0;
    }

    public static Map<String, Integer> candidatePoints(Survey survey, Pool pool) {
        return pool.candidates().stream().collect(Collectors.toMap(q -> q.id, q -> points(survey, q)));
    }

    static int maxPoints(Survey survey, Pool pool) {
        if (pool.target() != null) return pool.target();
        return pool.candidates().stream()
            .map(q -> points(survey, q))
            .sorted((a, b) -> b - a)
            .limit(pool.count())
            .mapToInt(Integer::intValue)
            .sum();
    }

    static final long MAX_CELLS = 50_000_000;

    public static boolean checkable(Survey survey) {
        long cells = 0;
        for (var pool : active(survey)) {
            if (pool.target() == null) continue;
            int step = gcd(survey, pool);
            long goal = step == 0 ? 0 : pool.target() / step;
            cells += (long) (pool.candidates().size() + 1) * (pool.count() + 1) * (goal + 1);
        }
        return cells <= MAX_CELLS;
    }

    public static boolean hasDraw(Survey survey, Pool pool) {
        if (pool.target() == null) return true;
        int step = gcd(survey, pool);
        if (step == 0) return true;
        int goal = pool.target() / step;
        int words = (goal >>> 6) + 1;
        var reach = new long[pool.count() + 1][words];
        reach[0][0] = 1L;
        for (var q : pool.candidates()) {
            int w = points(survey, q) / step;
            if (w > goal) continue;
            for (int k = pool.count(); k >= 1; k--) orShifted(reach[k], reach[k - 1], w);
        }
        return (reach[pool.count()][goal >>> 6] >>> (goal & 63) & 1L) == 1L;
    }

    private static void orShifted(long[] dst, long[] src, int shift) {
        int wordShift = shift >>> 6;
        int bitShift = shift & 63;
        for (int i = dst.length - 1; i >= wordShift; i--) {
            long low = src[i - wordShift] << bitShift;
            long carry = bitShift == 0 || i - wordShift - 1 < 0 ? 0L : src[i - wordShift - 1] >>> (64 - bitShift);
            dst[i] |= low | carry;
        }
    }

    private static int gcd(Survey survey, Pool pool) {
        int g = pool.target();
        for (var q : pool.candidates()) g = gcd(g, points(survey, q));
        return g;
    }

    private static int gcd(int a, int b) {
        return b == 0 ? a : gcd(b, a % b);
    }

    public static boolean equalPoints(Survey survey, Pool pool) {
        return pool.candidates().stream().map(q -> points(survey, q)).distinct().count() <= 1;
    }

    public static Set<String> drawn(Survey survey, Collection<String> shown, boolean exact) {
        var drawn = new HashSet<String>();
        var given = new HashSet<>(shown);
        for (var pool : active(survey)) {
            var picked = pool.candidates().stream().filter(q -> given.contains(q.id)).toList();
            if (picked.isEmpty()) continue;
            int sum = picked.stream().mapToInt(q -> points(survey, q)).sum();
            boolean fits = exact
                ? picked.size() == pool.count() && (pool.target() == null || sum == pool.target())
                : picked.size() <= pool.count() && (pool.target() == null || sum <= pool.target());
            if (!fits) return null;
            picked.forEach(q -> drawn.add(q.id));
        }
        return drawn;
    }

    public static int maxPoints(Survey survey, Pool pool, Collection<String> drawn) {
        if (pool.target() != null) return pool.target();
        if (drawn == null) return pool.candidates().stream().mapToInt(q -> points(survey, q)).sum();
        var picked = pool.candidates().stream().filter(q -> drawn.contains(q.id)).toList();
        if (picked.size() != pool.count()) return maxPoints(survey, pool);
        return picked.stream().mapToInt(q -> points(survey, q)).sum();
    }

    public static String signature(Survey survey) {
        return active(survey).stream()
            .map(pool -> pool.config().sectionId + "/" + pool.count() + "/" + pool.target() + "/"
                + pool.candidates().stream().map(q -> q.id).sorted().toList())
            .sorted()
            .toList()
            .toString();
    }

    public static Set<String> poolQuestionIds(Survey survey) {
        return active(survey).stream()
            .flatMap(pool -> pool.candidates().stream())
            .map(q -> q.id)
            .collect(Collectors.toSet());
    }
}
